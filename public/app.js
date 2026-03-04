/**
 * app.js – smarrtgovee frontend
 *
 * Modules:
 *  DeviceManager  – add/scan/remove Govee devices
 *  ColorPicker    – HSB wheel + RGB sliders
 *  SegmentMap     – per-segment painter
 *  VibeEngine     – ambient light animations (no audio)
 *  MusicEngine    – Web Audio API reactive modes
 *  DreamEngine    – screen-capture colour mapping (DreamView)
 *  WS             – WebSocket connection to server
 */

'use strict';

/* ── Utility ──────────────────────────────────────────────────── */
function $(sel, root = document) { return root.querySelector(sel); }
function $$(sel, root = document) { return [...root.querySelectorAll(sel)]; }

let toastTimer;
function toast(msg, ms = 2500) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function hsvToRgb(h, s, v) {
  h = h % 360;
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60)  { r=c; g=x; }
  else if (h < 120) { r=x; g=c; }
  else if (h < 180) { g=c; b=x; }
  else if (h < 240) { g=x; b=c; }
  else if (h < 300) { r=x; b=c; }
  else              { r=c; b=x; }
  return { r: Math.round((r+m)*255), g: Math.round((g+m)*255), b: Math.round((b+m)*255) };
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2,'0')).join('');
}
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? { r: parseInt(m[1],16), g: parseInt(m[2],16), b: parseInt(m[3],16) } : null;
}

/* ── WebSocket ────────────────────────────────────────────────── */
const WS = (() => {
  let ws, pingTimer, reconnectTimer;
  const badge = $('#ws-status');

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.onopen    = () => { badge.className = 'ws-badge connected'; clearTimeout(reconnectTimer); };
    ws.onclose   = () => { badge.className = 'ws-badge disconnected'; scheduleReconnect(); };
    ws.onerror   = () => { badge.className = 'ws-badge disconnected'; };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === 'device') DeviceManager.onServerDevice(msg.device);
      } catch(_) {}
    };
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 3000);
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  connect();
  return { send };
})();

/* ── Device Manager ───────────────────────────────────────────── */
const DeviceManager = (() => {
  let devices = [];
  let activeIp = null;

  const list  = $('#device-list');
  const inpIp = $('#inp-ip');

  function render() {
    list.innerHTML = '';
    if (!devices.length) {
      list.innerHTML = '<li class="empty-hint">No devices yet. Add an IP or Scan.</li>';
      return;
    }
    devices.forEach(d => {
      const li = document.createElement('li');
      li.className = 'device-item' + (d.ip === activeIp ? ' active' : '');
      li.dataset.ip = d.ip;
      li.innerHTML = `
        <div class="device-ip">${d.ip}</div>
        <div class="device-sku">${d.sku || d.device || 'Govee Light'}</div>
        <button class="device-del" title="Remove">✕</button>
      `;
      li.addEventListener('click', (e) => {
        if (e.target.classList.contains('device-del')) {
          remove(d.ip); return;
        }
        setActive(d.ip);
      });
      list.appendChild(li);
    });
    SegmentMap.syncSegmentCount();
    updateSegPanel();
  }

  function updateSegPanel() {
    const panel = $('#seg-panel');
    if (activeIp) {
      panel.style.display = '';
      SegmentMap.syncSegmentCount();
    } else {
      panel.style.display = 'none';
    }
  }

  function setActive(ip) {
    activeIp = ip;
    render();
  }

  function getActive() { return activeIp; }
  function getAll()    { return devices.map(d => d.ip); }

  function getActiveDevice() {
    return devices.find(d => d.ip === activeIp);
  }

  async function add() {
    const ip = inpIp.value.trim();
    if (!ip) { toast('Enter an IP address'); return; }
    try {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip }),
      });
      const d = await res.json();
      upsert(d);
      setActive(d.ip);
      inpIp.value = '';
      toast(`Added ${d.ip}`);
    } catch (e) {
      toast('Failed to add device');
    }
  }

  async function scan() {
    toast('Scanning…', 4000);
    try {
      const res = await fetch('/api/scan', { method: 'POST' });
      const found = await res.json();
      if (!found.length) { toast('No devices found'); return; }
      found.forEach(upsert);
      toast(`Found ${found.length} device(s)`);
    } catch (e) {
      toast('Scan failed');
    }
  }

  async function remove(ip) {
    await fetch(`/api/devices/${encodeURIComponent(ip)}`, { method: 'DELETE' });
    devices = devices.filter(d => d.ip !== ip);
    if (activeIp === ip) activeIp = devices[0]?.ip ?? null;
    render();
    toast(`Removed ${ip}`);
  }

  function upsert(d) {
    const idx = devices.findIndex(x => x.ip === d.ip);
    if (idx >= 0) devices[idx] = { ...devices[idx], ...d };
    else devices.push(d);
    render();
  }

  function onServerDevice(d) { upsert(d); }

  /* wire buttons */
  $('#btn-add').addEventListener('click', add);
  $('#btn-scan').addEventListener('click', scan);
  inpIp.addEventListener('keydown', e => e.key === 'Enter' && add());

  return { getActive, getAll, getActiveDevice, onServerDevice, upsert, render };
})();

