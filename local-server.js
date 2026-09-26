// local-server.js — runs on the SAME machine that plays YouTube Music.
// Exposed to the internet via a Cloudflare Tunnel, so no separate cloud
// relay or hosting account is needed. Requires Node.js 18+.
// Requires Pear Desktop (formerly th-ch/youtube-music) with the
// "API Server" plugin enabled.

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const CONTROL_TOKEN = process.env.CONTROL_TOKEN;
const YTM_BASE = process.env.YTM_BASE || 'http://localhost:26538/api/v1';
const YTM_TOKEN = process.env.YTM_TOKEN; // token from the API Server plugin, if you enabled auth

if (!CONTROL_TOKEN) {
  console.error('Set a CONTROL_TOKEN environment variable before starting.');
  process.exit(1);
}

// Maps controller actions to the local Pear Desktop API.
// Open http://localhost:26538/swagger on this machine to confirm exact
// paths for your installed version and adjust this table if needed.
const ACTIONS = {
  'play-pause': { method: 'POST', path: '/toggle-play' },
  next: { method: 'POST', path: '/next' },
  previous: { method: 'POST', path: '/previous' },
  seek: { method: 'POST', path: '/seek', body: (p) => ({ seconds: p.seconds }) },
  volume: { method: 'POST', path: '/volume', body: (p) => ({ volume: p.level }) },
  shuffle: { method: 'POST', path: '/shuffle' },
  'get-song': { method: 'GET', path: '/song' },
  'get-queue': { method: 'GET', path: '/queue' },
  'queue-add': {
    method: 'POST',
    path: '/queue',
    body: (p) => ({ videoId: p.videoId, insertPosition: 'INSERT_AFTER_CURRENT_VIDEO' }),
  },
};

async function callYtm(action, payload) {
  const def = ACTIONS[action];
  if (!def) throw new Error(`Unknown action: ${action}`);
  const opts = {
    method: def.method,
    headers: {
      'Content-Type': 'application/json',
      ...(YTM_TOKEN ? { Authorization: `Bearer ${YTM_TOKEN}` } : {}),
    },
  };
  if (def.body) opts.body = JSON.stringify(def.body(payload || {}));
  const res = await fetch(YTM_BASE + def.path, opts);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('ok'); // also a handy health check for the tunnel
});

const wss = new WebSocketServer({ noServer: true });
const controllers = new Set();

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== '/control' || url.searchParams.get('token') !== CONTROL_TOKEN) {
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});

wss.on('connection', (ws) => {
  controllers.add(ws);
  console.log('Controller connected');
  ws.on('close', () => controllers.delete(ws));

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type !== 'command') return;
    try {
      const result = await callYtm(msg.action, msg.payload);
      ws.send(JSON.stringify({ type: 'response', id: msg.id, ...result }));
    } catch (err) {
      ws.send(JSON.stringify({ type: 'response', id: msg.id, ok: false, error: err.message }));
    }
  });
});

// Push now-playing state to any connected controllers every couple of seconds.
setInterval(async () => {
  if (controllers.size === 0) return;
  try {
    const song = await callYtm('get-song');
    const payload = JSON.stringify({ type: 'state', song: song.data });
    for (const c of controllers) {
      if (c.readyState === c.OPEN) c.send(payload);
    }
  } catch {
    // Pear Desktop might just be closed right now; ignore and retry next tick
  }
}, 2000);

server.listen(PORT, () => console.log(`Local server listening on port ${PORT}`));
