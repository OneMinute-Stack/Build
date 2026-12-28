// Saved as layer data. Never modify a shared GLB or accept executable shaders.
export type ModelMaterial = {
  color?: string; emissive?: string; emissiveIntensity?: number;
  roughness?: number; metalness?: number; opacity?: number;
  texture?: boolean; wireframe?: boolean; doubleSided?: boolean; flatShading?: boolean;
};
type Addition = { shape: 'box' | 'sphere' | 'cylinder' | 'cone'; center: number[]; size: number[] }
  | { shape: 'mesh'; vertices: number[]; triangles: number[] };
export type ModelEdit = {
  id: string; mesh?: number; region?: number[];
  move?: number[]; scale?: number[]; rotate?: number[]; pivot?: number[];
  material?: ModelMaterial; hide?: boolean; add?: Addition;
};

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function fields(value: unknown, allowed: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected 3D edit properties.');
  for (const key of Object.keys(value)) check(allowed.includes(key), 'Unsupported 3D edit property: ' + key);
}
function vector(value: number[], size: number, min: number, max: number) {
  check(Array.isArray(value) && value.length === size && value.every(n => Number.isFinite(n) && n >= min && n <= max),
    `Expected ${size} model coordinates between ${min} and ${max}.`);
}

export type MeshRegion = { mesh?: number; region: number[] };

function validateSelection(edit: Pick<ModelEdit, 'mesh' | 'region'>) {
  if (edit.mesh !== undefined) check(Number.isSafeInteger(edit.mesh) && edit.mesh >= 0, 'Use the mesh index from the model inventory.');
  if (edit.region !== undefined) {
    vector(edit.region, 6, 0, 1);
    check(edit.region.slice(0, 3).every((v, i) => v < edit.region![i + 3]), 'Region minimums must precede maximums. Use [minX,minY,minZ,maxX,maxY,maxZ].');
  }
}

export function validateMeshRegions(input: unknown): asserts input is MeshRegion[] {
  check(Array.isArray(input) && input.length > 0 && input.length <= 64, 'Provide 1–64 model regions to inspect.');
  for (const selection of input) {
    fields(selection, ['mesh', 'region']);
    check(selection.region !== undefined, 'Provide a region for each selection.');
    validateSelection(selection);
  }
}

export function validateModelEdits(input: unknown): asserts input is ModelEdit[] {
  check(Array.isArray(input) && input.length <= 64, 'Use at most 64 edits per model.');
  const ids = new Set<string>();
  let points = 0;
  for (const edit of input as ModelEdit[]) {
    fields(edit, ['id', 'mesh', 'region', 'move', 'scale', 'rotate', 'pivot', 'material', 'hide', 'add']);
    check(typeof edit.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(edit.id) && !ids.has(edit.id), 'Give each 3D edit a unique ID.');
    ids.add(edit.id);
    validateSelection(edit);
    if (edit.move !== undefined) vector(edit.move, 3, -4, 4);
    if (edit.scale !== undefined) vector(edit.scale, 3, .01, 10);
    if (edit.rotate !== undefined) vector(edit.rotate, 3, -360, 360);
    if (edit.pivot !== undefined) vector(edit.pivot, 3, -2, 3);
    if (edit.hide !== undefined) check(edit.hide === true && !edit.material && !edit.add && !edit.move && !edit.rotate && !edit.scale, 'Use hide:true as a separate geometry edit.');
    if (edit.material !== undefined) {
      fields(edit.material, ['color', 'emissive', 'emissiveIntensity', 'roughness', 'metalness', 'opacity', 'texture', 'wireframe', 'doubleSided', 'flatShading']);
      check(Object.keys(edit.material).length, 'Provide material properties.');
      for (const [key, value] of Object.entries(edit.material)) {
        if (key === 'color' || key === 'emissive') check(typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value), 'Use a six-digit hex material color.');
        else if (['texture', 'wireframe', 'doubleSided', 'flatShading'].includes(key)) check(typeof value === 'boolean', 'Expected a material toggle.');
        else check(typeof value === 'number' && value >= 0 && value <= (key === 'emissiveIntensity' ? 10 : 1), 'Invalid material intensity.');
      }
    }
    if (edit.add !== undefined) {
      const part = edit.add;
      check(edit.mesh === undefined && !edit.region, 'New geometry cannot select a source mesh or region.');
      check(part && typeof part === 'object', 'Expected new geometry.');
      if (part.shape === 'mesh') {
        fields(part, ['shape', 'vertices', 'triangles']);
        const { vertices, triangles } = part;
        check(Array.isArray(vertices) && vertices.length >= 9 && vertices.length % 3 === 0 && Array.isArray(triangles) && triangles.length >= 3 && triangles.length % 3 === 0, 'Supply XYZ vertices and indexed triangles.');
        points += vertices.length + triangles.length;
        check(points <= 60000, 'Reduce custom model geometry to 60,000 values.');
        vector(vertices, vertices.length, -2, 3);
        check(triangles.every(n => Number.isInteger(n) && n >= 0 && n < vertices.length / 3), 'Invalid triangle index.');
      } else {
        fields(part, ['shape', 'center', 'size']);
        check(['box', 'sphere', 'cylinder', 'cone'].includes(part.shape), 'Unsupported 3D shape.');
        vector(part.center, 3, -2, 3);
        vector(part.size, 3, .001, 5);
      }
    }
    check(edit.move || edit.scale || edit.rotate || edit.material || edit.hide || edit.add, 'Provide a geometry or material change.');
  }
}