/* ── Color Picker ─────────────────────────────────────────────── */
const ColorPicker = (() => {
  const wheelCanvas = $('#color-wheel');
  const brightCanvas = $('#brightness-bar');
  const wctx = wheelCanvas.getContext('2d');
  const bctx = brightCanvas.getContext('2d');
  const preview = $('#color-preview');
  const hexInp  = $('#inp-hex');
  const slR = $('#sl-r'), slG = $('#sl-g'), slB = $('#sl-b');

  // `base` holds the full-brightness color picked from the wheel.
  // `current` is base * brightness and is what gets sent to the lights.
  let base    = { r: 255, g: 0, b: 128 };
  let current = { r: 255, g: 0, b: 128 };
  let brightness = 1.0; // 0–1
  let drawCursor = null;

  function drawWheel() {
    const W = wheelCanvas.width, H = wheelCanvas.height;
    const cx = W/2, cy = H/2, radius = Math.min(cx,cy)-4;
    wctx.clearRect(0,0,W,H);

    for (let deg = 0; deg < 360; deg++) {
      const startAngle = (deg - 0.5) * Math.PI / 180;
      const endAngle   = (deg + 0.5) * Math.PI / 180;
      const grad = wctx.createRadialGradient(cx,cy,0,cx,cy,radius);
      const col = `hsl(${deg},100%,50%)`;
      grad.addColorStop(0, 'white');
      grad.addColorStop(1, col);
      wctx.beginPath();
      wctx.moveTo(cx,cy);
      wctx.arc(cx,cy,radius,startAngle,endAngle);
      wctx.closePath();
      wctx.fillStyle = grad;
      wctx.fill();
    }
    // dark overlay for brightness
    if (brightness < 1) {
      wctx.fillStyle = `rgba(0,0,0,${1-brightness})`;
      wctx.beginPath();
      wctx.arc(cx,cy,radius,0,Math.PI*2);
      wctx.fill();
    }
    // cursor
    if (drawCursor) {
      wctx.beginPath();
      wctx.arc(drawCursor.x, drawCursor.y, 8, 0, Math.PI*2);
      wctx.strokeStyle = '#fff';
      wctx.lineWidth = 2;
      wctx.stroke();
    }
  }

  function drawBrightnessBar() {
    const W = brightCanvas.width, H = brightCanvas.height;
    const grad = bctx.createLinearGradient(0,0,W,0);
    grad.addColorStop(0, '#000');
    // Always show the full-brightness base color at the right end
    grad.addColorStop(1, rgbToHex(base.r, base.g, base.b));
    bctx.fillStyle = grad;
    bctx.fillRect(0,0,W,H);
    // marker
    const x = brightness * W;
    bctx.strokeStyle = '#fff';
    bctx.lineWidth = 2;
    bctx.beginPath();
    bctx.moveTo(x,0); bctx.lineTo(x,H);
    bctx.stroke();
  }

  function syncUI() {
    slR.value = current.r;
    slG.value = current.g;
    slB.value = current.b;
    const hex = rgbToHex(current.r, current.g, current.b);
    hexInp.value = hex;
    preview.style.background = hex;
    drawBrightnessBar();
  }

  function pickFromWheel(e) {
    const rect = wheelCanvas.getBoundingClientRect();
    const scaleX = wheelCanvas.width / rect.width;
    const scaleY = wheelCanvas.height / rect.height;
    const cx = wheelCanvas.width/2, cy = wheelCanvas.height/2;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top)  * scaleY;
    const dx = x - cx, dy = y - cy;
    const radius = Math.min(cx,cy)-4;
    if (Math.hypot(dx,dy) > radius) return;
    drawCursor = { x, y };

    const px = wctx.getImageData(x, y, 1, 1).data;
    // Store as the full-brightness base color; brightness is applied separately
    base    = { r: px[0], g: px[1], b: px[2] };
    current = { r: Math.round(base.r * brightness), g: Math.round(base.g * brightness), b: Math.round(base.b * brightness) };
    syncUI();
    drawWheel();
  }

  function pickBrightness(e) {
    const rect = brightCanvas.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left, 0, rect.width);
    brightness = x / rect.width;
    // Derive current from base * brightness (preserves original hue/saturation)
    current = { r: Math.round(base.r * brightness), g: Math.round(base.g * brightness), b: Math.round(base.b * brightness) };
    syncUI();
    drawWheel();
  }

  let dragging = false, draggingBright = false;
  wheelCanvas.addEventListener('mousedown', e => { dragging = true; pickFromWheel(e); });
  brightCanvas.addEventListener('mousedown', e => { draggingBright = true; pickBrightness(e); });
  window.addEventListener('mousemove', e => {
    if (dragging) pickFromWheel(e);
    if (draggingBright) pickBrightness(e);
  });
  window.addEventListener('mouseup', () => { dragging = false; draggingBright = false; });

  // Touch support
  wheelCanvas.addEventListener('touchstart', e => { dragging = true; pickFromWheel(e.touches[0]); }, { passive: true });
  brightCanvas.addEventListener('touchstart', e => { draggingBright = true; pickBrightness(e.touches[0]); }, { passive: true });
  window.addEventListener('touchmove', e => {
    if (dragging) pickFromWheel(e.touches[0]);
    if (draggingBright) pickBrightness(e.touches[0]);
  }, { passive: true });
  window.addEventListener('touchend', () => { dragging = false; draggingBright = false; });

  [slR, slG, slB].forEach(sl => sl.addEventListener('input', () => {
    // When sliders change, the user is setting the full-brightness base color
    base = { r: +slR.value, g: +slG.value, b: +slB.value };
    current = { r: Math.round(base.r * brightness), g: Math.round(base.g * brightness), b: Math.round(base.b * brightness) };
    hexInp.value = rgbToHex(base.r, base.g, base.b);
    preview.style.background = hexInp.value;
    drawBrightnessBar();
  }));

  hexInp.addEventListener('change', () => {
    const rgb = hexToRgb(hexInp.value);
    if (rgb) { base = rgb; current = { r: Math.round(base.r * brightness), g: Math.round(base.g * brightness), b: Math.round(base.b * brightness) }; syncUI(); }
  });

  $('#btn-send-color').addEventListener('click', () => {
    const ip = DeviceManager.getActive();
    WS.send({ type: 'color', ip: ip || undefined, ...current });
    toast(`Sent ${rgbToHex(current.r, current.g, current.b)}`);
  });

  // Presets
  const PRESETS = [
    '#ff0000','#ff4400','#ff8800','#ffcc00',
    '#ffff00','#88ff00','#00ff00','#00ff88',
    '#00ffff','#0088ff','#0000ff','#8800ff',
    '#ff00ff','#ff0088','#ffffff','#aaaaaa',
    '#ff6699','#99ff66','#6699ff','#ff9966',
  ];
  const presetRow = $('#presets');
  PRESETS.forEach(hex => {
    const div = document.createElement('div');
    div.className = 'preset';
    div.style.background = hex;
    div.title = hex;
    div.addEventListener('click', () => {
      const rgb = hexToRgb(hex);
      base = rgb;
      current = { r: Math.round(base.r * brightness), g: Math.round(base.g * brightness), b: Math.round(base.b * brightness) };
      syncUI();
    });
    presetRow.appendChild(div);
  });

  drawWheel();
  syncUI();

  return {
    get() { return { ...current }; },
    set(r, g, b) { base = { r, g, b }; current = { r: Math.round(r * brightness), g: Math.round(g * brightness), b: Math.round(b * brightness) }; syncUI(); drawWheel(); },
  };
})();

