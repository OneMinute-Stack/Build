import type { DesignModel } from '../designs/model';
import { cameraOrbit, modelView, validateModelView } from '../designs/modelView';
import { record } from '../researchAI/artifacts';
import { validateModelEdits, type ModelEdit } from '../designs/modelEdits';

// Older agents tested many depths by submitting zero-distance moves. A new
// zero move has no visual effect, but replacing a saved edit can change geometry.
export function modelProbe(args: Record<string, unknown>, previous?: DesignModel) {
  if (!previous || !Array.isArray(args.edits) || args.edits.length !== 1 || args.groups || args.insertions) return;
  const patch = record(record(args.edits[0]).patch);
  if (!patch.model3d || Object.keys(patch).length !== 1) return;
  const model = record(patch.model3d);
  if (Object.keys(model).length !== 1 || !Array.isArray(model.edits) || !model.edits.length) return;
  if (!model.edits.every(edit => edit?.region && Array.isArray(edit.move) && edit.move.every((n: unknown) => n === 0)
    && !edit.material && !edit.scale && !edit.rotate && !previous.edits?.some(saved => saved.id === edit.id))) return;
  validateModelEdits(model.edits);
  return model.edits.map(({ mesh, region }) => ({ mesh, region: region! }));
}

function mergeEdits(saved: ModelEdit[], input: unknown) {
  if (input === undefined) return saved;
  if (!Array.isArray(input) || input.length > 64) throw new Error('Provide up to 64 named model edits.');
  if (!input.length) return [];
  const edits = new Map(saved.map(edit => [edit.id, edit]));
  const seen = new Set<string>();
  for (const value of input) {
    const patch = record(value);
    if (typeof patch.id !== 'string' || seen.has(patch.id)) throw new Error('Give each 3D edit a unique ID.');
    seen.add(patch.id);
    if (patch.remove === true && Object.keys(patch).length === 2) {
      if (!edits.delete(patch.id)) throw new Error('No such model edit: ' + patch.id);
    } else {
      const update = [patch];
      validateModelEdits(update);
      edits.set(patch.id, update[0]);
    }
  }
  return [...edits.values()];
}

export function modelSettings(input: unknown, previous?: DesignModel) {
  const patch = record(input);
  const id = patch.id === undefined ? previous?.id : patch.id;
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error('Use the model3d ID returned by design_choose_3d_asset.');
  if (patch.reset !== undefined && typeof patch.reset !== 'boolean') throw new Error('Use reset: true to restore the default 3D view.');
  const base = modelView(!patch.reset && previous?.id === id ? previous : undefined);
  const { id: _id, reset: _reset, orbit, edits, ...changes } = patch;
  for (const key of Object.keys(changes)) {
    if (!Object.prototype.hasOwnProperty.call(base, key)) throw new Error(`Unsupported model3d setting: ${key}. Read capabilities.model3d.`);
  }
  const view = { ...base, ...changes, edits: mergeEdits(previous?.id === id ? previous.edits ?? [] : [], edits) };
  if (orbit !== undefined) {
    if (patch.camera !== undefined) throw new Error('Choose either orbit or camera for this view.');
    const values = record(orbit);
    const current = cameraOrbit(base.camera);
    for (const key of Object.keys(values)) {
      if (!Object.prototype.hasOwnProperty.call(current, key)) throw new Error('Orbit supports azimuth, elevation and distance.');
    }
    const { azimuth, elevation, distance } = { ...current, ...values };
    if (![azimuth, elevation, distance].every(Number.isFinite) || Math.abs(elevation) > 90 || distance < .3 - 1e-9 || distance > 12 + 1e-9) {
      throw new Error('Use finite orbit angles in degrees, elevation -90 to 90, and distance 0.3 to 12.');
    }
    const a = (azimuth % 360) * Math.PI / 180, e = elevation * Math.PI / 180;
    const d = Math.min(12, Math.max(.3, distance));
    view.camera = [d * Math.cos(e) * Math.sin(a), d * Math.sin(e), d * Math.cos(e) * Math.cos(a)];
  }
  validateModelView(view);
  const distance = Math.hypot(...view.camera);
  if (distance < .3 - 1e-9 || distance > 12 + 1e-9) throw new Error('Camera distance must be between 0.3 and 12 model radii.');
  return { id, view };
}
