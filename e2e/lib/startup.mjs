// A failed launch has no journey yet. Save what we can without asking the
// unresponsive page for a screenshot or waiting for the bridge to open.
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { reports } from './paths.mjs';

async function windowsProcesses(pid) {
  // Follow just this test process and its WebView2 children. No window titles,
  // command lines, environment variables or unrelated processes in the report.
  const script = `
    $all = Get-CimInstance Win32_Process -Property Name,ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime
    $ids = @(${pid})
    for ($i = 0; $i -lt 3; $i++) {
      $ids += @($all | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.ParentProcessId -in $ids } | Select-Object -ExpandProperty ProcessId)
    }
    $all | Where-Object { $_.ProcessId -in $ids } | Select-Object Name,ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime | ConvertTo-Json
  `;
  const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-Command', script], { timeout: 5000, windowsHide: true });
  return stdout;
}

export async function saveStartup(app, started, stages) {
  const { pid, exitCode, signalCode } = app.child;
  const folder = join(reports, `startup-${app.run}-${started}`);
  await mkdir(folder, { recursive: true });
  const commands = await readFile(join(app.directory, 'commands.txt'), 'utf8').catch(() => '');
  const reached = ['storage_load', 'desktop_launch', 'provider_updates'].filter(command => commands.split(/\r?\n/).includes(command));
  const header = { reached, started: new Date(started).toISOString(), pid, exitCode, signalCode, freeMemory: freemem(), totalMemory: totalmem(), stages };
  await writeFile(join(folder, 'startup.json'), JSON.stringify(header, null, 2));
  await writeFile(join(folder, 'app.log'), app.log);
  if (process.platform === 'win32' && pid && exitCode === null && signalCode === null) {
    const tree = await windowsProcesses(pid).catch(() => null);
    if (tree) await writeFile(join(folder, 'processes.json'), tree);
    // Include late callbacks that arrived while Windows collected the tree.
    await writeFile(join(folder, 'app.log'), app.log);
  }
  return folder;
}