/* ── Segment Map ──────────────────────────────────────────────── */
const SegmentMap = (() => {
  const mapEl     = $('#seg-map');
  const inpCount  = $('#inp-seg-count');
  let segments = [];

  function build(count) {
    segments = Array.from({ length: count }, (_, i) => ({ r: 30, g: 30, b: 30, i }));
    mapEl.innerHTML = '';
    segments.forEach((seg, i) => {
      const cell = document.createElement('div');
      cell.className = 'seg-cell';
      cell.dataset.i = i;
      cell.textContent = i + 1;
      cell.style.background = rgbToHex(seg.r, seg.g, seg.b);
      cell.addEventListener('click', (e) => {
        const color = ColorPicker.get();
        segments[i] = { ...color, i };
        cell.style.background = rgbToHex(color.r, color.g, color.b);
        // Mark center
        if (e.shiftKey) {
          $$('.seg-cell.center-mark').forEach(c => c.classList.remove('center-mark'));
          cell.classList.add('center-mark');
        }
      });
      mapEl.appendChild(cell);
    });
  }

  function syncSegmentCount() {
    const dev = DeviceManager.getActiveDevice();
    const n = dev?.segmentsCount ?? 15;
    inpCount.value = n;
    if (segments.length !== n) build(n);
  }

  function getColors() { return segments.map(s => ({ r: s.r, g: s.g, b: s.b })); }

  function setColors(colors) {
    const cells = $$('.seg-cell', mapEl);
    colors.forEach((c, i) => {
      if (!segments[i]) return;
      segments[i] = { ...c, i };
      if (cells[i]) cells[i].style.background = rgbToHex(c.r, c.g, c.b);
    });
  }

  inpCount.addEventListener('change', () => build(Math.max(1, Math.min(50, +inpCount.value))));

  $('#btn-seg-apply').addEventListener('click', () => {
    const ip = DeviceManager.getActive();
    WS.send({ type: 'segments', ip: ip || undefined, colors: getColors() });
    toast('Segment colors sent');
  });

  $('#btn-seg-fill').addEventListener('click', () => {
    const c = ColorPicker.get();
    segments.forEach((s, i) => {
      segments[i] = { ...c, i };
      const cell = mapEl.children[i];
      if (cell) cell.style.background = rgbToHex(c.r, c.g, c.b);
    });
  });

  $('#btn-seg-clear').addEventListener('click', () => {
    segments.forEach((s, i) => {
      segments[i] = { r: 0, g: 0, b: 0, i };
      const cell = mapEl.children[i];
      if (cell) cell.style.background = '#000';
    });
  });

  build(15);
  return { build, syncSegmentCount, getColors, setColors };
})();

