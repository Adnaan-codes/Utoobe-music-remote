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

// Maps simple controller actions to the local Pear Desktop API.
// Confirmed against pear-devs/pear-desktop's api-server source.
const ACTIONS = {
  'play-pause': { method: 'POST', path: '/toggle-play' },
  next: { method: 'POST', path: '/next' },
  previous: { method: 'POST', path: '/previous' },
  seek: { method: 'POST', path: '/seek-to', body: (p) => ({ seconds: p.seconds }) },
  volume: { method: 'POST', path: '/volume', body: (p) => ({ volume: p.level }) },
  'get-volume': { method: 'GET', path: '/volume' },
  shuffle: { method: 'POST', path: '/shuffle' },
  'get-song': { method: 'GET', path: '/song' },
  'get-queue': { method: 'GET', path: '/queue' },
  'clear-queue': { method: 'DELETE', path: '/queue' },
  'set-queue-index': { method: 'PATCH', path: '/queue', body: (p) => ({ index: p.index }) },
  'queue-add': {
    method: 'POST',
    path: '/queue',
    body: (p) => ({ videoId: p.videoId, insertPosition: p.insertPosition || 'INSERT_AT_END' }),
  },
};

async function callYtm(method, path, body) {
  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(YTM_TOKEN ? { Authorization: `Bearer ${YTM_TOKEN}` } : {}),
    },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(YTM_BASE + path, opts);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

// Pulls a flat list of {videoId, title, artist} out of YouTube's raw,
// deeply-nested internal search response. YouTube's exact shape can shift,
// so this walks the whole tree looking for musicResponsiveListItemRenderer
// nodes rather than assuming one fixed path.
function extractSongsFromSearch(payload, limit = 20) {
  const results = [];
  function walk(node) {
    if (results.length >= limit || node == null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const r = node.musicResponsiveListItemRenderer;
    if (r) {
      const videoId =
        r.playlistItemData?.videoId ||
        r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
          ?.playNavigationEndpoint?.watchEndpoint?.videoId;
      if (videoId) {
        const cols = r.flexColumns || [];
        const textOf = (c) =>
          c?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
            ?.map((run) => run.text)
            .join('') || '';
        const subtitleRuns = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        const category = (subtitleRuns[0]?.text || '').trim();
        const type = /video/i.test(category) ? 'video' : 'song';
        const artist = subtitleRuns
          .slice(1)
          .map((run) => run.text)
          .join('')
          .replace(/^\s*•\s*/, '')
          .trim();
        const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
        const thumbnail =
          thumbs && thumbs.length
            ? thumbs.reduce((biggest, t) => (t.width > biggest.width ? t : biggest)).url
            : null;
        results.push({
          videoId,
          title: textOf(cols[0]) || 'Unknown title',
          artist,
          type,
          thumbnail,
        });
      }
    }
    for (const key of Object.keys(node)) walk(node[key]);
  }
  walk(payload);
  return results;
}

// Pulls video IDs out of the queue response, in queue order, so we can find
// exactly where a just-added song landed instead of guessing with "next".
function extractQueueVideoIds(data) {
  const items = data?.items || [];
  return items.map((item) => {
    const r =
      item.playlistPanelVideoRenderer ||
      item.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
    return r?.videoId;
  });
}

// Parses the queue into a flat, displayable list: {index, videoId, title,
// artist, thumbnail} per item, in queue order.
function extractQueueItems(data) {
  const items = data?.items || [];
  return items
    .map((item, index) => {
      const r =
        item.playlistPanelVideoRenderer ||
        item.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
      if (!r || !r.videoId) return null;
      const title = r.title?.runs?.map((run) => run.text).join('') || 'Unknown title';
      const bylineRuns = r.longBylineText?.runs || r.shortBylineText?.runs || [];
      const artist = (bylineRuns.map((run) => run.text).join('').split(' • ')[0] || '').trim();
      const thumbs = r.thumbnail?.thumbnails;
      const thumbnail =
        thumbs && thumbs.length
          ? thumbs.reduce((biggest, t) => (t.width > biggest.width ? t : biggest)).url
          : null;
      return { index, videoId: r.videoId, title, artist, thumbnail };
    })
    .filter(Boolean);
}

let playVideoQueue = Promise.resolve();

function playVideo(videoId) {
  const request = playVideoQueue.then(async () => {
    const addRes = await callYtm('POST', '/queue', {
      videoId,
      insertPosition: 'INSERT_AFTER_CURRENT_VIDEO',
    });
    if (!addRes.ok) return addRes;

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const queueRes = await callYtm('GET', '/queue');
      const ids = extractQueueVideoIds(queueRes.data);
      const index = ids.indexOf(videoId);
      if (index !== -1) return callYtm('PATCH', '/queue', { index });
    }

    throw new Error(`Song ${videoId} was not added to the queue`);
  });
  playVideoQueue = request.catch(() => {});
  return request;
}

async function handleCommand(action, payload) {
  if (action === 'search') {
    const { ok, status, data } = await callYtm('POST', '/search', { query: payload.query });
    if (!ok) return { ok, status, data };
    return { ok: true, status, data: { songs: extractSongsFromSearch(data) } };
  }

  if (action === 'play-video') {
    return playVideo(payload.videoId);
  }

  if (action === 'get-queue-list') {
    const [queueRes, songRes] = await Promise.all([
      callYtm('GET', '/queue'),
      callYtm('GET', '/song'),
    ]);
    if (!queueRes.ok) return queueRes;
    return {
      ok: true,
      status: 200,
      data: {
        queue: extractQueueItems(queueRes.data),
        currentVideoId: songRes.ok ? songRes.data?.videoId : undefined,
      },
    };
  }

  const def = ACTIONS[action];
  if (!def) throw new Error(`Unknown action: ${action}`);
  return callYtm(def.method, def.path, def.body ? def.body(payload || {}) : undefined);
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
      const result = await handleCommand(msg.action, msg.payload || {});
      ws.send(JSON.stringify({ type: 'response', id: msg.id, ...result }));
    } catch (err) {
      ws.send(JSON.stringify({ type: 'response', id: msg.id, ok: false, error: err.message }));
    }
  });
});

// Push now-playing state to any connected controllers every second.
setInterval(async () => {
  if (controllers.size === 0) return;
  try {
    const song = await callYtm('GET', '/song');
    const volume = await callYtm('GET', '/volume');
    const payload = JSON.stringify({
      type: 'state',
      song: song.data,
      volume: volume.ok ? volume.data : undefined,
    });
    for (const c of controllers) {
      if (c.readyState === c.OPEN) c.send(payload);
    }
  } catch {
    // Pear Desktop might just be closed right now; ignore and retry next tick
  }
}, 1000);

server.listen(PORT, () => console.log(`Local server listening on port ${PORT}`));
