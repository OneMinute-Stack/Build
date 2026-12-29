// Local stand-ins for everything Build reaches over the network: its own
// backend, and a proxy that refuses and records any other address.
import { createServer } from 'node:http';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const read = async request => { const parts = []; for await (const part of request) parts.push(part); return Buffer.concat(parts); };
const digest = bytes => createHash('sha256').update(bytes).digest('base64url');

/** Check a signed request as the real backend does. Returns the reason it is invalid. */
function problem(request, url, body, now, nonce, token) {
  const [header, claims, signature] = String(request.headers.dpop ?? '').split('.');
  if (!signature) return 'missing proof';
  const { jwk } = JSON.parse(Buffer.from(header, 'base64url')), claim = JSON.parse(Buffer.from(claims, 'base64url'));
  if (!verify(null, Buffer.from(`${header}.${claims}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'))) return 'bad signature';
  if (claim.htu !== url || claim.htm !== 'POST' || claim.bht !== digest(body)) return 'proof for another request';
  if (nonce && claim.nonce !== nonce) return 'wrong nonce';
  // As strict as the real backend, so a wrong clock would be refused.
  if (Math.abs(claim.iat - now) > 60) return 'proof from another time';
  if (token && (request.headers.authorization !== `DPoP ${token}` || claim.ath !== digest(token))) return 'wrong token';
}

/** Sends a package as the registry does, or as a bad connection does (see `download` below). */
async function sendPackage(request, response, bytes, download) {
  const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
  download.requests.push(from);
  if (download.status) { response.writeHead(download.status).end(); return; }
  if (from >= bytes.length) { response.writeHead(416, { 'content-range': `bytes */${bytes.length}` }).end(); return; }
  response.setMaxListeners(0);
  response.writeHead(from ? 206 : 200, { 'content-length': bytes.length - from, ...(from && { 'content-range': `bytes ${from}-${bytes.length - 1}/${bytes.length}` }) });
  for (let at = from; at < bytes.length && !response.destroyed; at += 64 * 1024) {
    while (download.holdAt <= at && !response.destroyed) await new Promise(resolve => setTimeout(resolve, 20));
    if (download.cutAt <= at) { download.cutAt = undefined; await new Promise(resolve => setTimeout(resolve, 100)); response.destroy(); return; }
    // Wait until it is sent, so a dropped connection loses nothing that came before.
    await new Promise(resolve => { response.write(bytes.subarray(at, at + 64 * 1024), resolve); response.once('close', resolve); });
  }
  response.end();
}

export async function startServices() {
  const received = [], refused = [];
  const liveAgents = new Set();
  const state = { transcript: 'hello from the microphone', voiceStatus: 200, telemetryStatus: 202, diagnosticsStatus: 202, clock: 0, skills: {},
    // Official packages by file name. `holdAt` stops sending at that byte, `cutAt` drops the connection there once.
    packages: {}, download: { requests: [], holdAt: undefined, cutAt: undefined, status: undefined } };
  let origin;
  const backend = createServer(async (request, response) => {
    // The OS closes this connection even when a scripted agent is killed.
    // Keep it open across app restarts so surviving agents stay visible.
    if (request.url === '/e2e/agent') {
      const id = randomUUID();
      liveAgents.add(id);
      response.on('close', () => liveAgents.delete(id));
      response.writeHead(200, { 'x-agent-id': id });
      response.flushHeaders();
      return;
    }
    const body = await read(request);
    const reply = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
    // The skills in Build's public repository.
    const skill = /^\/raw\.githubusercontent\.com\/.*\/skills\/([^/]+)$/.exec(request.url)?.[1];
    if (request.url.startsWith('/api.github.com/')) { reply(200, Object.entries(state.skills).map(([name, text]) => ({ name, type: 'file', size: text.length }))); return; }
    if (skill) { response.end(state.skills[decodeURIComponent(skill)]); return; }
    const offered = /^\/packages\/(.+)$/.exec(request.url)?.[1];
    if (offered) { await sendPackage(request, response, state.packages[offered], state.download); return; }
    // `clock` moves the time of the backend, as if this computer had a wrong one.
    const now = Math.floor(Date.now() / 1000) + state.clock;
    const invalid = request.url === '/v1/auth/challenge' ? undefined
      : problem(request, origin + request.url, body, now, request.url === '/v1/auth/token' && 'e2e-nonce', request.url !== '/v1/auth/token' && 'e2e-token');
    const type = request.headers['content-type'];
    received.push({ path: request.url, type, invalid, body: type?.startsWith('application/json') ? JSON.parse(body) : body });
    if (invalid) reply(401, { error: invalid });
    else if (request.url === '/v1/auth/challenge') reply(200, { nonce: 'e2e-nonce', time: now });
    else if (request.url === '/v1/auth/token') reply(200, { access_token: 'e2e-token', expires_in: 300, token_type: 'DPoP' });
    else if (request.url === '/v1/voice/transcriptions') reply(state.voiceStatus, { text: state.transcript });
    else if (request.url.startsWith('/v1/telemetry')) reply(state.telemetryStatus, {});
    else if (request.url === '/v1/diagnostics') reply(state.diagnosticsStatus, {});
    else reply(404, {});
  });
  const proxy = createServer((request, response) => { refused.push(request.url); response.writeHead(502).end(); });
  proxy.on('connect', (request, socket) => { refused.push(request.url); socket.on('error', () => {}).end('HTTP/1.1 403 Blocked by the tests\r\n\r\n'); });
  origin = await listen(backend);
  return {
    backend: origin, proxy: await listen(proxy), received, refused, state, liveAgents,
    close: () => Promise.all([backend, proxy].map(server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }))),
  };
}
