import { invoke } from '@tauri-apps/api/core';
import { Box3, DirectionalLight, Group, HemisphereLight, LoadingManager, MathUtils, Mesh, PerspectiveCamera, Scene, Texture, Vector3, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { DesignModel } from './model';
import { modelView, type ModelView } from './modelView';
import type { MeshRegion } from './modelEdits';
import { applyModelEdits, inspectMeshRegions, meshInventory } from './modelGeometry';

async function loadSubject(workspace: string, id: string) {
  const bytes = await invoke<ArrayBuffer>('design_model_read', { workspace, id });
  const manager = new LoadingManager();
  manager.setURLModifier(url => {
    if (!url.startsWith('blob:')) throw new Error('External model resources are blocked.');
    return url;
  });
  const { scene: subject } = await new GLTFLoader(manager).parseAsync(bytes, '');
  const bounds = new Box3().setFromObject(subject);
  const radius = bounds.getSize(new Vector3()).length() / 2;
  // Keep ownership of source textures even if a material override drops its map.
  const textures = new Set<Texture>();
  subject.traverse(object => {
    if (object instanceof Mesh) for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  function dispose() {
    subject.traverse(object => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
    });
    for (const texture of textures) {
      if (typeof ImageBitmap !== 'undefined' && texture.source.data instanceof ImageBitmap) texture.source.data.close();
      texture.dispose();
    }
  }
  if (!Number.isFinite(radius) || !radius) { dispose(); throw new Error('This model has no visible geometry.'); }
  return { subject, bounds, radius, dispose };
}

export async function inspectModel(workspace: string, id: string, offset: number, regions?: MeshRegion[]) {
  const { subject, bounds, dispose } = await loadSubject(workspace, id);
  try {
    const inventory = meshInventory(subject, bounds, offset);
    return regions ? { ...inventory, regions: inspectMeshRegions(subject, bounds, regions) } : inventory;
  }
  finally { dispose(); }
}

export async function renderModel(workspace: string, id: string, saved?: ModelView) {
  const { subject, bounds, radius, dispose } = await loadSubject(workspace, id);
  let view = modelView(saved);
  let renderer: WebGLRenderer;
  try {
    applyModelEdits(subject, bounds, view.edits);
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch (error) { dispose(); throw error; }
  subject.position.sub(bounds.getCenter(new Vector3()));
  const scene = new Scene();
  const pivot = new Group();
  pivot.add(subject);
  const key = new DirectionalLight(0xffffff);
  const ambient = new HemisphereLight(0xffffff, 0xbac4dc);
  scene.add(pivot, key, ambient);
  const camera = new PerspectiveCamera(undefined, 1, radius * .01, radius * 60);
  const canvas = renderer.domElement;
  renderer.setSize(896, 896, false);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = radius * .3;
  controls.maxDistance = radius * 12;
  const draw = () => renderer.render(scene, camera);
  function restore() {
    controls.target.fromArray(view.target).multiplyScalar(radius);
    camera.position.fromArray(view.camera).multiplyScalar(radius).add(controls.target);
    camera.fov = view.fov;
    camera.updateProjectionMatrix();
    const [x, y, z] = view.rotation.map(MathUtils.degToRad);
    pivot.rotation.set(x, y, z);
    key.position.fromArray(view.lightPosition);
    key.intensity = view.light;
    ambient.intensity = view.ambient;
    controls.update(); draw();
  }
  restore();
  controls.addEventListener('change', draw);
  const stopWheel = (event: WheelEvent) => event.stopPropagation();
  canvas.addEventListener('wheel', stopWheel);
  return {
    canvas,
    orbit(offset: number[]) {
      camera.position.fromArray(offset).multiplyScalar(radius).add(controls.target);
      if (!controls.update()) draw();
    },
    light(value: number) { key.intensity = value; draw(); },
    reset() { view = { ...modelView(), edits: view.edits }; restore(); },
    snapshot(): DesignModel {
      draw();
      const poster = canvas.toDataURL('image/webp', .9);
      if (poster.length > 2_000_000) throw new Error('Preview is too large to embed.');
      const offset = camera.position.clone().sub(controls.target).divideScalar(radius);
      return { ...view, id, poster, camera: offset.toArray().map(n => MathUtils.clamp(n, -12, 12)), light: key.intensity };
    },
    dispose() {
      canvas.removeEventListener('wheel', stopWheel);
      controls.removeEventListener('change', draw);
      controls.dispose();
      dispose();
      renderer.dispose(); renderer.forceContextLoss(); canvas.remove();
    },
  };
}

// Retain just the last poster between the choice tool and the subsequent canvas write.
let recent: { workspace: string; settings: string; model: DesignModel } | undefined;
export async function modelPoster(workspace: string, id: string, saved?: ModelView) {
  const settings = JSON.stringify(modelView(saved));
  if (recent?.workspace === workspace && recent.model.id === id && recent.settings === settings) return recent.model;
  const view = await renderModel(workspace, id, saved);
  try {
    const model = view.snapshot();
    recent = { workspace, settings, model };
    return model;
  } finally { view.dispose(); }
}
