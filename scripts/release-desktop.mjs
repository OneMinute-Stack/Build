import { buildRelease } from './release-updates.mjs';

if (process.platform === 'darwin') await import('./release-macos.mjs');
else if (process.platform === 'linux') buildRelease('deb,appimage');
else if (process.platform === 'win32') buildRelease('nsis');
else throw new Error('Unsupported desktop platform.');
