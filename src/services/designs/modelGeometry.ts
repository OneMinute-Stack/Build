import {
  Box3, BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Euler, Float32BufferAttribute,
  FrontSide, MathUtils, Matrix4, Mesh, MeshStandardMaterial, SphereGeometry, Uint32BufferAttribute, Vector3, type Material, type Object3D,
} from 'three';
import type { MeshRegion, ModelEdit, ModelMaterial } from './modelEdits';

function materials(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material.slice() : [mesh.material];
}

function sourceMeshes(root: Object3D) {
  const meshes: Mesh[] = [];
  root.traverse(node => { if (node instanceof Mesh) meshes.push(node); });
  return meshes;
}

function dimensions(bounds: Box3) {
  const size = bounds.getSize(new Vector3());
  // A flat axis has no extent. Give it a usable unit for adding depth.
  const unit = Math.max(size.x, size.y, size.z);
  return new Vector3(size.x || unit, size.y || unit, size.z || unit);
}

function frame(bounds: Box3) {
  const size = dimensions(bounds);
  const origin = bounds.getCenter(new Vector3()).addScaledVector(size, -.5);
  const point = (coords: number[], offset = 0) => new Vector3().fromArray(coords, offset).multiply(size).add(origin);
  const relative = (v: Vector3) => v.clone().sub(origin).divide(size).toArray().map(n => +n.toFixed(5));
  return { size, point, relative };
}

export function meshInventory(root: Object3D, bounds: Box3, offset: number) {
  const meshes = sourceMeshes(root), { relative } = frame(bounds);
  const parts = meshes.slice(offset, offset + 40).map((mesh, index) => {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute('position');
    return {
      mesh: offset + index, name: mesh.name.slice(0, 120), bounds: [...relative(box.min), ...relative(box.max)],
      vertices: position.count, triangles: (mesh.geometry.index?.count ?? position.count) / 3,
      materials: materials(mesh).map(m => ({
        name: m.name.slice(0, 120), opacity: m.opacity,
        ...(m instanceof MeshStandardMaterial ? {
          color: '#' + m.color.getHexString(), texture: !!m.map, metalness: m.metalness,
          roughness: m.roughness, emissive: '#' + m.emissive.getHexString(), emissiveIntensity: m.emissiveIntensity,
        } : {}),
      })),
    };
  });
  return { total: meshes.length, parts, nextOffset: offset + parts.length < meshes.length ? offset + parts.length : null };
}

// Measure the same original vertices and triangle centers used by applyModelEdits.
// A broad region returns the occupied extents without probing depths through writes.
export function inspectMeshRegions(root: Object3D, bounds: Box3, regions: MeshRegion[]) {
  const space = frame(bounds);
  const selections = regions.map(({ mesh, region }) => ({
    mesh, box: new Box3(space.point(region), space.point(region, 3)),
    vertices: 0, faces: 0, vertexBounds: new Box3(), faceBounds: new Box3(),
  }));
  let work = 0;
  const point = new Vector3(), other = new Vector3();
  for (const [index, mesh] of sourceMeshes(root).entries()) {
    const selected = selections.filter(s => s.mesh === undefined || s.mesh === index);
    if (!selected.length) continue;
    if ('isInstancedMesh' in mesh || 'isSkinnedMesh' in mesh) throw new Error('Choose a static mesh to inspect.');
    const position = mesh.geometry.getAttribute('position'), indices = mesh.geometry.index;
    const faces = (indices?.count ?? position.count) / 3;
    if (!Number.isInteger(faces)) throw new Error('Expected a triangular model.');
    work += selected.length * (position.count + faces);
    if (work > 12000000) throw new Error('Inspect fewer regions or target a single mesh.');
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      for (const s of selected) if (s.box.containsPoint(point)) {
        s.vertices++;
        s.vertexBounds.expandByPoint(point);
      }
    }
    const vertex = (i: number) => indices ? indices.getX(i) : i;
    for (let i = 0; i < faces; i++) {
      point.fromBufferAttribute(position, vertex(3 * i));
      for (let j = 1; j < 3; j++) point.add(other.fromBufferAttribute(position, vertex(3 * i + j)));
      point.multiplyScalar(1 / 3).applyMatrix4(mesh.matrixWorld);
      for (const s of selected) if (s.box.containsPoint(point)) {
        s.faces++;
        s.faceBounds.expandByPoint(point);
      }
    }
  }
  const extent = (box: Box3) => box.isEmpty() ? null : [...space.relative(box.min), ...space.relative(box.max)];
  return selections.map(s => ({
    vertices: s.vertices, faces: s.faces, vertexBounds: extent(s.vertexBounds), faceBounds: extent(s.faceBounds),
  }));
}

