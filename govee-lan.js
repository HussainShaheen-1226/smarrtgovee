/**
 * govee-lan.js
 * Handles all UDP communication with Govee devices on the local network.
 *
 * Govee LAN protocol:
 *   Discovery broadcast → port 4001  (device sends back on 4002)
 *   Control commands   → port 4003  (device's IP)
 *   Status requests    → port 4003  (device responds on 4002)
 */

'use strict';

const dgram = require('dgram');
const { EventEmitter } = require('events');

const GOVEE_DISCOVERY_PORT = 4001;
const GOVEE_RESPONSE_PORT  = 4002;
const GOVEE_CONTROL_PORT   = 4003;
const BROADCAST_ADDR       = '239.255.255.250';
const SCAN_TIMEOUT_MS      = 3000;

class GoveeLAN extends EventEmitter {
  constructor() {
    super();
    /** @type {Map<string, object>} ip → device info */
    this.devices = new Map();
    this._socket = null;
    this._initSocket();
  }

  _initSocket() {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    socket.on('error', (err) => {
      this.emit('error', err);
    });

    socket.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString());
        this._handleMessage(data, rinfo.address);
      } catch (_) {
        // ignore non-JSON
      }
    });

    socket.bind(GOVEE_RESPONSE_PORT, () => {
      try { socket.setBroadcast(true); } catch (_) {}
      try { socket.addMembership(BROADCAST_ADDR); } catch (_) {}
      this._socket = socket;
      this.emit('ready');
    });
  }

  _handleMessage(data, address) {
    if (data.msg && data.msg.cmd === 'scan' && data.msg.data) {
      const d = data.msg.data;
      const device = {
        ip: address,
        device: d.device || '',
        sku: d.sku || '',
        bleVersionHard: d.bleVersionHard || '',
        bleVersionSoft: d.bleVersionSoft || '',
        wifiVersionHard: d.wifiVersionHard || '',
        wifiVersionSoft: d.wifiVersionSoft || '',
        // iotTopic is only present in the LAN scan reply for segmentable strip lights;
        // its presence indicates we can attempt a SKU-based segment-count guess.
        segmentsCount: d.iotTopic ? this._guessSegments(d.sku) : 15,
        lastSeen: Date.now(),
      };
      this.devices.set(address, device);
      this.emit('device', device);
    }

    if (data.msg && data.msg.cmd === 'devStatus' && data.msg.data) {
      const status = data.msg.data;
      const existing = this.devices.get(address) || { ip: address };
      existing.status = status;
      this.devices.set(address, existing);
      this.emit('status', { ip: address, ...status });
    }
  }

  _guessSegments(sku) {
    // Common Govee strip SKU → segment counts
    const known = {
      'H6199': 10, 'H61A0': 10, 'H6159': 15, 'H6051': 50,
      'H6054': 50, 'H6061': 10, 'H6062': 10, 'H6072': 15,
    };
    for (const [prefix, count] of Object.entries(known)) {
      if (sku.startsWith(prefix)) return count;
    }
    return 15;
  }

  /** Broadcast a scan to discover all Govee devices on the LAN. */
  scan() {
    return new Promise((resolve) => {
      const found = [];
      const onDevice = (d) => found.push(d);
      this.on('device', onDevice);

      const payload = JSON.stringify({
        msg: { cmd: 'scan', data: { account_topic: 'reserve' } },
      });
      const buf = Buffer.from(payload);

      const send = (addr) => {
        this._socket.send(buf, 0, buf.length, GOVEE_DISCOVERY_PORT, addr, () => {});
      };

      send('255.255.255.255');
      send(BROADCAST_ADDR);

      setTimeout(() => {
        this.removeListener('device', onDevice);
        resolve(found);
      }, SCAN_TIMEOUT_MS);
    });
  }

  /**
   * Add a device manually by IP address (for static IPs).
   * Queries its status immediately to populate device info.
   */
  async addDevice(ip) {
    await this._queryStatus(ip);
    return this.devices.get(ip) || { ip, device: '', sku: 'Unknown', segmentsCount: 15 };
  }

  _queryStatus(ip) {
    return new Promise((resolve) => {
      const payload = JSON.stringify({ msg: { cmd: 'devStatus', data: {} } });
      const buf = Buffer.from(payload);
      this._socket.send(buf, 0, buf.length, GOVEE_CONTROL_PORT, ip, () => resolve());
    });
  }

  /**
   * Send a raw command object to a device.
   * @param {string} ip
   * @param {object} cmd  e.g. { cmd: 'colorwc', data: { color: {r,g,b}, colorTemInKelvin: 0 } }
   */
  sendCommand(ip, cmd) {
    const payload = JSON.stringify({ msg: cmd });
    const buf = Buffer.from(payload);
    return new Promise((resolve, reject) => {
      this._socket.send(buf, 0, buf.length, GOVEE_CONTROL_PORT, ip, (err) => {
        if (err) reject(err); else resolve();
      });
    });
  }

  /** Turn a device on or off. */
  setPower(ip, on) {
    return this.sendCommand(ip, { cmd: 'turn', data: { value: on ? 1 : 0 } });
  }

  /** Set brightness 0-100. */
  setBrightness(ip, value) {
    return this.sendCommand(ip, { cmd: 'brightness', data: { value: Math.round(value) } });
  }

  /** Set a single solid color. */
  setColor(ip, r, g, b) {
    return this.sendCommand(ip, {
      cmd: 'colorwc',
      data: { color: { r, g, b }, colorTemInKelvin: 0 },
    });
  }

  /**
   * Set individual segment colors.
   * @param {string} ip
   * @param {Array<{r,g,b}>} colors  One entry per segment (max 15 typical).
   */
  setSegments(ip, colors) {
    const segments = colors.map((c, i) => ({
      id: i,
      ...c,
    }));
    // Govee uses 'razer' command for per-segment
    return this.sendCommand(ip, {
      cmd: 'razer',
      data: { pt: this._buildSegmentPayload(colors) },
    });
  }

  _buildSegmentPayload(colors) {
    // Build the hex payload that Govee expects for per-pixel/segment control
    const parts = colors.map((c) => {
      const r = (c.r & 0xff).toString(16).padStart(2, '0');
      const g = (c.g & 0xff).toString(16).padStart(2, '0');
      const b = (c.b & 0xff).toString(16).padStart(2, '0');
      return r + g + b;
    });
    return parts.join('');
  }

  /** Get all known devices as an array. */
  getDevices() {
    return Array.from(this.devices.values());
  }

  /** Remove a device from the list. */
  removeDevice(ip) {
    this.devices.delete(ip);
  }

  close() {
    if (this._socket) this._socket.close();
  }
}

module.exports = GoveeLAN;
