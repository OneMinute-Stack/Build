import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { once } from 'node:events';

const reads = new Set(['', '/stream-mode', '/stream-settings', '/orientation', '/fold', '/foreground',
  '/location', '/software-keyboard', '/uimode', '/night-mode', '/network', '/font-scale', '/font-weight',
  '/display-density', '/reduce-motion', '/high-text-contrast', '/screenshot']);
const writes = new Set(['/orientation', '/screenshot', '/swipe', '/tap', '/key']);

// Only expose this device's screen and controls. Device management stays on the native pipe.
export async function streamServer({ hub, WebSocketServer, origin, token, device, model, ios = false }) {
  const prefix = ios ? '/vendor/serve-sim' : '/vendor/serve-emu';
  const protocol = ios ? 'serve-sim.token.' : 'serve-emu.token.';
  const socketPath = prefix + (ios ? '/helper/ws' : '/ws');
  const videoPath = prefix + '/helper/' + device + '/stream.avcc';
  const secret = Buffer.from(token);
  function matches(value) {
    const candidate = Buffer.from(value ?? '');
    return secret.length === candidate.length && timingSafeEqual(secret, candidate);
  }
  const cors = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST',
    'access-control-expose-headers': '*',
    'cache-control': 'no-store',
  };
  const sameClient = req => req.headers.origin === origin && req.headers.host === host;
  function forward(req, url, signal) {
    const headers = new Headers({ host: url.host, origin: url.origin, authorization: 'Bearer ' + token });
    for (const key of ['content-type', 'sec-websocket-protocol', 'upgrade', 'connection']) {
      if (req.headers[key]) headers.set(key, req.headers[key]);
    }
    const body = req.method === 'POST' ? Readable.toWeb(req) : undefined;
    return new Request(url, { method: req.method, headers, signal, body, ...(body && { duplex: 'half' }) });
  }

  const server = createServer(async (req, res) => {
    if (!sameClient(req)) return res.writeHead(403).end();
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    try {
      const url = new URL(base + req.url);
      const events = ios && req.method === 'GET' && url.pathname === prefix + '/api/events';
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization)?.[1];
      if (!matches(bearer) && !(events && matches(url.searchParams.get('token')))) return res.writeHead(401, cors).end();
      if (!ios && url.pathname === prefix + '/api/devices' && req.method === 'GET') {
        return res.writeHead(200, { ...cors, 'content-type': 'application/json' })
          .end(JSON.stringify({ devices: [{ serial: device, model }], defaultSerial: device }));
      }
      const route = url.pathname.slice((prefix + '/api').length);
      const allowed = req.method === 'GET' ? reads : req.method === 'POST' ? writes : null;
      const video = ios && req.method === 'GET' && url.pathname === videoPath;
      const api = ios ? events || (req.method === 'GET' && url.pathname === prefix + '/api') ||
        (req.method === 'POST' && url.pathname === prefix + '/api/screenshot') :
        url.pathname.startsWith(prefix + '/api') && allowed?.has(route);
      if (!video && !(api && url.searchParams.get('device') === device)) return res.writeHead(403, cors).end();
      if (video) url.search = '';
      else url.searchParams.set('device', device);
      const closed = new AbortController();
      res.once('close', () => closed.abort());
      const out = await hub.default(forward(req, url, closed.signal));
      if (!out) return res.writeHead(404, cors).end();
      const headers = Object.fromEntries([...out.headers].filter(([k]) => !/^(access-control-|vary)/.test(k)));
      res.writeHead(out.status, { ...headers, ...cors });
      if (!out.body) return res.end();
      const body = Readable.fromWeb(out.body, { signal: closed.signal });
      body.on('error', () => res.destroy()).pipe(res);
    } catch {
      if (res.headersSent) res.destroy();
      else res.writeHead(500, cors).end();
    }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    try {
      const url = new URL(base + req.url);
      const protocols = (req.headers['sec-websocket-protocol'] ?? '').split(',').map(s => s.trim());
      const authorized = protocols.some(p => p.startsWith(protocol) && matches(p.slice(protocol.length)));
      if (!sameClient(req) || !authorized || url.pathname !== socketPath || url.searchParams.get('device') !== device) {
        return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      }
      url.searchParams.set('device', device);
      const request = forward(req, url);
      wss.handleUpgrade(req, socket, head, ws => hub.webSocketHandlers[url.pathname](ws, request, wss));
    } catch {
      socket.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const base = 'http://' + host;
  return {
    baseUrl: base + prefix,
    viewers: () => wss.clients.size,
    close() {
      server.close();
      for (const ws of wss.clients) ws.terminate();
      server.closeAllConnections();
    },
  };
}