/* ── Global brightness & power ────────────────────────────────── */
$('#global-brightness').addEventListener('input', (e) => {
  const val = +e.target.value;
  WS.send({ type: 'brightness', value: val });
});

let allOn = true;
$('#btn-power-all').addEventListener('click', () => {
  allOn = !allOn;
  WS.send({ type: 'power', on: allOn });
  toast(allOn ? 'Lights on' : 'Lights off');
});

/* ── Tab switching ────────────────────────────────────────────── */
$$('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    $$('.tab').forEach(t => t.classList.remove('active'));
    $$('.tab-content').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    $(`#tab-${tab.dataset.tab}`).classList.add('active');
  });
});

/* ══════════════════════════════════════════════════════════════════
   VIBE ENGINE – ambient animations (no audio)
══════════════════════════════════════════════════════════════════ */
const VibeEngine = (() => {
  let rafId = null;
  let activeVibe = null;
  let t = 0;

  const PALETTES = {
    rainbow: (t, i, n) => hsvToRgb((t * 60 + i * 360 / n) % 360, 1, 1),
    ocean:   (t, i, n) => {
      const h = 180 + 40 * Math.sin(t * 0.5 + i * 0.4);
      return hsvToRgb(h, 0.8, 0.7 + 0.3 * Math.sin(t + i));
    },
    fire:    (t, i, n) => {
      const h = 10 + 30 * Math.abs(Math.sin(t * 1.5 + i * 0.3));
      return hsvToRgb(h, 1, 0.6 + 0.4 * Math.abs(Math.sin(t*2+i)));
    },
    forest:  (t, i, n) => {
      const h = 100 + 40 * Math.sin(t * 0.4 + i * 0.5);
      return hsvToRgb(h, 0.9, 0.5 + 0.5 * Math.abs(Math.sin(t+i*0.2)));
    },
    cotton:  (t, i, n) => {
      const h = 280 + 80 * Math.sin(t * 0.7 + i * 0.6);
      return hsvToRgb(h, 0.6 + 0.4 * Math.abs(Math.sin(t)), 1);
    },
    void:    (t, i, n) => {
      const h = 260 + 20 * Math.sin(t * 0.3 + i);
      return hsvToRgb(h, 1, 0.3 + 0.7 * Math.abs(Math.sin(t*0.5+i*0.15)));
    },
  };

  const VIBES = [
    { id: 'rainbow_flow',   name: 'Rainbow Flow',   icon: '🌈', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => PALETTES.rainbow(t * spd/60, i, n)) },
    { id: 'breathing',      name: 'Breathing',      icon: '🌬', fn: (t, n, p, spd) => {
      const v = 0.5 + 0.5 * Math.sin(t * spd * 0.03);
      const c = ColorPicker.get();
      return Array.from({length:n}, () => ({ r:Math.round(c.r*v), g:Math.round(c.g*v), b:Math.round(c.b*v) }));
    }},
    { id: 'chase',          name: 'Chase',          icon: '💫', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => {
        const hot = Math.floor(t * spd * 0.15) % n;
        const dist = Math.min(Math.abs(i-hot), n-Math.abs(i-hot));
        const v = Math.max(0, 1-dist/4);
        return hsvToRgb(((t*2)+i*20)%360, 1, v);
      })
    },
    { id: 'wave',           name: 'Wave',           icon: '🌊', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => {
        const pal = p || 'ocean';
        return PALETTES[pal](t * spd / 60, i, n);
      })
    },
    { id: 'strobe',         name: 'Strobe',         icon: '⚡', fn: (t, n, p, spd) => {
      const on = Math.floor(t * spd * 0.2) % 2 === 0;
      const c = on ? ColorPicker.get() : { r:0, g:0, b:0 };
      return Array.from({length:n}, () => c);
    }},
    { id: 'twinkle',        name: 'Twinkle',        icon: '✨', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => {
        const v = 0.5 + 0.5 * Math.sin(t * spd/50 * (1 + i * 0.3) + i * 1.5);
        return hsvToRgb((i*25 + t*20)%360, 0.8, Math.max(0, v));
      })
    },
    { id: 'comet',          name: 'Comet',          icon: '☄️', fn: (t, n, p, spd) => {
      const pos = (t * spd * 0.08) % n;
      return Array.from({length:n}, (_,i) => {
        const dist = (i - pos + n) % n;
        const tail = 6;
        const v = dist < tail ? 1 - dist/tail : 0;
        return hsvToRgb(200, 0.8, v);
      });
    }},
    { id: 'sunrise',        name: 'Sunrise',        icon: '🌅', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => {
        const h = 0 + 60 * (t * spd/300 % 1);
        return hsvToRgb(h, 1, 0.8);
      })
    },
    { id: 'lava',           name: 'Lava Lamp',      icon: '🫧', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => {
        const v = 0.5 + 0.5 * Math.sin(t*spd/80 + i*0.7);
        return PALETTES.fire(t*spd/60, i, n);
      })
    },
    { id: 'police',         name: 'Police',         icon: '🚨', fn: (t, n, p, spd) => {
      const phase = Math.floor(t * spd * 0.12) % 4;
      return Array.from({length:n}, (_,i) => {
        if (phase < 2) return i < n/2 ? {r:255,g:0,b:0} : {r:0,g:0,b:0};
        else           return i >= n/2 ? {r:0,g:0,b:255} : {r:0,g:0,b:0};
      });
    }},
    { id: 'void',           name: 'Void',           icon: '🔮', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => PALETTES.void(t*spd/60, i, n)) },
    { id: 'palette_wave',   name: 'Palette Wave',   icon: '🎨', fn: (t, n, p, spd) =>
      Array.from({length:n}, (_,i) => {
        const pal = PALETTES[$('#vibe-palette').value] || PALETTES.rainbow;
        return pal(t*spd/60, i, n);
      })
    },
  ];

  // Build cards
  const grid = $('#vibe-grid');
  VIBES.forEach(v => {
    const card = document.createElement('div');
    card.className = 'vibe-card';
    card.dataset.id = v.id;
    card.innerHTML = `<div class="vibe-icon">${v.icon}</div><div class="vibe-name">${v.name}</div>`;
    card.addEventListener('click', () => startVibe(v.id));
    grid.appendChild(card);
  });

  function startVibe(id) {
    stopVibe();
    activeVibe = VIBES.find(v => v.id === id);
    if (!activeVibe) return;
    $$('.vibe-card').forEach(c => c.classList.toggle('active', c.dataset.id === id));
    t = 0;
    let last = 0;
    function loop(now) {
      rafId = requestAnimationFrame(loop);
      const spd = +$('#vibe-speed').value;
      const dt = Math.min(now - last, 100);
      last = now;
      t += dt;
      const n = SegmentMap.getColors().length || 15;
      const palette = $('#vibe-palette').value;
      const colors = activeVibe.fn(t, n, palette, spd);
      // Apply saturation
      const sat = +$('#vibe-sat').value / 100;
      const final = colors.map(c => {
        const avg = (c.r + c.g + c.b) / 3;
        return {
          r: Math.round(avg + (c.r - avg) * sat),
          g: Math.round(avg + (c.g - avg) * sat),
          b: Math.round(avg + (c.b - avg) * sat),
        };
      });
      SegmentMap.setColors(final);
      WS.send({ type: 'segments', colors: final });
    }
    last = performance.now();
    rafId = requestAnimationFrame(loop);
    toast(`Vibe: ${activeVibe.name}`);
  }

  function stopVibe() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    activeVibe = null;
    $$('.vibe-card').forEach(c => c.classList.remove('active'));
  }

  $('#btn-vibe-stop').addEventListener('click', stopVibe);

  return { startVibe, stopVibe };
})();

