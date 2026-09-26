// server.js — Cloud relay for the YouTube Music remote control project
// Both the agent (playback device) and controllers (your phone etc.) connect
// out to this server, so no port-forwarding or static IP is needed anywhere.

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const AGENT_TOKEN = process.env.AGENT_TOKEN;
const CONTROL_TOKEN = process.env.CONTROL_TOKEN;

if (!AGENT_TOKEN || !CONTROL_TOKEN) {
  console.error('Set AGENT_TOKEN and CONTROL_TOKEN environment variables before starting.');
  process.exit(1);
}

// Plain HTTP server: doubles as a health check endpoint, and as something
// that keeps a free-tier host from treating the service as fully idle.
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('ok');
});

const wss = new WebSocketServer({ noServer: true });

let agentSocket = null;
const controllers = new Set();

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = url.searchParams.get('token');
  const role =
    url.pathname === '/agent' ? 'agent' : url.pathname === '/control' ? 'control' : null;

  if (!role) return socket.destroy();
  if (role === 'agent' && token !== AGENT_TOKEN) return socket.destroy();
  if (role === 'control' && token !== CONTROL_TOKEN) return socket.destroy();

  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.role = role;
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws) => {
  if (ws.role === 'agent') {
    if (agentSocket) agentSocket.close(4000, 'replaced by new agent connection');
    agentSocket = ws;
    console.log('Agent connected');
    broadcastToControllers({ type: 'agent-status', online: true });

    ws.on('message', (data) => broadcastToControllers(data.toString()));

    ws.on('close', () => {
      if (agentSocket === ws) agentSocket = null;
      console.log('Agent disconnected');
      broadcastToControllers({ type: 'agent-status', online: false });
    });
  } else {
    controllers.add(ws);
    console.log('Controller connected');
    ws.send(JSON.stringify({ type: 'agent-status', online: !!agentSocket }));

    ws.on('message', (data) => {
      if (agentSocket && agentSocket.readyState === agentSocket.OPEN) {
        agentSocket.send(data.toString());
      } else {
        ws.send(JSON.stringify({ type: 'error', message: 'Playback device is offline' }));
      }
    });

    ws.on('close', () => controllers.delete(ws));
  }
});

function broadcastToControllers(msg) {
  const payload = typeof msg === 'string' ? msg : JSON.stringify(msg);
  for (const c of controllers) {
    if (c.readyState === c.OPEN) c.send(payload);
  }
}

server.listen(PORT, () => console.log(`Relay listening on port ${PORT}`));
