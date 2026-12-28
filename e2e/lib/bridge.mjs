// Client for the loopback bridge in src-tauri/src/e2e.rs. One JSON message per line.
import { connect } from 'node:net';
import { createInterface } from 'node:readline';

export async function openBridge(port, token) {
  const socket = connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject));
  const pending = new Map();
  let sequence = 0;
  const closed = () => { for (const { reject } of pending.values()) reject(new Error('Build closed the test connection.')); pending.clear(); };
  socket.on('close', closed).on('error', closed);
  // A WebView2 restart can reset the socket. readline forwards that error on
  // its own emitter even when the socket already has an error listener.
  createInterface({ input: socket }).on('error', closed).on('line', line => {
    const { id, result, error } = JSON.parse(line), waiting = pending.get(id);
    pending.delete(id);
    if (error) waiting?.reject(new Error(error)); else waiting?.resolve(result);
  });
  return {
    call: (method, params = {}) => new Promise((resolve, reject) => {
      if (socket.destroyed) { reject(new Error('Build is not running.')); return; }
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Build is stuck: no answer to “${method}” within 20 s.`)); }, 20_000);
      const settle = finish => value => { clearTimeout(timer); finish(value); };
      pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      socket.write(JSON.stringify({ id, token, method, params }) + '\n');
    }),
    close: () => socket.destroy(),
  };
}
