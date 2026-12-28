import { appStorage } from "../appStorage.ts";
import { invoke } from '@tauri-apps/api/core';

export type Balance = { credits: number | null; downloads: number | null; plan?: string };
export const estimate = 30;
export const meshConnectionRequired = 'Connect Meshy to continue.';
export const checkMeshy = (login = false) => invoke<Balance>('meshy_balance', { login });

type Job = { requestId: string; started: number; uploadId?: string; uploadedAt?: number; taskId?: string; taskType?: string; modelId?: string };
export async function jobKey(workspace: string, threadId: string, image: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([workspace, threadId, image])));
  return 'oms.meshy.' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function savedJob(key: string): Job | undefined {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const job: Job = JSON.parse(raw);
  if (!job.requestId || !Number.isFinite(job.started)) throw new Error('Could not restore the Meshy task.');
  if (!job.taskId && Date.now() - job.started >= 29 * 86400000) throw new Error('This request has expired. Check Meshy for the original model before retrying.');
  return job;
}

// Store only opaque IDs. Commit before submission, including retries after a lost response.
export async function generateModel(workspace: string, key: string, image: string, signal: AbortSignal, status: (message: string) => void) {
  signal.throwIfAborted();
  const job = savedJob(key) ?? { requestId: crypto.randomUUID(), started: Date.now() };
  const save = () => appStorage.setItem(key, JSON.stringify(job));
  if (job.modelId) return job.modelId;
  if (!job.taskId) {
    if (!job.uploadId || !job.uploadedAt || Date.now() - job.uploadedAt >= 23 * 3600000) {
      status('Sending the approved crop…');
      job.uploadId = await invoke<string>('meshy_upload', { image });
      job.uploadedAt = Date.now();
      save();
    }
    signal.throwIfAborted();
    status('Starting 3D generation…');
    let task: string | { taskId: string; taskType: string | null };
    try {
      task = await invoke('meshy_generate', { requestId: job.requestId, uploadId: job.uploadId });
    } catch (error) {
      if (error !== 'meshy_upload_unavailable') throw error;
      // Keep the idempotency key. Only another approved retry may transfer the crop again.
      delete job.uploadId;
      delete job.uploadedAt;
      save();
      throw new Error('Meshy no longer has this upload. Retry to send the same crop again.');
    }
    // A still-running desktop build can return just the ID during a frontend update.
    job.taskId = typeof task === 'string' ? task : task.taskId;
    job.taskType = typeof task === 'string' ? undefined : task.taskType ?? undefined;
    save();
  }
  for (let attempt = 0; attempt < 90; attempt++) {
    signal.throwIfAborted();
    const { status: state, progress } = await invoke<{ status: string; progress: number }>('meshy_progress', { taskId: job.taskId, taskType: job.taskType });
    signal.throwIfAborted();
    if (/^(FAILED|CANCELED|CANCELLED|EXPIRED)$/i.test(state)) {
      appStorage.removeItem(key);
      throw new Error('Meshy could not finish this model. Retrying may cost credits. You can also use SVG.');
    }
    if (/^(SUCCEEDED|SUCCESS|COMPLETED)$/i.test(state)) {
      status('Saving the model to the project…');
      job.modelId = await invoke<string>('meshy_download', { workspace, taskId: job.taskId, taskType: job.taskType });
      save();
      return job.modelId;
    }
    status('Generating 3D model · ' + Math.round(progress) + '%');
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
  throw new Error('Meshy is still processing. Retry to check again.');
}

// Only an explicit Connect action may launch browser sign-in. Allow and Retry are passive.
export async function generateApprovedModel(workspace: string, threadId: string, image: string, signal: AbortSignal, status: (message: string) => void, connect = false) {
  signal.throwIfAborted();
  status('Preparing 3D model…');
  const key = await jobKey(workspace, threadId, image);
  signal.throwIfAborted();
  const saved = savedJob(key);
  if (!saved?.modelId) {
    if (!saved?.taskId) {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) throw new Error('3D preview needs WebGL 2. Enable hardware acceleration or use SVG.');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    status(connect ? 'Finish signing in to Meshy in your browser…' : 'Checking Meshy credits…');
    const balance = await checkMeshy(connect);
    signal.throwIfAborted();
    if (!saved?.taskId && (balance.downloads === 0 || (balance.credits !== null && balance.credits < estimate))) {
      throw new Error('Meshy needs about ' + estimate + ' credits and one available download. Check your balance or use SVG.');
    }
  }
  const id = await generateModel(workspace, key, image, signal, status);
  signal.throwIfAborted();
  status('Preparing canvas preview…');
  const { modelPoster } = await import('../designs/modelRenderer');
  await modelPoster(workspace, id);
  return id;
}