/* ══════════════════════════════════════════════════════════════════
   MUSIC ENGINE – Web Audio API reactive modes
══════════════════════════════════════════════════════════════════ */
const MusicEngine = (() => {
  let audioCtx, analyser, source, rafId;
  const canvas = $('#music-viz');
  const ctx = canvas.getContext('2d');
  const statusEl = $('#music-status');
  let running = false;

  async function start() {
    if (running) { stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      // Smoothing factor: 0 = instant response, 1 = maximum smoothing; 0.78 gives a natural feel
      const AUDIO_SMOOTHING_FACTOR = 0.78;
      analyser.smoothingTimeConstant = AUDIO_SMOOTHING_FACTOR;
      source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);
      running = true;
      $('#btn-mic').textContent = '🎙 Stop';
      statusEl.textContent = 'Listening…';
      loop();
    } catch (e) {
      toast('Microphone access denied');
    }
  }

  function stop() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (source) source.disconnect();
    if (audioCtx) audioCtx.close();
    running = false;
    $('#btn-mic').textContent = '🎙 Start Microphone';
    statusEl.textContent = 'Stopped';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function loop() {
    rafId = requestAnimationFrame(loop);
    const W = canvas.width, H = canvas.height;
    const bufLen = analyser.frequencyBinCount;
    const data = new Uint8Array(bufLen);
    analyser.getByteFrequencyData(data);

    const sens = +$('#music-sens').value / 8;
    const mode = $('#music-mode').value;
    const colorMode = $('#music-color-mode').value;
    const n = SegmentMap.getColors().length || 15;

    // Draw viz
    ctx.fillStyle = '#0d0d14';
    ctx.fillRect(0, 0, W, H);

    const barW = W / bufLen * 2;
    for (let i = 0; i < bufLen; i++) {
      const v = data[i] / 255;
      const h = v * H * 1.2;
      const hue = (i / bufLen) * 280;
      ctx.fillStyle = `hsl(${hue},100%,${40 + v * 50}%)`;
      ctx.fillRect(i * barW, H - h, barW - 1, h);
    }

    // Build segment colors
    let colors;
    const avgAll = data.reduce((a, b) => a + b, 0) / bufLen / 255;
    const bass = data.slice(0, 6).reduce((a, b) => a + b, 0) / 6 / 255;

    if (mode === 'pulse') {
      const v = clamp(avgAll * sens, 0, 1);
      let c;
      if (colorMode === 'fixed') c = ColorPicker.get();
      else if (colorMode === 'rainbow') c = hsvToRgb(performance.now() / 30 % 360, 1, v);
      else c = hsvToRgb(v * 180, 1, v);
      colors = Array.from({ length: n }, () => ({
        r: Math.round(c.r * v), g: Math.round(c.g * v), b: Math.round(c.b * v),
      }));
    } else if (mode === 'spectrum') {
      colors = Array.from({ length: n }, (_, i) => {
        const idx = Math.floor(i * bufLen / n);
        const v = clamp(data[idx] / 255 * sens, 0, 1);
        if (colorMode === 'fixed') {
          const c = ColorPicker.get();
          return { r: Math.round(c.r * v), g: Math.round(c.g * v), b: Math.round(c.b * v) };
        }
        const hue = colorMode === 'rainbow' ? (i / n) * 360 : v * 240;
        return hsvToRgb(hue, 1, v);
      });
    } else if (mode === 'bass') {
      const v = clamp(bass * sens * 2, 0, 1);
      const c = colorMode === 'fixed' ? ColorPicker.get() : hsvToRgb(v * 60, 1, 1);
      colors = Array.from({ length: n }, () => ({
        r: Math.round(c.r * v), g: Math.round(c.g * v), b: Math.round(c.b * v),
      }));
    } else { // wave
      const shift = (performance.now() / 500) % 1;
      colors = Array.from({ length: n }, (_, i) => {
        const idx = Math.floor(((i / n + shift) % 1) * bufLen);
        const v = clamp(data[idx] / 255 * sens, 0, 1);
        const hue = colorMode === 'rainbow' ? (i / n * 360 + performance.now() / 30) % 360 : v * 240;
        return hsvToRgb(hue, 1, v);
      });
    }

    SegmentMap.setColors(colors);
    WS.send({ type: 'segments', colors });
  }

  $('#btn-mic').addEventListener('click', start);
  $('#btn-music-stop').addEventListener('click', stop);
  return { start, stop };
})();