function paint(original: Material, change: ModelMaterial) {
  const result = original instanceof MeshStandardMaterial ? original.clone() : new MeshStandardMaterial();
  if (change.color) result.color.set(change.color);
  if (change.emissive) result.emissive.set(change.emissive);
  if (change.texture === false) { result.map = null; result.vertexColors = false; }
  if (change.metalness !== undefined) { result.metalness = change.metalness; result.metalnessMap = null; }
  if (change.roughness !== undefined) { result.roughness = change.roughness; result.roughnessMap = null; }
  if (change.opacity !== undefined) {
    result.opacity = change.opacity;
    result.transparent = change.opacity < 1;
    result.depthWrite = !result.transparent;
  }
  if (change.doubleSided !== undefined) result.side = change.doubleSided ? DoubleSide : FrontSide;
  for (const key of ['emissiveIntensity', 'wireframe', 'flatShading'] as const) {
    if (change[key] !== undefined) Object.assign(result, { [key]: change[key] });
  }
  return result;
}

function addition(part: NonNullable<ModelEdit['add']>, space: ReturnType<typeof frame>) {
  if (part.shape === 'mesh') {
    const geometry = new BufferGeometry();
    const points = new Float32Array(part.vertices.length);
    for (let i = 0; i < points.length; i += 3) space.point(part.vertices, i).toArray(points, i);
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    geometry.setIndex(part.triangles);
    geometry.computeVertexNormals();
    return geometry;
  }
  const geometry = part.shape === 'box' ? new BoxGeometry() : part.shape === 'sphere' ? new SphereGeometry(.5, 32, 20)
    : part.shape === 'cylinder' ? new CylinderGeometry(.5, .5, 1, 32) : new ConeGeometry(.5, 1, 32);
  const size = new Vector3().fromArray(part.size).multiply(space.size), center = space.point(part.center);
  return geometry.scale(size.x, size.y, size.z).translate(center.x, center.y, center.z);
}

function groupFaces(mesh: Mesh, groups: Int32Array, slotCount: number, vertex: (i: number) => number) {
  // Batch faces by material, avoiding a draw call for every painted triangle.
  const counts = new Uint32Array(slotCount);
  for (const slot of groups) if (slot >= 0) counts[slot] += 3;
  const offsets = new Uint32Array(slotCount);
  let total = 0;
  mesh.geometry.clearGroups();
  counts.forEach((count, slot) => {
    offsets[slot] = total;
    if (count) mesh.geometry.addGroup(total, count, slot);
    total += count;
  });
  const order = new Uint32Array(total);
  groups.forEach((slot, i) => {
    if (slot >= 0) for (let j = 0; j < 3; j++) order[offsets[slot]++] = vertex(3 * i + j);
  });
  mesh.geometry.setIndex(new Uint32BufferAttribute(order, 1));
  if (!total) mesh.visible = false;
}

