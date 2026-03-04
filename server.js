/**
 * server.js – Express + WebSocket backend for smarrtgovee.
 *
 * HTTP  → static files + REST API
 * WS    → real-time color pushes from frontend to lights
 */

'use strict';

const http    = require('http');
const path    = require('path');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const GoveeLAN = require('./govee-lan');

const PORT = process.env.PORT || 3000;

const app    = express();
const server = http.createServer(app);
const wss    = new WebSocketServer({ server });
const govee  = new GoveeLAN();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/* ── REST API ───────────────────────────────────────────────────── */

/** GET /api/devices – list known devices */
app.get('/api/devices', (_req, res) => {
  res.json(govee.getDevices());
});

/** POST /api/scan – broadcast Govee discovery */
app.post('/api/scan', async (_req, res) => {
  const devices = await govee.scan();
  res.json(devices);
});

/** POST /api/devices – manually add device by IP */
app.post('/api/devices', async (req, res) => {
  const { ip } = req.body;
  if (!ip) return res.status(400).json({ error: 'ip required' });
  const device = await govee.addDevice(ip);
  res.json(device);
});

/** DELETE /api/devices/:ip – remove device */
app.delete('/api/devices/:ip', (req, res) => {
  govee.removeDevice(req.params.ip);
  res.json({ ok: true });
});

/** POST /api/command – send raw command to one or all devices */
app.post('/api/command', async (req, res) => {
  const { ip, cmd } = req.body;
  if (!cmd) return res.status(400).json({ error: 'cmd required' });

  const targets = ip
    ? [ip]
    : govee.getDevices().map((d) => d.ip);

  await Promise.all(targets.map((t) => govee.sendCommand(t, cmd)));
  res.json({ ok: true, sent: targets.length });
});

/** POST /api/power */
app.post('/api/power', async (req, res) => {
  const { ip, on } = req.body;
  const targets = ip ? [ip] : govee.getDevices().map((d) => d.ip);
  await Promise.all(targets.map((t) => govee.setPower(t, on !== false)));
  res.json({ ok: true });
});

/** POST /api/brightness */
app.post('/api/brightness', async (req, res) => {
  const { ip, value } = req.body;
  const targets = ip ? [ip] : govee.getDevices().map((d) => d.ip);
  await Promise.all(targets.map((t) => govee.setBrightness(t, value ?? 100)));
  res.json({ ok: true });
});

/** POST /api/color – solid color */
app.post('/api/color', async (req, res) => {
  const { ip, r, g, b } = req.body;
  const targets = ip ? [ip] : govee.getDevices().map((d) => d.ip);
  await Promise.all(targets.map((t) => govee.setColor(t, r ?? 255, g ?? 255, b ?? 255)));
  res.json({ ok: true });
});

/** POST /api/segments – per-segment colors */
app.post('/api/segments', async (req, res) => {
  const { ip, colors } = req.body;
  if (!colors || !Array.isArray(colors)) {
    return res.status(400).json({ error: 'colors array required' });
  }
  const targets = ip ? [ip] : govee.getDevices().map((d) => d.ip);
  await Promise.all(targets.map((t) => govee.setSegments(t, colors)));
  res.json({ ok: true });
});

/* ── WebSocket – real-time color stream ────────────────────────── */
/*
 * Clients connect and send JSON messages:
 *   { type: 'segments', ip?, colors: [{r,g,b},...] }
 *   { type: 'color',    ip?, r, g, b }
 *   { type: 'brightness', ip?, value }
 *   { type: 'power',    ip?, on }
 */
wss.on('connection', (ws) => {
  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (_) { return; }

    const targets = msg.ip
      ? [msg.ip]
      : govee.getDevices().map((d) => d.ip);

    if (!targets.length) return;

    try {
      switch (msg.type) {
        case 'segments':
          if (msg.colors) {
            await Promise.all(targets.map((t) => govee.setSegments(t, msg.colors)));
          }
          break;
        case 'color':
          await Promise.all(
            targets.map((t) => govee.setColor(t, msg.r ?? 255, msg.g ?? 255, msg.b ?? 255))
          );
          break;
        case 'brightness':
          await Promise.all(targets.map((t) => govee.setBrightness(t, msg.value ?? 100)));
          break;
        case 'power':
          await Promise.all(targets.map((t) => govee.setPower(t, msg.on !== false)));
          break;
      }
    } catch (err) {
      ws.send(JSON.stringify({ type: 'error', message: err.message }));
    }
  });
});

/* ── Govee event forwarding to all WS clients ───────────────────── */
govee.on('device', (d) => broadcast({ type: 'device', device: d }));
govee.on('status', (s) => broadcast({ type: 'status', status: s }));

function broadcast(obj) {
  const data = JSON.stringify(obj);
  wss.clients.forEach((c) => {
    if (c.readyState === WebSocket.OPEN) c.send(data);
  });
}

/* ── Start ──────────────────────────────────────────────────────── */
govee.on('ready', () => {
  server.listen(PORT, '0.0.0.0', () => {
    const ifaces = require('os').networkInterfaces();
    let localIp = 'localhost';
    for (const list of Object.values(ifaces)) {
      for (const iface of list) {
        if (iface.family === 'IPv4' && !iface.internal) {
          localIp = iface.address;
          break;
        }
      }
      if (localIp !== 'localhost') break;
    }
    console.log(`\n🎨  smarrtgovee running!`);
    console.log(`   Local:   http://localhost:${PORT}`);
    console.log(`   Network: http://${localIp}:${PORT}\n`);
  });
});