/* ══════════════════════════════════════════════════════════════════
   DREAM ENGINE – Screen capture → Govee DreamView
══════════════════════════════════════════════════════════════════ */
const DreamEngine = (() => {
  const video    = $('#screen-video');
  const canvas   = $('#screen-canvas');
  const overlay  = $('#dream-sample');
  const ctx      = canvas.getContext('2d');
  const octx     = overlay.getContext('2d');
  const statusEl = $('#dream-status');

  let stream, rafId, running = false;
  /** Smoothed segment colors for temporal smoothing */
  let smoothed = [];

  async function start() {
    if (running) { stop(); return; }
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 }, audio: false,
      });
      video.srcObject = stream;
      await video.play();
      running = true;
      $('#btn-screen').textContent = '🖥 Stop Capture';
      statusEl.textContent = 'Capturing…';
      loop();
    } catch (e) {
      toast('Screen capture cancelled or denied');
    }
  }

  function stop() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (stream) stream.getTracks().forEach(t => t.stop());
    running = false;
    smoothed = [];
    $('#btn-screen').textContent = '🖥 Capture Screen';
    statusEl.textContent = 'Stopped';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    octx.clearRect(0, 0, overlay.width, overlay.height);
  }

  function loop() {
    rafId = requestAnimationFrame(loop);
    const fpsLimit  = +$('#dream-fps').value;
    const zones     = clamp(Math.round(+$('#dream-zones').value), 1, 50);
    const smooth    = +$('#dream-smooth').value / 100;
    const layout    = $('#dream-layout').value;

    // Throttle by fps
    if (!loop._last) loop._last = 0;
    const now = performance.now();
    if (now - loop._last < 1000 / fpsLimit) return;
    loop._last = now;

    const W = canvas.width, H = canvas.height;
    // Draw captured frame
    try {
      ctx.drawImage(video, 0, 0, W, H);
    } catch(_) { return; }

    // Sample zones
    const raw = sampleZones(ctx, W, H, zones, layout);

    // Temporal smoothing
    if (smoothed.length !== raw.length) smoothed = raw.map(c => ({...c}));
    const colors = raw.map((c, i) => {
      const s = smoothed[i] || c;
      const ns = {
        r: Math.round(s.r + (c.r - s.r) * (1 - smooth)),
        g: Math.round(s.g + (c.g - s.g) * (1 - smooth)),
        b: Math.round(s.b + (c.b - s.b) * (1 - smooth)),
      };
      smoothed[i] = ns;
      return ns;
    });

    // Draw overlay showing sample zones
    octx.clearRect(0, 0, overlay.width, overlay.height);
    drawOverlay(octx, overlay.width, overlay.height, zones, colors, layout);

    // Send to lights
    SegmentMap.setColors(colors);
    WS.send({ type: 'segments', colors });
  }

  function sampleZones(ctx, W, H, zones, layout) {
    if (layout === 'edge') {
      return sampleEdge(ctx, W, H, zones);
    } else if (layout === 'center') {
      return sampleCenter(ctx, W, H, zones);
    } else {
      return sampleGrid(ctx, W, H, zones);
    }
  }

  /** Sample colors around the perimeter of the screen (DreamView style) */
  function sampleEdge(ctx, W, H, n) {
    const colors = [];
    // Sample strip is 12% of the shorter screen dimension — wide enough to capture ambient color
    const EDGE_SAMPLE_MARGIN_PERCENT = 0.12;
    const margin = Math.max(1, Math.floor(Math.min(W, H) * EDGE_SAMPLE_MARGIN_PERCENT));
    // Distribute n points evenly around perimeter: bottom, left, top, right
    for (let i = 0; i < n; i++) {
      const t = i / n;
      let x, y, bx, by, bw, bh;
      const perim = 2 * (W + H);
      let dist = t * perim;
      if (dist < W) {
        // top
        x = dist; y = 0; bw = Math.floor(W/n)+1; bh = margin;
      } else if (dist < W + H) {
        // right
        dist -= W; x = W - margin; y = dist; bw = margin; bh = Math.floor(H/n)+1;
      } else if (dist < 2*W + H) {
        // bottom
        dist -= W + H; x = W - dist; y = H - margin; bw = Math.floor(W/n)+1; bh = margin;
      } else {
        // left
        dist -= 2*W + H; x = 0; y = H - dist; bw = margin; bh = Math.floor(H/n)+1;
      }
      bx = clamp(Math.floor(x), 0, W-1);
      by = clamp(Math.floor(y), 0, H-1);
      bw = clamp(bw, 1, W - bx);
      bh = clamp(bh, 1, H - by);
      colors.push(avgRegion(ctx, bx, by, bw, bh));
    }
    return colors;
  }

  function sampleCenter(ctx, W, H, n) {
    const stripH = Math.floor(H * 0.1);
    const y = Math.floor((H - stripH) / 2);
    return Array.from({ length: n }, (_, i) => {
      const segW = Math.floor(W / n);
      const x = i * segW;
      return avgRegion(ctx, x, y, Math.max(1, segW), stripH);
    });
  }

  function sampleGrid(ctx, W, H, n) {
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
    return Array.from({ length: n }, (_, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      return avgRegion(ctx, col*cw, row*ch, cw, ch);
    });
  }

  function avgRegion(ctx, x, y, w, h) {
    const pixels = ctx.getImageData(x, y, w, h).data;
    let r = 0, g = 0, b = 0;
    const count = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i]; g += pixels[i+1]; b += pixels[i+2];
    }
    return { r: Math.round(r/count), g: Math.round(g/count), b: Math.round(b/count) };
  }

  function drawOverlay(octx, W, H, n, colors, layout) {
    octx.globalAlpha = 0.5;
    if (layout === 'edge') {
      const margin = Math.max(1, Math.floor(Math.min(W, H) * 0.12));
      const perim = 2 * (W + H);
      colors.forEach((c, i) => {
        const t = i / n;
        let dist = t * perim;
        let x, y, bw, bh;
        if (dist < W) {
          x = dist; y = 0; bw = Math.floor(W/n)+1; bh = margin;
        } else if (dist < W + H) {
          dist -= W; x = W - margin; y = dist; bw = margin; bh = Math.floor(H/n)+1;
        } else if (dist < 2*W + H) {
          dist -= W + H; x = W - dist; y = H - margin; bw = Math.floor(W/n)+1; bh = margin;
        } else {
          dist -= 2*W + H; x = 0; y = H - dist; bw = margin; bh = Math.floor(H/n)+1;
        }
        octx.fillStyle = rgbToHex(c.r, c.g, c.b);
        octx.fillRect(
          clamp(Math.floor(x), 0, W-1), clamp(Math.floor(y), 0, H-1),
          clamp(bw, 1, W), clamp(bh, 1, H)
        );
      });
    } else if (layout === 'center') {
      const stripH = Math.floor(H * 0.1);
      const y = Math.floor((H - stripH) / 2);
      const segW = Math.floor(W / n);
      colors.forEach((c, i) => {
        octx.fillStyle = rgbToHex(c.r, c.g, c.b);
        octx.fillRect(i * segW, y, Math.max(1, segW), stripH);
      });
    } else {
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
      colors.forEach((c, i) => {
        const col = i % cols, row = Math.floor(i / cols);
        octx.fillStyle = rgbToHex(c.r, c.g, c.b);
        octx.fillRect(col * cw, row * ch, cw, ch);
      });
    }
    octx.globalAlpha = 1;
  }

  $('#btn-screen').addEventListener('click', start);
  $('#btn-dream-stop').addEventListener('click', stop);

  return { start, stop };
})();