// Select against the original model. Earlier transforms must never move a later selection.
export function applyModelEdits(root: Object3D, bounds: Box3, edits: ModelEdit[]) {
  if (!edits.length) return;
  const meshes = sourceMeshes(root), space = frame(bounds);
  const vertexHits = new Set<ModelEdit>(), faceHits = new Set<ModelEdit>();
  const selections = edits.map(edit => ({
    edit, region: edit.region ? new Box3(space.point(edit.region), space.point(edit.region, 3)) : undefined,
  }));
  const center = bounds.getCenter(new Vector3());
  const additions = new Set<Mesh>();
  for (const edit of edits) {
    if (!edit.add) continue;
    const mesh = new Mesh(addition(edit.add, space), new MeshStandardMaterial());
    mesh.name = edit.id;
    root.add(mesh);
    mesh.updateWorldMatrix(true, false);
    additions.add(mesh);
    meshes.push(mesh);
  }
  let work = 0;
  for (const [index, mesh] of meshes.entries()) {
    const selected = selections.filter(({ edit }) => additions.has(mesh) ? edit.add && edit.id === mesh.name
      : !edit.add && (edit.mesh === undefined || edit.mesh === index));
    if (!selected.length) continue;
    if ('isInstancedMesh' in mesh || 'isSkinnedMesh' in mesh) throw new Error('Choose a static mesh to edit.');
    const original = mesh.geometry, position = original.getAttribute('position'), indices = original.index;
    const faces = (indices?.count ?? position.count) / 3;
    if (!Number.isInteger(faces)) throw new Error('Expected a triangular model.');
    const vertex = (i: number) => indices ? indices.getX(i) : i;
    const world = mesh.matrixWorld, inverse = world.clone().invert();
    const slots = materials(mesh);
    const point = new Vector3(), other = new Vector3();
    let groups: Int32Array | undefined, moved = false;
    for (const { edit, region } of selected) {
      const deform = edit.move || edit.scale || edit.rotate;
      const split = (region || groups) && (edit.material || edit.hide);
      work += (deform ? position.count : 0) + (split ? faces : 0);
      if (work > 12000000) throw new Error('Simplify this model edit or target fewer meshes.');
      if (deform) {
        if (!moved) {
          mesh.geometry = original.clone();
          const coords = new Float32BufferAttribute(new Float32Array(position.count * 3), 3);
          for (let i = 0; i < position.count; i++) coords.setXYZ(i, position.getX(i), position.getY(i), position.getZ(i));
          mesh.geometry.setAttribute('position', coords);
          moved = true;
        }
        const coords = mesh.geometry.getAttribute('position');
        const pivot = edit.pivot ? space.point(edit.pivot) : region ? region.getCenter(new Vector3())
          : edit.mesh !== undefined || edit.add ? new Box3().setFromBufferAttribute(coords as Float32BufferAttribute).getCenter(new Vector3()).applyMatrix4(world) : center;
        const scale = new Vector3().fromArray(edit.scale ?? [1, 1, 1]);
        const [x, y, z] = (edit.rotate ?? [0, 0, 0]).map(MathUtils.degToRad);
        const rotation = new Matrix4().makeRotationFromEuler(new Euler(x, y, z));
        const move = new Vector3().fromArray(edit.move ?? [0, 0, 0]).multiply(space.size);
        for (let i = 0; i < position.count; i++) {
          if (region && !region.containsPoint(point.fromBufferAttribute(position, i).applyMatrix4(world))) continue;
          point.fromBufferAttribute(coords, i).applyMatrix4(world).sub(pivot).multiply(scale).applyMatrix4(rotation).add(pivot).add(move).applyMatrix4(inverse);
          coords.setXYZ(i, point.x, point.y, point.z);
          vertexHits.add(edit);
        }
      }
      if (!edit.material && !edit.hide) continue;
      if (!region && !groups) {
        if (edit.hide) mesh.visible = false;
        if (edit.material) for (const [i, material] of slots.entries()) slots[i] = paint(material, edit.material);
        faceHits.add(edit);
        continue;
      }
      if (!groups) {
        groups = new Int32Array(faces);
        if (Array.isArray(mesh.material)) for (const group of original.groups) groups.fill(group.materialIndex ?? 0, group.start / 3, (group.start + group.count) / 3);
      }
      const replacements = new Map<number, number>();
      for (let i = 0; i < faces; i++) {
        const slot = groups[i];
        if (slot < 0) continue;
        if (region) {
          point.fromBufferAttribute(position, vertex(i * 3));
          for (let j = 1; j < 3; j++) point.add(other.fromBufferAttribute(position, vertex(i * 3 + j)));
          if (!region.containsPoint(point.multiplyScalar(1 / 3).applyMatrix4(world))) continue;
        }
        if (edit.hide) groups[i] = -1;
        else if (edit.material) {
          if (!replacements.has(slot)) {
            if (slots.length >= 256) throw new Error('Reduce overlapping paint regions on the same mesh.');
            replacements.set(slot, slots.push(paint(slots[slot], edit.material)) - 1);
          }
          groups[i] = replacements.get(slot)!;
        }
        faceHits.add(edit);
      }
    }
    if (groups) {
      if (!moved) mesh.geometry = original.clone();
      groupFaces(mesh, groups, slots.length, vertex);
    }
    if (moved) {
      mesh.geometry.computeVertexNormals();
      mesh.geometry.deleteAttribute('tangent');
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    }
    mesh.material = slots.length === 1 ? slots[0] : slots;
  }
  const missed = edits.filter(edit => ((edit.move || edit.scale || edit.rotate) && !vertexHits.has(edit))
    || ((edit.material || edit.hide) && !faceHits.has(edit)));
  if (missed.length) {
    throw new Error(`No mesh, vertices or faces matched ${missed.map(edit => edit.id).join(', ')}. No changes applied. Check these regions together with design_read_canvas meshRegions before editing again. Do not probe with writes.`);
  }
}
