import { validateModelEdits, type ModelEdit } from './modelEdits.ts';

// Camera offsets and target coordinates are in bounding-sphere radii, independent of GLB units.
export type ModelView = {
  edits?: ModelEdit[];
  camera: number[];
  light: number;
  target?: number[];
  rotation?: number[];
  fov?: number;
  lightPosition?: number[];
  ambient?: number;
};

export function modelView(saved?: ModelView): Required<ModelView> {
  return {
    edits: saved?.edits ?? [],
    camera: saved?.camera ?? [0, .35, 3.25], light: saved?.light ?? 2.4,
    target: saved?.target ?? [0, 0, 0], rotation: saved?.rotation ?? [0, 0, 0],
    fov: saved?.fov ?? 36, lightPosition: saved?.lightPosition ?? [3, 5, 4], ambient: saved?.ambient ?? 1.8,
  };
}

export function validateModelView(view: Record<string, unknown>) {
  if (view.edits !== undefined) validateModelEdits(view.edits);
  const bounded = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
  for (const [key, max] of Object.entries({ camera: 12, target: 2, rotation: 360, lightPosition: 100 })) {
    const value = view[key];
    if (value === undefined && key !== 'camera') continue;
    if (!Array.isArray(value) || value.length !== 3 || !value.every(n => bounded(n, -max, max)) ||
        ((key === 'camera' || key === 'lightPosition') && !Math.hypot(...value))) {
      throw new Error(`Invalid model ${key}. Use three coordinates between ${-max} and ${max}.`);
    }
  }
  for (const key of ['light', 'ambient']) {
    if (key === 'ambient' && view[key] === undefined) continue;
    if (!bounded(view[key], 0, 6)) throw new Error(`Model ${key} must be between 0 and 6.`);
  }
  if (view.fov !== undefined && !bounded(view.fov, 10, 100)) throw new Error('Model fov must be between 10 and 100 degrees.');
}

export function cameraOrbit([x, y, z]: number[]) {
  const degrees = 180 / Math.PI;
  return { azimuth: Math.atan2(x, z) * degrees, elevation: Math.atan2(y, Math.hypot(x, z)) * degrees, distance: Math.hypot(x, y, z) };
}

// Use the on-screen model size, so orbit speed follows canvas zoom.
export function dragCamera(camera: number[], dx: number, dy: number, size: number) {
  const { azimuth, elevation, distance } = cameraOrbit(camera);
  const degrees = 360 / Math.max(1, size);
  const a = (azimuth - dx * degrees) * Math.PI / 180;
  const e = Math.max(-89.99, Math.min(89.99, elevation + dy * degrees)) * Math.PI / 180;
  return [distance * Math.cos(e) * Math.sin(a), distance * Math.sin(e), distance * Math.cos(e) * Math.cos(a)];
}
