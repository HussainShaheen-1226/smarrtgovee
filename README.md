# smarrtgovee

A web-based Govee LED light controller that connects directly to your lights over your local network using the **Govee LAN API** — no cloud, no subscription required.

## Features

| Tab | Description |
|-----|-------------|
| 🎨 **Color** | HSB color wheel, RGB sliders, hex input, 20 quick-access presets, brightness bar |
| ✨ **Vibes** | 12 ambient light animations — Rainbow Flow, Breathing, Chase, Wave, Strobe, Twinkle, Comet, Sunrise, Lava Lamp, Police, Void, Palette Wave |
| 🎵 **Music** | Microphone-reactive modes: Pulse, Spectrum (per-segment), Bass Flash, Wave — with adjustable sensitivity and color mapping |
| 🖥 **DreamView** | Screen-capture color mirroring — samples colours from your screen and maps them to your lights in real time. Three layouts: **Edge** (perimeter), **Grid**, **Center strip** |
| 📍 **Segment Map** | Visual per-segment painter — click individual segments to set colours, shift-click to mark the center, then push to the light |

**Global controls** in the top bar: power toggle, brightness slider, WebSocket connection indicator.

## Requirements

- Node.js 18+
- Govee lights with **LAN Control** enabled in the Govee Home app  
  *(Settings → Device Settings → LAN Control)*
- Both your computer and the lights on the **same Wi-Fi network**

## Setup

```bash
npm install
npm start
```

The terminal will print two URLs:

```
🎨  smarrtgovee running!
   Local:   http://localhost:3000
   Network: http://192.168.x.x:3000   ← open this on any device on your Wi-Fi
```

Open either URL in a browser.

## Adding Your Lights

1. Open the **Govee Home** app → your device → **Settings → LAN Control** → enable it.
2. In smarrtgovee: enter the light's IP address in the **Devices** sidebar and click **Add**,  
   or click **Scan** to auto-discover all Govee LAN devices on the network.

## How It Works

- The backend (`server.js`) opens a UDP socket to send/receive Govee LAN protocol messages.
  - Discovery broadcast → port **4001**
  - Device responses → port **4002**
  - Control commands → port **4003**
- The frontend communicates with the backend over **WebSocket** for low-latency real-time color streaming (music reactive, DreamView) and REST for device management.

## Port

Default port is **3000**. Override with the `PORT` environment variable:

```bash
PORT=8080 npm start
```
