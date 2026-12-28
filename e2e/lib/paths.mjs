import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const target = join(root, 'src-tauri', 'target', 'e2e');
export const exe = process.platform === 'win32' ? '.exe' : '';
export const executable = join(target, 'debug', `oneminute-build${exe}`);
export const agentLauncher = join(target, 'debug', 'examples', `e2e-agent${exe}`);
export const nodeRuntime = join(target, 'debug', `build-node${exe}`);
export const reports = join(root, 'e2e', 'report');
