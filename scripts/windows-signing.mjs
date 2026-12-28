// The signed release uses the Azure CLI session from azure/login (OIDC) or az login.
// Keep the account and profile in publisher settings, outside the public repository.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

function settings() {
  const source = process.env.AZURE_SIGNING_METADATA || (!process.env.GITHUB_ACTIONS &&
    readFileSync(new URL('./windows-signing.local', import.meta.url), 'utf8'));
  if (!source) throw new Error('Set AZURE_SIGNING_METADATA. See Windows signing in DEVELOPMENT.md.');
  let config;
  try { config = JSON.parse(source); } catch { throw new Error('Invalid Azure signing metadata JSON.'); }
  const { Endpoint, CodeSigningAccountName, CertificateProfileName } = config ?? {};
  if (typeof Endpoint !== 'string' || !/^https:\/\/[a-z0-9]+\.codesigning\.azure\.net\/?$/i.test(Endpoint)
    || [CodeSigningAccountName, CertificateProfileName].some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error('Provide the regional Azure HTTPS endpoint, signing account name and certificate profile name.');
  }
  return {
    Endpoint, CodeSigningAccountName, CertificateProfileName,
    ExcludeCredentials: [
      'EnvironmentCredential', 'ManagedIdentityCredential', 'WorkloadIdentityCredential',
      'SharedTokenCacheCredential', 'VisualStudioCredential', 'VisualStudioCodeCredential',
      'AzurePowerShellCredential', 'AzureDeveloperCliCredential', 'InteractiveBrowserCredential',
    ],
  };
}

function tool(name) {
  const file = process.env[name]?.trim();
  if (!file || !isAbsolute(file) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Set ${name} to an absolute path to an installed file. See DEVELOPMENT.md.`);
  }
  return file;
}

export function windowsSignCommand() {
  settings();
  tool('WINDOWS_SIGNTOOL_PATH');
  tool('AZURE_ARTIFACT_SIGNING_DLIB');
  // NSIS invokes the uninstaller hook from a different working directory.
  return { cmd: process.execPath, args: [import.meta.filename, '%1'] };
}

function runSignTool(args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(TAURI_SIGNING_|AZURE_SIGNING_METADATA$)/i.test(name)));
  const result = spawnSync(tool('WINDOWS_SIGNTOOL_PATH'), args, { env, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    // The Microsoft client writes details to stdout, which Tauri discards
    // on failure. Surface diagnostic codes without printing credentials.
    const output = result.stdout + '\n' + result.stderr;
    const codes = output.match(/\b(?:AADSTS\d+|0x[0-9a-f]{6,8}|[A-Za-z]+Exception|Status:\s*\d{3}|ErrorCode:\s*\w+)\b/gi) ?? [];
    throw new Error(`SignTool ${args[0]} failed (exit ${result.status}): ${[...new Set(codes)].join(', ') || 'no diagnostic code'}`);
  }
  if (args[0] === 'verify') process.stdout.write(result.stdout);
}

export function verifyWindowsSignature(file) {
  // /tw turns a missing timestamp into a warning (non-zero exit code).
  runSignTool(['verify', '/pa', '/all', '/tw', '/v', file]);
}

if (process.argv[1] === import.meta.filename) {
  const file = process.argv[2];
  if (!file || !statSync(file).isFile()) throw new Error('Tauri must supply a file to sign.');
  const dir = mkdtempSync(join(tmpdir(), 'build-signing-'));
  try {
    const metadata = join(dir, 'metadata.json');
    writeFileSync(metadata, JSON.stringify(settings()), { mode: 0o600 });
    runSignTool(['sign', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256',
      '/dlib', tool('AZURE_ARTIFACT_SIGNING_DLIB'), '/dmdf', metadata, file]);
    verifyWindowsSignature(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
