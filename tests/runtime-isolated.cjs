'use strict';
// Run ONLY inside a disposable offline Windows Sandbox. Never authenticates.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
if (process.platform !== 'win32' || !fs.existsSync('C:\\SoranixInput\\input-manifest.json')) {
  console.error('This harness requires the prepared disposable Windows Sandbox.');
  app.exit(2);
  return;
}
fs.mkdirSync('C:\\SoranixRuntimeTestProfile', {recursive:true});
app.setPath('appData','C:\\SoranixRuntimeTestProfile');
const output = 'C:\\SoranixResults';
fs.mkdirSync(output, { recursive: true });
const result = { versions: process.versions, checks: [], errors: [], windows: [] };
const handles = new Map();
const listeners = new Map();
const originalHandle = ipcMain.handle.bind(ipcMain);
const originalOn = ipcMain.on.bind(ipcMain);
ipcMain.handle = (channel, handler) => { handles.set(channel, handler); originalHandle(channel, handler); };
ipcMain.on = (channel, handler) => { listeners.set(channel, handler); return originalOn(channel, handler); };
app.on('web-contents-created', (_e, wc) => {
  wc.on('render-process-gone', (_ev, d) => result.errors.push({ renderProcessGone: d }));
  wc.on('console-message', (...args) => {
    const message = typeof args[1] === 'object' ? args[1]?.message : args[2];
    if (/Uncaught|ReferenceError|SyntaxError/.test(message)) result.errors.push({ renderer: message });
  });
});
const check = async (name, fn) => {
  try { await fn(); result.checks.push({ name, passed: true }); }
  catch (e) { result.checks.push({ name, passed: false, error: String(e.stack || e) }); }
};
const finish = () => {
  const passed = result.checks.length > 10 && result.checks.every(c => c.passed) && !result.errors.length;
  fs.writeFileSync(path.join(output, 'runtime.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(output, 'runtime.exit'), passed ? '0' : '1');
  app.exit(passed ? 0 : 1);
};
setTimeout(() => { result.errors.push('Runtime harness exceeded 120 seconds'); finish(); }, 120000);
require('../main.js');
app.whenReady().then(async () => {
  let win;
  for (let i = 0; i < 80; i++) {
    win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('http://127.0.0.1:8888/'));
    if (win && !win.webContents.isLoading()) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  await check('Application created and loaded its trusted local window', () => assert(win && !win.webContents.isLoading()));
  if (!win) return finish();
  const wc = win.webContents;
  for (const w of BrowserWindow.getAllWindows()) {
    const prefs = w.webContents.getLastWebPreferences();
    result.windows.push({ url: w.webContents.getURL(), contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, sandbox: prefs.sandbox });
    await check('Window isolates renderer from Node', () => { assert(prefs.contextIsolation); assert(!prefs.nodeIntegration); assert(prefs.sandbox); });
  }
  const request = async (resource, options) => fetch('http://127.0.0.1:8888' + resource, options);
  await check('UI serves with restrictive headers', async () => {
    const r = await request('/'); assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /object-src 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
  });
  for (const resource of ['/main.js', '/preload.js', '/package.json', '/node_modules/electron/package.json', '/%2e%2e%2fmain.js']) {
    await check('Server refuses ' + resource, async () => assert.equal((await request(resource)).status, 404));
  }
  await check('Server rejects POST', async () => assert.equal((await request('/', {method:'POST'})).status, 403));
  await check('Server rejects foreign Host', async () => {
    // Fetch may replace the forbidden Host header; use raw HTTP for this probe.
    const status = await new Promise((resolve, reject) => {
      const req = require('node:http').get({hostname:'127.0.0.1',port:8888,path:'/',headers:{Host:'attacker.invalid'}}, res => {res.resume();resolve(res.statusCode);});
      req.on('error',reject); req.setTimeout(5000,()=>req.destroy(new Error('HTTP probe timeout')));
    });
    assert.equal(status,403);
  });
  await check('Renderer has bridge and no Node globals', async () => {
    const state = await wc.executeJavaScript('({bridge:typeof window.desktop?.quit,node:typeof require,process:typeof process})');
    assert.deepEqual(state, {bridge:'function',node:'undefined',process:'undefined'});
  });
  await check('Quarantined features are advertised as unavailable', async () => {
    const policy = await wc.executeJavaScript('window.desktop.capabilities');
    assert(policy && Object.values(policy).every(v=>v===false));
  });
  await check('Every privileged invoke rejects forged senders', async () => {
    assert(handles.size > 10);
    for (const handler of handles.values()) await assert.rejects(async () => handler({ sender: wc, senderFrame: {url:'http://127.0.0.1:8888/'} }), /Untrusted IPC sender/);
  });
  await check('Every privileged invoke rejects subframes', async () => {
    for (const handler of handles.values()) await assert.rejects(async () => handler({ sender: wc, senderFrame: {url:'https://sdk.scdn.co/'} }), /Untrusted IPC sender/);
  });
  await check('Persistent token absent', async () => assert.equal(await wc.executeJavaScript("localStorage.getItem('spotamp.token')"), null));
  await check('Malformed native window geometry is ignored', () => {
    const e = { sender: wc, senderFrame: wc.mainFrame };
    const before = win.getBounds();
    assert.doesNotThrow(() => listeners.get('player-rect')(e, {x:Infinity,y:0,w:1,h:1}));
    assert.doesNotThrow(() => listeners.get('layer-shape')(e, [{x:0,y:0,width:Infinity,height:1}], false));
    assert.deepEqual(win.getBounds(), before);
  });
  await check('Disabled integrations remain disabled', async () => {
    const e = { sender: wc, senderFrame: wc.mainFrame };
    assert.equal((await handles.get('spotify-links')(e)).on, false);
    await assert.rejects(async () => handles.get('scapi')(e), /disabled/i);
    await assert.rejects(async () => handles.get('spw')(e, 'query'), /disabled/i);
  });
  for (const size of [-1, 2 * 1024 * 1024]) {
    await check('Discord rejects malformed frame length ' + size, async () => {
      const net = require('node:net');
      const createConnection = net.createConnection;
      net.createConnection = (_pipe, connected) => {
        const sock = new (require('node:events').EventEmitter)();
        sock.write = () => true;
        sock.destroy = () => {if (!sock.destroyed) {sock.destroyed=true;sock.emit('close');}};
        queueMicrotask(connected);
        const timer = setTimeout(() => {const frame=Buffer.alloc(8);frame.writeInt32LE(1);frame.writeInt32LE(size,4);sock.emit('data',frame);},25);
        timer.unref();
        return sock;
      };
      try {
        const e = {sender:wc,senderFrame:wc.mainFrame};
        const response = await Promise.race([
          handles.get('discord')(e,'123456789012345',{}),
          new Promise((_resolve,reject)=>setTimeout(()=>reject(new Error('Malformed frame did not close connection')),1000))
        ]);
        assert.equal(response,'no-discord');
      } finally { net.createConnection = createConnection; }
    });
  }
  await new Promise(r => setTimeout(r, 10000));
  finish();
}).catch(e => { result.errors.push(String(e.stack || e)); finish(); });
