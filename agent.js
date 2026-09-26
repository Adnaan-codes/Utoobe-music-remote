// agent.js — runs on the device that actually plays YouTube Music.
// Requires Pear Desktop (formerly th-ch/youtube-music) with the "API Server"
// plugin enabled. Requires Node.js 18+ (for built-in fetch).

const WebSocket = require('ws');

const RELAY_URL = process.env.RELAY_URL;   // e.g. wss://your-relay.onrender.com/agent
const AGENT_TOKEN = process.env.AGENT_TOKEN;
const YTM_BASE = process.env.YTM_BASE || 'http://localhost:26538/api/v1';
const YTM_TOKEN = process.env.YTM_TOKEN;   // token from the API Server plugin, if you enabled auth

if (!RELAY_URL || !AGENT_TOKEN) {
  console.error('Set RELAY_URL and AGENT_TOKEN environment variables before starting.');
  process.exit(1);
}

// Maps controller actions to the local Pear Desktop API.
// Open http://localhost:26538/swagger (or your configured port) in a browser
// on the playback device to see the exact paths for your installed version,
// and adjust this table if anything doesn't match.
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

let ws;
function connect() {
  ws = new WebSocket(`${RELAY_URL}?token=${AGENT_TOKEN}`);

  ws.on('open', () => console.log('Connected to relay'));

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

  ws.on('close', () => {
    console.log('Disconnected from relay, retrying in 5s');
    setTimeout(connect, 5000);
  });
  ws.on('error', (e) => console.error('Socket error:', e.message));

  // Push now-playing state out every couple of seconds so controllers stay in sync.
  const poll = setInterval(async () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      const song = await callYtm('get-song');
      ws.send(JSON.stringify({ type: 'state', song: song.data }));
    } catch {
      // playback device / app might just be closed; ignore and retry next tick
    }
  }, 2000);
  ws.on('close', () => clearInterval(poll));
}

connect();
