// Soranix desktop shell (castLabs Electron, which can play Spotify's protected audio).
//
// One frameless, see-through window spans the displays. Only the Soranix
// windows drawn by the page are visible; everywhere else the mouse passes straight
// through to the desktop and other apps, so the player windows float freely like a
// classic desktop player. The page is served from http://127.0.0.1:8888/ (the Redirect
// URI registered with Spotify) by a tiny built-in server, so no Python is needed.
const { app, BrowserWindow, components, screen, ipcMain, shell, Menu, session, desktopCapturer, webFrameMain, Notification, Tray } = require('electron');
const http = require('http');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

// Separate profile: never migrate or delete another application's data.
app.setPath('userData', path.join(app.getPath('appData'), 'SoranixHardened'));

const PORT = 8888;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const isLocal = value => { try { return new URL(value).origin === ORIGIN; } catch { return false; } };
const trustedSender = e => {
  try { return !!win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && isLocal(e.senderFrame.url); } catch { return false; }
};
const trustedHandle = (channel, handler) => ipcMain.handle(channel, (e, ...args) => {
  if (!trustedSender(e)) throw new Error('Untrusted IPC sender');
  return handler(e, ...args);
});
const trustedOn = (channel, handler) => ipcMain.on(channel, (e, ...args) => {
  if (trustedSender(e)) handler(e, ...args);
});
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';
const ICON = path.join(ROOT, 'icons', IS_WIN ? 'soranix.ico' : 'icon-512.png');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp',
};
// only the app's own files are served (never node_modules or anything else in the folder)
const PUBLIC = new Set(['index.html', 'app.js', 'ytm.js', 'skin.js', 'versions.js', 'style.css', 'manifest.json']);
const isPublic = rel => PUBLIC.has(rel) || /^icons\/[\w.-]+\.(png|ico|webp)$/.test(rel) || /^vendor\/[\w.-]+\.js$/.test(rel);
// Links clicked in the app open in your browser, but only web and email links: a link from
// public data (artist pages come from MusicBrainz / Wikipedia, which anyone can edit) must never
// be able to open a file or start a program on this PC (file:, ms-*:, search-ms: and the like).
function openLink(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') return shell.openExternal(u.href);
  } catch {}
  console.log('[security] blocked a link that is not a web address:', String(url).slice(0, 80));
}

function startServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${PORT}`) { res.writeHead(403); return res.end(); }
      let rel;
      try { rel = decodeURIComponent(new URL(req.url, ORIGIN).pathname).replace(/^\/+/, '') || 'index.html'; }
      catch { res.writeHead(400); return res.end(); }
      if (!isPublic(rel)) { res.writeHead(404); return res.end('Not found'); }
      fs.readFile(path.join(ROOT, rel), (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; script-src 'self' https://sdk.scdn.co; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' data:; connect-src 'self' https://api.spotify.com https://accounts.spotify.com https://*.spotify.com https://*.scdn.co https://lrclib.net https://musicbrainz.org https://www.wikidata.org https://*.wikipedia.org https://api.deezer.com https://api.github.com; media-src 'self' https: blob:; frame-src https://sdk.scdn.co https://open.spotify.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
        res.end(data);
      });
    });
    srv.once('error', reject);
    srv.listen(PORT, '127.0.0.1', () => resolve(srv));
  });
}
// a music player keeps running at full speed in the background
// ---------------------------------------------------------------- hardware acceleration
// Soranix draws every window on one see-through layer, with the graphics card. On old graphics
// (or a broken driver) that can flash white or crash the graphics part, so it can draw without
// the graphics card instead (Settings > Hardware acceleration: Automatic / On / Off). Automatic
// turns it off for: no real graphics driver, a driver from before 2017, Intel graphics older
// than 2015, or the graphics part crashing twice in 10 minutes (a card Chromium itself blocks is
// drawn without it anyway)
// (that one until the driver changes). It has to be decided before Soranix starts drawing, so
// the choice is kept in gpu.json and a change takes effect at the next start.
const GPU_FILE = path.join(app.getPath('userData'), 'gpu.json');
const GPU = (() => { try { return JSON.parse(fs.readFileSync(GPU_FILE, 'utf8')) || {}; } catch { return {}; } })();
if (!['auto', 'on', 'off'].includes(GPU.mode)) GPU.mode = 'auto';
const saveGpu = () => { try { fs.mkdirSync(path.dirname(GPU_FILE), { recursive: true }); fs.writeFileSync(GPU_FILE, JSON.stringify(GPU, null, 1)); } catch {} };
const gpuWantOff = () => GPU.mode === 'off' || (GPU.mode === 'auto' && !!GPU.auto?.off);
const GPU_OFF_NOW = gpuWantOff() || app.commandLine.hasSwitch('disable-gpu');
if (GPU_OFF_NOW) app.disableHardwareAcceleration();
// what Automatic thinks of this PC's graphics (after start: Electron only tells then)
async function gpuJudge() {
  const info = await app.getGPUInfo('basic').catch(() => null);
  const devs = (info?.gpuDevice || []).filter(d => d.vendorId);
  const real = devs.filter(d => d.vendorId !== 0x1414);   // (0x1414: Microsoft's stand-in when there's no driver)
  const d = real[0];
  const name = d ? (d.deviceString || `graphics ${d.vendorId.toString(16)}:${d.deviceId.toString(16)}`) : 'Microsoft Basic Display Adapter';
  let reason = '';
  if (!d) reason = 'no graphics driver is installed';
  else {
    // a Windows driver's first number grows with each driver generation: 24 = 2017
    const major = parseInt(String(d.driverVersion || '').split('.')[0], 10);
    if (major && major < 24) reason = `the graphics driver is from before 2017 (${d.driverVersion})`;
    else if (d.vendorId === 0x8086 && d.deviceId < 0x1600) reason = 'Intel graphics from before 2015';
  }
  return { off: !!reason, reason, name, gpu: d ? `${d.vendorId}:${d.deviceId}:${d.driverVersion}` : 'none' };
}
// at start: (re)judged when the graphics card or driver is new to Soranix; if Automatic now
// decides otherwise than this start was made with, Soranix restarts once, before any window
async function gpuStartCheck() {
  const j = await gpuJudge();
  GPU.name = j.name;
  if (GPU.auto?.gpu !== j.gpu) { GPU.auto = { off: j.off, reason: j.reason, gpu: j.gpu, at: Date.now() }; saveGpu(); }
  else saveGpu();
  if (GPU.mode === 'auto' && gpuWantOff() !== GPU_OFF_NOW && !app.commandLine.hasSwitch('disable-gpu') && !process.argv.includes('--gpu-checked')) {
    console.log('[gpu] automatic:', GPU.auto.off ? 'off (' + GPU.auto.reason + ')' : 'on', '- restarting');
    app.relaunch({ args: process.argv.slice(1).concat('--gpu-checked') });
    app.exit(0);
    return false;
  }
  console.log('[gpu]', GPU_OFF_NOW ? 'off' : 'on', '-', GPU.mode, GPU.auto?.reason || '', '-', j.name);
  return true;
}
// the graphics part crashing: noted (last 10), and with Automatic, twice in 10 minutes turns it
// off from the next start (the player is told, to offer a restart)
const gpuCrashes = [];
let gpuQuitting = false;
app.on('before-quit', () => { gpuQuitting = true; });
app.on('child-process-gone', (_e, d) => {
  if (d.type !== 'GPU' || d.reason === 'clean-exit' || gpuQuitting) return;
  const now = Date.now();
  gpuCrashes.push(now);
  GPU.crashes = (GPU.crashes || []).concat({ at: now, reason: d.reason, code: d.exitCode }).slice(-10);
  console.log('[gpu] the graphics part stopped:', d.reason, d.exitCode);
  const recent = gpuCrashes.filter(t => now - t < 10 * 60000).length;
  if (GPU.mode === 'auto' && !GPU_OFF_NOW && recent >= 2 && !GPU.auto?.off) {
    GPU.auto = { ...(GPU.auto || {}), off: true, reason: `the graphics part crashed ${recent} times`, crash: true, at: now };
    try { if (win && !win.isDestroyed()) win.webContents.send('gpu-event', { type: 'auto-off', reason: GPU.auto.reason }); } catch {}
  }
  saveGpu();
});
trustedHandle('gpu', (_e, fn, arg) => {
  if (fn === 'set' && ['auto', 'on', 'off'].includes(arg)) { GPU.mode = arg; saveGpu(); }
  if (fn === 'restart') {
    app.relaunch({ args: process.argv.slice(1).filter(a => a !== '--gpu-checked') });
    app.quit(); setTimeout(() => app.exit(0), 3000);
    return true;
  }
  return { mode: GPU.mode, active: app.isHardwareAccelerationEnabled(), next: !gpuWantOff(), auto: GPU.auto || null, name: GPU.name || '', crashes: (GPU.crashes || []).length };
});

app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Chromium keeps an empty page process ready, and old pages alive for the Back button (about
// 100 MB each), so web pages open faster;
// Soranix almost never opens a new page, so that memory is saved
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,BackForwardCache');
// macOS 13+: let MilkDrop / the visualizer hear what the Mac is playing (asks for Screen Recording permission)
if (IS_MAC) app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride');

// Linux: the see-through, click-through layer needs X11 window shapes. Under Wayland,
// start again through XWayland (the .deb launcher already passes this switch).
if (IS_LINUX && !app.commandLine.hasSwitch('ozone-platform') && process.env.XDG_SESSION_TYPE === 'wayland') {
  app.relaunch({ execPath: process.env.APPIMAGE || process.execPath, args: process.argv.slice(1).concat('--ozone-platform=x11') });
  app.exit(0);
}

// The taskbar preview and Alt-Tab show a picture of the player. Normally it is refreshed now and
// then; while a preview can be on screen (mouse over the taskbar, Alt or the Windows key held)
// it is refreshed about 15 times a second, so the preview looks live.
const PREVIEW = { until: 0, keys: false };
let win = null;   // the see-through layer that draws every Soranix window
let host = null;  // small player-sized window: the one the taskbar and Alt-Tab show
if (IS_WIN) app.setAppUserModelId('SoranixHardened');
if (!app.requestSingleInstanceLock()) app.quit();
// (started again while this copy is closing: its windows may be gone already, so they're checked first)
// a music link Soranix was started with (spotify: links, when Settings > Links sends them here)
const linkArg = argv => (argv || []).find(a => /^spotify:/i.test(a) || /^https?:\/\/(open\.spotify\.com|music\.youtube\.com|(www\.)?soundcloud\.com)\//i.test(a)) || '';
let startLink = linkArg(process.argv);
// Settings > Minimize to tray / Open when Windows starts (kept here: needed before the page loads)
const TRAY_FILE = () => path.join(app.getPath('userData'), 'tray.json');
let TRAY = { tray: false, startup: false };
try { TRAY = { ...TRAY, ...JSON.parse(fs.readFileSync(TRAY_FILE(), 'utf8')) }; } catch {}
const FROM_LOGIN = process.argv.includes('--tray');   // started by Windows at sign-in
let tray = null, shownAt = 0;
// bring Soranix back from the tray (or the taskbar)
function showPlayer() {
  shownAt = Date.now();   // (the focus moves that follow aren't a "click to minimize")
  if (host && !host.isDestroyed()) { host.show(); if (host.isMinimized()) host.restore(); host.setSkipTaskbar(false); }
  if (win && !win.isDestroyed()) { win.show(); win.moveTop(); win.focus(); }
}
// Soranix's minimize (its button, or clicking it on the taskbar): to the tray when that's on
function minimizePlayer() { if (TRAY.tray && tray) hideToTray(); else if (host && !host.isDestroyed()) host.minimize(); }
function hideToTray() {
  if (win && !win.isDestroyed()) win.hide();
  if (host && !host.isDestroyed()) { host.setSkipTaskbar(true); host.hide(); }
}
// a "Play in Soranix?" notification clicked later in the notification center: Windows starts
// Soranix again (with nothing to say which link), so the link of the last notification plays
let noteLink = null;
app.on('second-instance', (_e, argv) => {
  showPlayer();
  if (!win || win.isDestroyed()) return;
  let l = linkArg(argv);
  if (!l && noteLink && Date.now() - noteLink.at < 30 * 60000) l = noteLink.text;
  noteLink = null;
  if (l) win.webContents.send('link-event', { type: 'open', text: l });
});
app.on('window-all-closed', () => app.quit());
// macOS: clicking the Dock icon brings the player back
app.on('activate', () => { if (host && host.isMinimized()) host.restore(); if (win && !win.isDestroyed()) { win.show(); win.focus(); } });

app.whenReady().then(async () => {
  if (!(await gpuStartCheck())) return;   // (Automatic changed its mind: restarting)
  // macOS keeps a small menu so Cmd+Q and copy / paste (Spotify login) work; elsewhere none
  Menu.setApplicationMenu(IS_MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  // Spotify says how long to wait in a "Retry-After" header, but browsers hide it from the
  // page unless the response allows it. Allow it, so Soranix waits exactly as long as asked.
  // (Electron keeps only one such hook, so it also lets the page read Deezer's public
  // "related artists" lists, used for the mix of similar music after a searched song.)
  session.defaultSession.webRequest.onHeadersReceived({ urls: ['https://api.spotify.com/*', 'https://api.deezer.com/*'] }, (d, cb) => {
    const h = d.responseHeaders || {};
    if (d.url.startsWith('https://api.deezer.com/')) {
      for (const k of Object.keys(h)) if (k.toLowerCase() === 'access-control-allow-origin') delete h[k];
      h['Access-Control-Allow-Origin'] = ['*'];
      return cb({ responseHeaders: h });
    }
    const key = Object.keys(h).find(k => k.toLowerCase() === 'access-control-expose-headers');
    const cur = key ? [].concat(h[key]).join(', ') : '';
    if (key) delete h[key];
    h['Access-Control-Expose-Headers'] = [cur ? cur + ', Retry-After' : 'Retry-After'];
    cb({ responseHeaders: h });
  });
  // Disable unattended screen capture and deny unsolicited permissions.
  for (const ses of [session.defaultSession, session.fromPartition('persist:ytm'), session.fromPartition('persist:sc')]) {
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  }
  try { await components.whenReady(); } catch (e) { console.error('Widevine component:', e); }
  try { await startServer(); }
  catch (e) {
    const { dialog } = require('electron');
    dialog.showErrorBox('Soranix Hardened', 'Could not bind the trusted local server. Close the conflicting program and retry.');
    return app.quit();
  }

  // Keep the layer anchored to full display bounds. Normal windows still use the work areas.
  const span = () => {
    const ds = screen.getAllDisplays();
    const L = Math.min(...ds.map(d => d.bounds.x)), T = Math.min(...ds.map(d => d.bounds.y));
    const R = Math.max(...ds.map(d => d.bounds.x + d.bounds.width)), B = Math.max(...ds.map(d => d.bounds.y + d.bounds.height));
    const prim = screen.getPrimaryDisplay().id;
    return {
      bounds: { x: L, y: T, width: R - L, height: B - T },
      displays: ds.map(d => ({
        id: d.id, primary: d.id === prim, scaleFactor: d.scaleFactor,
        x: d.workArea.x - L, y: d.workArea.y - T, w: d.workArea.width, h: d.workArea.height,
        fx: d.bounds.x - L, fy: d.bounds.y - T, fw: d.bounds.width, fh: d.bounds.height,
      })),
    };
  };
  const first = span().bounds;

  // Like the classic player, Soranix has one main window that the taskbar and Alt-Tab know
  // about, sized to just the player. It sits right underneath the player and shows a picture
  // of it (that picture is what Alt-Tab and the taskbar preview display). The full-screen
  // layer is "owned" by it: it stays on top of it, minimizes and restores with it, and is
  // left out of Alt-Tab and the taskbar.
  host = new BrowserWindow({
    x: first.x + 16, y: first.y + 16, width: 275, height: 232,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, maximizable: false, fullscreenable: false,
    title: 'Soranix', icon: ICON, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  host.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
    '<!DOCTYPE html><html><head><title>Soranix</title><style>html,body{margin:0;background:transparent;overflow:hidden}' +
    'img{display:block;width:100vw;height:100vh;visibility:hidden}img.on{visibility:visible}</style></head>' +
    "<body><img id=\"i\" alt=\"\" onload=\"this.classList.add('on')\" onerror=\"this.classList.remove('on')\"></body></html>"));
  if (IS_WIN) host.setAppDetails({
    appId: 'Soranix', appIconPath: ICON, appIconIndex: 0,
    // packaged Soranix.exe relaunches itself; the dev copy needs the folder path too
    relaunchCommand: app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${ROOT}"`, relaunchDisplayName: 'Soranix',
  });
  // picked from the taskbar or Alt-Tab: put the real player in front and give it the keyboard
  // A taskbar click while Soranix is already in front first takes the keyboard away from the
  // player, then hands it to this window. Seeing those two right after each other means
  // "click to minimize", like any other app.
  let playerBlurAt = 0;
  host.on('focus', () => {
    if (!win || win.isDestroyed()) return;
    if (IS_WIN && Date.now() - playerBlurAt < 400 && Date.now() - shownAt > 1000) { playerBlurAt = 0; minimizePlayer(); return; }
    win.moveTop(); win.focus();
  });
  // A blur caused by minimizing must not turn the next taskbar restore into another minimize.
  host.on('minimize', () => { shownAt = Date.now(); });
  app.on('browser-window-blur', (_e, w) => { if (w === win) playerBlurAt = Date.now(); });
  host.on('closed', () => quitApp());

  // Buttons under the taskbar preview (point at Soranix on the taskbar):
  // previous, play, pause, stop, next. They work without bringing Soranix to the front.
  const thumbIcons = {};
  const drawIcon = shapes => {
    // 32x32 picture (shown at 16x16 on normal screens), white shapes, smoothed edges
    const W = 32, S = 4, buf = Buffer.alloc(W * W * 4);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      let hit = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const px = x + (sx + 0.5) / S, py = y + (sy + 0.5) / S;
        if (shapes.some(f => f(px, py))) hit++;
      }
      const a = Math.round(255 * hit / (S * S)), o = (y * W + x) * 4;
      buf[o] = buf[o + 1] = buf[o + 2] = a; buf[o + 3] = a;   // premultiplied white
    }
    return require('electron').nativeImage.createFromBitmap(buf, { width: W, height: W, scaleFactor: 2 });
  };
  const rect = (x1, y1, x2, y2) => (x, y) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  const triR = (x1, y1, x2, y2) => (x, y) => x >= x1 && x <= x2 && Math.abs(y - (y1 + y2) / 2) <= ((y2 - y1) / 2) * (x2 - x) / (x2 - x1);
  const triL = (x1, y1, x2, y2) => (x, y) => x >= x1 && x <= x2 && Math.abs(y - (y1 + y2) / 2) <= ((y2 - y1) / 2) * (x - x1) / (x2 - x1);
  const getIcons = () => {
    if (thumbIcons.play) return thumbIcons;
    thumbIcons.prev = drawIcon([rect(6, 7, 9, 25), triL(9, 7, 26, 25)]);
    thumbIcons.play = drawIcon([triR(8, 6, 26, 26)]);
    thumbIcons.pause = drawIcon([rect(8, 7, 13, 25), rect(19, 7, 24, 25)]);
    thumbIcons.stop = drawIcon([rect(8, 8, 24, 24)]);
    thumbIcons.next = drawIcon([triR(6, 7, 23, 25), rect(23, 7, 26, 25)]);
    return thumbIcons;
  };
  const send = cmd => () => { if (win && !win.isDestroyed()) win.webContents.send('thumb-cmd', cmd); };
  function setThumbar() {
    if (!host || host.isDestroyed() || process.platform !== 'win32') return;
    const i = getIcons();
    host.setThumbarButtons([
      { tooltip: 'Previous', icon: i.prev, click: send('prev') },
      { tooltip: 'Play', icon: i.play, click: send('play') },
      { tooltip: 'Pause', icon: i.pause, click: send('pause') },
      { tooltip: 'Stop', icon: i.stop, click: send('stop') },
      { tooltip: 'Next', icon: i.next, click: send('next') },
    ]);
  }

  win = new BrowserWindow({
    // macOS drags child windows along with their parent, and the host moves under the
    // player, so there the layer stands alone and follows the host's minimize / restore
    parent: IS_MAC ? undefined : host, skipTaskbar: true,
    x: first.x, y: first.y, width: first.width, height: first.height,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    enableLargerThanScreen: IS_MAC,
    resizable: false, movable: false, maximizable: false, fullscreenable: false,
    title: 'Soranix', icon: ICON, show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', // a music player may start audio without an extra click
      backgroundThrottling: false,                // keep playback and timers running when the app isn't focused
    },
  });
  // Windows / macOS: clicks pass through until the mouse is over a Soranix window (the page
  // reports it). Linux can't forward mouse moves to an ignoring window, so there the layer's
  // X11 shape alone decides what it covers (see setShape below); start with almost nothing.
  if (IS_LINUX) { try { win.setShape([{ x: 0, y: 0, width: 1, height: 1 }]); } catch {} }
  else win.setIgnoreMouseEvents(true, { forward: true });
  if (IS_MAC) {
    host.on('minimize', () => { if (win && !win.isDestroyed()) win.hide(); });
    host.on('restore', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
  }
  win.once('ready-to-show', () => {
    if (FROM_LOGIN && TRAY.tray) { trayMake(); return; }   // (started with Windows: waits in the tray)
    host.show(); win.show(); setThumbar();
  });
  // Minimize to tray: minimizing hides Soranix from the taskbar; its tray icon brings it back
  if (!IS_MAC) host.on('minimize', () => { if (TRAY.tray && tray) setTimeout(hideToTray, 120); });   // (Windows ignores a hide mid-minimize)
  // Windows forgets the buttons when the taskbar restarts or the window is restored: set them again
  host.on('show', setThumbar);
  host.on('restore', () => { shownAt = Date.now(); setThumbar(); });

  // links that open in a new tab (Wikipedia, artist links, Spotify dashboard) go to the real browser
  win.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
  // stay on Soranix or Spotify's login page; anything else opens in the browser
  win.webContents.on('will-navigate', (e, url) => {
    if (isLocal(url)) return;
    e.preventDefault(); openLink(url);
  });

  win.webContents.on('will-redirect', (e, url) => { if (!isLocal(url)) e.preventDefault(); });

  // Share the shape between the native window region and cursor polling. On macOS
  // only cursor polling is available. Linux needs a tiny region when nothing is shown.
  let shapeKey = '', shapeRects = [], normalOnTop = false, visualizerFullscreen = false;
  const setShape = (rects, force = false) => {
    if (!win || win.isDestroyed()) return;
    const key = JSON.stringify(rects);
    if (!force && key === shapeKey) return;
    shapeKey = key; shapeRects = rects;
    if (!IS_MAC) {
      try { win.setShape(rects); } catch (e) { console.error('setShape', e); }
    }
  };
  const emptyShape = IS_LINUX ? [{ x: 0, y: 0, width: 1, height: 1 }] : [];

  // Equalizer: eq-frame.js runs where each service's sound is, put there when the page loads and
  // told the settings when they change:
  //   Spotify: the Web Playback SDK's frame (sdk.scdn.co) inside the player page;
  //   YouTube Music: the hidden YouTube Music window (music.youtube.com);
  //   SoundCloud: the player page itself (Soranix plays SoundCloud's streams there).
  // The player page can't reach the other sites' frames and windows itself, so it goes through here.
  const EQ_CODE = fs.readFileSync(path.join(ROOT, 'eq-frame.js'), 'utf8');
  const EQ_WHERE = /^(https:\/\/sdk\.scdn\.co\/|https:\/\/music\.youtube\.com\/|http:\/\/127\.0\.0\.1:8888\/)/;
  let eqWant = null;
  const eqInto = frame => {
    if (!frame || !EQ_WHERE.test(frame.url)) return;
    frame.executeJavaScript(EQ_CODE + (eqWant ? `;window.__sxEq.set(${JSON.stringify(eqWant)})` : '')).catch(() => {});
  };
  const eqFrames = () => [win, ytm].filter(w => w && !w.isDestroyed()).flatMap(w => w.webContents.mainFrame.framesInSubtree);
  const eqWatch = wc => wc.on('did-frame-finish-load', (_e, _isMain, pid, rid) => { try { eqInto(webFrameMain.fromId(pid, rid)); } catch {} });
  eqWatch(win.webContents);
  trustedHandle('eq', (_e, s) => {
    eqWant = { on: !!s?.on, pre: Math.max(-12, Math.min(12, +s?.pre || 0)), bands: Array.from({ length: 10 }, (_, i) => Math.max(-12, Math.min(12, +s?.bands?.[i] || 0))) };
    for (const f of eqFrames()) eqInto(f);
    return true;
  });

  // Spotify login pop-up: a small window just for Spotify's sign-in page. When Spotify sends
  // you back to Soranix's address, the pop-up closes and the player picks up the login.
  let loginWin = null;
  trustedOn('open-login', (_e, url) => {
    if (!String(url).startsWith('https://accounts.spotify.com/')) return;
    if (loginWin && !loginWin.isDestroyed()) { loginWin.loadURL(url); loginWin.focus(); return; }
    const W = 500, H = 720;
    const area = screen.getDisplayMatching(host.getBounds()).workArea;
    loginWin = new BrowserWindow({
      width: W, height: H, x: Math.round(area.x + (area.width - W) / 2), y: Math.round(area.y + Math.max(0, (area.height - H) / 2)),
      parent: IS_MAC ? undefined : host, modal: false, minimizable: false, maximizable: false, fullscreenable: false,
      title: 'Soranix - Log in to Spotify', icon: ICON, backgroundColor: '#121212', autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    loginWin.setMenu(null);
    const showSite = () => {
      let site = ''; try { site = new URL(loginWin.webContents.getURL()).host; } catch {}
      loginWin.setTitle(`Soranix - Log in to Spotify (${site || 'loading'})`);
    };
    loginWin.webContents.on('did-navigate', showSite);
    // show which site you're on in the title, so you can see it's really Spotify
    loginWin.webContents.on('page-title-updated', ev => { ev.preventDefault(); showSite(); });
    const finish = (ev, to) => {
      if (!isLocal(to)) { if (!/^https:\/\/(accounts|challenge)\.spotify\.com\//.test(to)) ev.preventDefault(); return; }
      ev.preventDefault();
      loginWin.close();
      win.loadURL(to); // the player reloads with Spotify's answer and finishes connecting
    };
    loginWin.webContents.on('will-redirect', finish);
    loginWin.webContents.on('will-navigate', finish);
    // links inside the login page that open new windows (help, sign up) go to the real browser
    loginWin.webContents.setWindowOpenHandler(({ url: u }) => { openLink(u); return { action: 'deny' }; });
    loginWin.on('closed', () => { loginWin = null; });
    loginWin.loadURL(url);
  });

  // Clicks reach the layer only while the mouse is over a Soranix window. The page reports that
  // from its mouse moves, but while another app (a game, say) has the keyboard, Windows sends
  // the page no mouse moves, so the first click fell through and only brought Soranix forward.
  // So the mouse position is also checked here against the areas the page covers.
  let pageOver = false, polledOver = false, layerQuitting = false;
  const layerVisible = () => !layerQuitting && win && !win.isDestroyed() &&
    win.isVisible() && !win.isMinimized() && !host.isDestroyed() && !host.isMinimized();
  const applyHover = () => {
    if (!IS_LINUX && win && !win.isDestroyed()) {
      win.setIgnoreMouseEvents(!layerVisible() || !(polledOver || (!visualizerFullscreen && pageOver)), { forward: true });
    }
  };
  function cursorOverShape(p) {
    const b = win.getBounds(), x = p.x - b.x, y = p.y - b.y;
    return shapeRects.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  }
  const setFullscreenLevel = active => {
    if (active === visualizerFullscreen) return;
    visualizerFullscreen = active;
    if (active) win.setAlwaysOnTop(true, 'screen-saver');
    else {
      win.setAlwaysOnTop(false);
      if (normalOnTop) win.setAlwaysOnTop(true, 'floating');
    }
    pageOver = false;
  };
  const leaveFullscreen = () => {
    if (!visualizerFullscreen || !win || win.isDestroyed()) return;
    setFullscreenLevel(false);
    setShape(emptyShape);
    polledOver = false;
    applyHover();
    if (!win.webContents.isCrashed()) win.webContents.send('fullscreen-exit');
  };
  trustedOn('layer-shape', (e, rects, fullscreen) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || !Array.isArray(rects)) return;
    if (rects.length > 256 || rects.some(r => !r || !['x','y','width','height'].every(k => Number.isSafeInteger(r[k]) && Math.abs(r[k]) <= 65536) || r.width < 0 || r.height < 0)) return;
    if (fullscreen && !layerVisible()) {
      win.webContents.send('fullscreen-exit');
      return;
    }
    setShape(rects.length ? rects : emptyShape);
    setFullscreenLevel(fullscreen === true && rects.length > 0);
    if (!IS_LINUX) {
      polledOver = layerVisible() && cursorOverShape(screen.getCursorScreenPoint());
      applyHover();
    }
  });
  host.on('minimize', leaveFullscreen);
  win.on('minimize', leaveFullscreen);
  win.on('hide', leaveFullscreen);
  app.on('before-quit', () => { layerQuitting = true; leaveFullscreen(); });
  win.webContents.on('did-start-navigation', d => {
    if (!d.isMainFrame || d.isSameDocument) return;
    leaveFullscreen();
    if (!String(d.url).startsWith(ORIGIN)) setShape([]);
  });
  win.webContents.on('render-process-gone', () => {
    leaveFullscreen();
    setShape(emptyShape);
    pageOver = polledOver = false;
    applyHover();
  });
  trustedOn('ui-hover', (e, over) => {
    if (win && !win.isDestroyed() && e.sender === win.webContents) { pageOver = !!over; applyHover(); }
  });
  if (!IS_LINUX) setInterval(() => {
    if (!layerVisible()) return;
    const p = screen.getCursorScreenPoint(), over = cursorOverShape(p);
    if (over !== polledOver) { polledOver = over; applyHover(); }
    // over the taskbar (the part of a screen outside its work area): a preview may show
    if (!visualizerFullscreen) {
      const wa = screen.getDisplayNearestPoint(p).workArea;
      if (p.x < wa.x || p.y < wa.y || p.x >= wa.x + wa.width || p.y >= wa.y + wa.height || PREVIEW.keys) PREVIEW.until = Date.now() + 1500;
    }
  }, 40);
  // No bundled native keyboard/audio helper is trusted in this fork.
  const balancer = null;
  // Settings > Global hotkeys: these work even while another app or a game has the keyboard.
  // Each command takes the first of its key combinations that no other program uses yet.
  // Answers which keys each command got (none: every choice was taken).
  const HOTKEYS = [
    ['toggle', ['Control+Alt+Space', 'Control+Alt+P', 'Control+Alt+Home']],
    ['next', ['Control+Alt+Right']], ['prev', ['Control+Alt+Left']],
    ['volup', ['Control+Alt+Up']], ['voldown', ['Control+Alt+Down']],
  ];
  const { globalShortcut } = require('electron');
  trustedHandle('global-keys', (_e, on) => {
    globalShortcut.unregisterAll();
    if (!on) return {};
    const send = cmd => () => { if (win && !win.isDestroyed()) win.webContents.send('thumb-cmd', cmd); };
    const got = {};
    for (const [cmd, keys] of HOTKEYS) got[cmd] = keys.find(k => { try { return globalShortcut.register(k, send(cmd)); } catch { return false; } }) || null;
    return got;
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  // Settings > Always on top: keep the Soranix windows above other apps
  trustedOn('on-top', (_e, on) => {
    normalOnTop = !!on;
    if (win && !win.isDestroyed() && !visualizerFullscreen) win.setAlwaysOnTop(normalOnTop, 'floating');
  });

  // Settings > Lower music while someone talks: how much quieter (0 = off)
  trustedOn('duck', (_e, v) => {
    const n = Math.max(0, Math.min(100, Math.round(+v || 0)));
    try { balancer?.stdin.write(`duck ${n}\n`); } catch {}
  });
  trustedOn('balance', (_e, v) => {
    const n = Math.max(-100, Math.min(100, Math.round(+v || 0)));
    try { balancer?.stdin.write(`pan ${n}\n`); } catch {}
  });
  app.on('before-quit', () => { try { balancer?.kill(); } catch {} });

  // ---- the tray icon (Settings > Minimize to tray): click = show / hide; right-click = a small menu
  function trayMake() {
    if (tray || IS_MAC) return;
    tray = new Tray(ICON);
    tray.setToolTip('Soranix');
    const cmd = c => () => { if (win && !win.isDestroyed()) win.webContents.send('thumb-cmd', c); };
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show Soranix', click: showPlayer },
      { type: 'separator' },
      { label: 'Play / Pause', click: cmd('toggle') },
      { label: 'Next', click: cmd('next') },
      { label: 'Previous', click: cmd('prev') },
      { type: 'separator' },
      { label: 'Quit Soranix', click: () => quitApp() },
    ]));
    tray.on('click', () => { if (host && !host.isDestroyed() && host.isVisible() && !host.isMinimized()) hideToTray(); else showPlayer(); });
  }
  const trayDrop = () => { try { tray?.destroy(); } catch {} tray = null; };
  if (TRAY.tray) trayMake();
  // Open when Windows starts: Windows' own list of apps to start at sign-in (Task Manager >
  // Startup apps shows it too); started that way Soranix waits in the tray if that's on
  const loginArgs = () => (app.isPackaged ? ['--tray'] : [ROOT, '--tray']);
  trustedHandle('tray', (_e, change) => {
    if (change && typeof change === 'object') {
      if ('tray' in change) { TRAY.tray = !!change.tray; if (TRAY.tray) trayMake(); else { trayDrop(); showPlayer(); } }
      if ('startup' in change) {
        TRAY.startup = false;
        app.setLoginItemSettings({ openAtLogin: TRAY.startup, path: process.execPath, args: loginArgs() });
      }
      try { fs.writeFileSync(TRAY_FILE(), JSON.stringify(TRAY)); } catch {}
    }
    const li = app.getLoginItemSettings({ path: process.execPath, args: loginArgs() });
    return { tray: TRAY.tray, startup: !!li.openAtLogin, dev: !app.isPackaged };
  });
  app.on('before-quit', trayDrop);

  trustedOn('app-cmd', (_e, cmd) => { if (cmd === 'minimize') minimizePlayer(); else if (cmd === 'quit') quitApp(); });
  // Quit; if something still holds Soranix open a few seconds later, end it anyway, so it never
  // stays in Task Manager (or keeps playing) after being closed.
  function quitApp() { app.quit(); setTimeout(() => app.exit(0), 3000); }

  // ---------------------------------------------------------------- YouTube Music (test)
  // When YouTube Music is picked, a hidden window runs music.youtube.com and plays the music;
  // the player page controls it through ytm-bridge.js. It has its own session, so the Google
  // login stays separate from everything else. It is only created when YouTube Music is used.
  let ytm = null, ytmLoggingIn = false, quitting = false;
  // A page can refuse to be closed ("Leave site?"): YouTube Music does while it plays, which
  // silently cancelled quitting and left it playing in the background. So these hidden
  // windows are destroyed outright (no asking) when Soranix quits.
  app.on('before-quit', () => {
    quitting = true;
    try { for (const w of [ytm]) if (w && !w.isDestroyed()) w.destroy(); } catch {}
  });
  const YTM_URL = 'https://music.youtube.com/';
  const YTM_BRIDGE = fs.readFileSync(path.join(ROOT, 'ytm-bridge.js'), 'utf8');
  const YTM_CALLS = new Set(['hello', 'state', 'play', 'pause', 'seek', 'vol', 'next', 'prev', 'load', 'search', 'liked', 'playlists', 'playlist', 'frame', 'videoFor', 'songFor', 'account', 'find', 'album', 'artist', 'home', 'shelfMore', 'history', 'cue', 'like', 'unlike', 'addToPlaylist', 'song', 'page']);
  function ytmWindow() {
    if (ytm && !ytm.isDestroyed()) return ytm;
    const ses = session.fromPartition('persist:ytm');
    ytm = new BrowserWindow({
      width: 1100, height: 760, show: false, title: 'Soranix - YouTube Music', icon: ICON, autoHideMenuBar: true,
      webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
    });
    ytm.on('close', e => { if (!quitting) { e.preventDefault(); ytm.hide(); } }); // closing just hides it
    ytm.webContents.on('will-prevent-unload', e => e.preventDefault()); // never "Leave site?"
    ytm.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
    // signed in: Google sends the window back to YouTube Music; hide it again and tell the player
    ytm.webContents.on('did-navigate', (_e, url) => {
      if (ytmLoggingIn && url.startsWith(YTM_URL)) { ytmLoggingIn = false; ytm.hide(); if (win && !win.isDestroyed()) win.webContents.send('ytm-event', 'login-done'); }
    });
    eqWatch(ytm.webContents); // the equalizer goes in with every page it loads
    ytm.loadURL(YTM_URL);
    return ytm;
  }
  // Lyrics from Limusic's lyrics service (lyrics.limusic.app), filed by YouTube video id, timed
  // to the exact upload. Used in YouTube Music mode only; asked from here because the service
  // doesn't answer web pages directly.
  // Smart lyrics' second free source: NetEase Cloud Music's public search and lyrics answers (no
  // key, no account; what most free lyric apps use). Only the song and artist words are sent.
  // search: up to 10 songs (id, name, artists, album, length); lyric: the LRC text of one song.
  const NE_H = { 'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`, Referer: 'https://music.163.com/' };
  trustedHandle('netease-lyrics', async (_e, fn, arg) => {
    try {
      if (fn === 'search') {
        const q = String(arg || '').slice(0, 200).trim(); if (!q) return [];
        const r = await fetch('https://music.163.com/api/search/get?' + new URLSearchParams({ s: q, type: 1, limit: 10 }), { headers: NE_H });
        const j = await r.json();
        return (j.result?.songs || []).map(x => ({ id: x.id, name: String(x.name || ''), artists: (x.artists || []).map(a => String(a.name || '')), album: String(x.album?.name || ''), dur: +x.duration || 0 }));
      }
      if (fn === 'lyric') {
        if (!/^\d{1,15}$/.test(String(arg))) return null;
        const r = await fetch(`https://music.163.com/api/song/lyric?id=${arg}&lv=1&kv=1&tv=-1`, { headers: NE_H });
        const j = await r.json();
        return { lrc: String(j.lrc?.lyric || ''), pure: !!j.pureMusic || !!j.nolyric };
      }
    } catch (e) { return { error: e.message }; }
    return null;
  });
  trustedHandle('limusic-lyrics', async (_e, id) => {
    if (!/^[\w-]{11}$/.test(String(id))) return null;
    try {
      const r = await fetch(`https://lyrics.limusic.app/v1/lyrics/${id}`, {
        headers: { 'User-Agent': 'Soranix (https://github.com/mixooo/Soranix)' }, signal: AbortSignal.timeout(4000),
      });
      if (r.status === 404) return { none: true };
      if (!r.ok) return null;
      const j = await r.json();
      return { origin: String(j.origin || ''), lines: (j.lines || []).map(l => ({ t: Math.max(0, +l.time_ms || 0), end: +l.end_time_ms || 0, text: String(l.text || '') })) };
    } catch { return null; }
  });
  trustedHandle('ytm', async (_e, fn, args) => {
    if (fn === 'stop') { if (ytm && !ytm.isDestroyed()) ytm.destroy(); ytm = null; return true; }
    const w = ytmWindow();
    if (fn === 'login') {
      ytmLoggingIn = true;
      w.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=' +
        encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=' + encodeURIComponent(YTM_URL)));
      w.show(); w.focus();
      return true;
    }
    if (fn === 'show') { w.show(); w.focus(); return true; }
    // log out: everything the YouTube Music window keeps (its Google sign-in included) is cleared
    if (fn === 'logout') { await w.webContents.session.clearStorageData(); w.loadURL(YTM_URL); return true; }
    if (!YTM_CALLS.has(fn)) throw new Error('unknown YouTube Music call');
    if (w.webContents.isLoading() || !w.webContents.getURL().startsWith(YTM_URL)) {
      await new Promise(res => { const t = setTimeout(res, 20000); w.webContents.once('did-finish-load', () => { clearTimeout(t); res(); }); });
    }
    if (new URL(w.webContents.getURL()).origin !== new URL(YTM_URL).origin) throw new Error('Untrusted YouTube Music page');
    await w.webContents.executeJavaScript(YTM_BRIDGE);
    return w.webContents.executeJavaScript(`window.__sx.${fn}(...${JSON.stringify(Array.isArray(args) ? args : [])})`);
  });

  // Internal Spotify session interception is not allowed in the hardened build.
  trustedHandle('spw', async (_e, fn) => {
    if (fn === 'status') return { signedIn: false };
    if (fn === 'stop' || fn === 'hide') return true;
    throw new Error('Internal Spotify web integration disabled pending supported OAuth replacement');
  });

  // SoundCloud private API and browser-token integration quarantined pending supported OAuth.
  const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`;
  trustedHandle('sc', async (_e, fn) => {
    if (fn === 'logout') { await session.fromPartition('persist:sc').clearStorageData(); return true; }
    if (['stop','hide','warm'].includes(fn)) return true;
    throw new Error('SoundCloud integration disabled pending security review');
  });
  // ---- Skins: classic Winamp 2 skins (.wsz files) in the Skins folder (%APPDATA%/Soranix/Skins).
  // list / read(name) -> bytes / add(name, bytes) / remove(name) / folder (opens it)
  const SKIN_DIR = path.join(app.getPath('userData'), 'Skins');
  const skinName = n => { const b = path.basename(String(n || '')); if (!/\.(wsz|zip)$/i.test(b)) throw new Error('not a skin file'); return b; };
  trustedHandle('skins', async (_e, fn, name, bytes) => {
    fs.mkdirSync(SKIN_DIR, { recursive: true });
    if (fn === 'list') return fs.readdirSync(SKIN_DIR).filter(f => /\.(wsz|zip)$/i.test(f)).sort((a, b) => a.localeCompare(b));
    if (fn === 'read') return fs.readFileSync(path.join(SKIN_DIR, skinName(name)));
    if (fn === 'add') {
      const b = Buffer.from(bytes);
      if (b.length < 4 || b.length > 20e6 || b.readUInt32LE(0) !== 0x04034b50) throw new Error('not a skin file (a .wsz is a ZIP)');
      fs.writeFileSync(path.join(SKIN_DIR, skinName(name)), b); return skinName(name);
    }
    if (fn === 'remove') { fs.rmSync(path.join(SKIN_DIR, skinName(name)), { force: true }); return true; }
    if (fn === 'folder') { shell.openPath(SKIN_DIR); return true; }
    throw new Error('unknown skins call');
  });

  // ---- Links: play a Spotify / YouTube Music / SoundCloud link in Soranix
  // short links (spotify.link, on.soundcloud.com) are followed to the real page (one request)
  trustedHandle('resolve-link', async (_e, url) => {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^(spotify\.link|spotify\.app\.link|on\.soundcloud\.com)$/i.test(u.hostname)) throw new Error('not a secure short link');
    const r = await fetch(u.href, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'user-agent': CHROME_UA } });
    if (r.status >= 300 && r.status < 400) { const dest = new URL(r.headers.get('location') || '', u); if (dest.protocol !== 'https:' || !['open.spotify.com','soundcloud.com','www.soundcloud.com'].includes(dest.hostname) || dest.username || dest.password || dest.port) throw new Error('Untrusted redirect'); return dest.href; }
    let to = r.url;
    if (/spotify\.(app\.)?link$/i.test(new URL(to).hostname)) to = ((await r.text()).match(/https:\/\/open\.spotify\.com\/[^"'\s<>\\?]+/) || [])[0] || to;
    return to;
  });
  // Search lyrics > Upload lyrics: lyrics go to LRCLIB (lrclib.net), which takes anonymous
  // uploads after a small proof of work (find a number that makes SHA-256(prefix + number) fall
  // under the target: about 16 million tries). It's solved on a few worker threads so Soranix
  // keeps running, then the lyrics are sent once with the answer. Sent from here, not the page,
  // because LRCLIB's upload isn't open to web pages (CORS).
  const LRCLIB_UA = 'Soranix (https://github.com/mixooo/Soranix)';
  const solveLrclib = (prefix, targetHex) => new Promise((resolve, reject) => {
    const { Worker } = require('worker_threads');
    const n = Math.max(1, Math.min(8, require('os').cpus().length - 1));
    const code = `const { parentPort, workerData: w } = require('worker_threads'); const crypto = require('crypto');
      const target = Buffer.from(w.target, 'hex'), base = crypto.createHash('sha256').update(w.prefix);
      for (let nonce = w.start; ; nonce += w.step) {
        const h = base.copy().update(String(nonce)).digest();
        let ok = true;
        for (let i = 0; i < h.length; i++) { if (h[i] > target[i]) { ok = false; break; } if (h[i] < target[i]) break; }
        if (ok) { parentPort.postMessage(nonce); break; }
      }`;
    const ws = []; let done = false;
    const finish = (err, v) => { if (done) return; done = true; clearTimeout(timer); ws.forEach(w => w.terminate()); err ? reject(err) : resolve(v); };
    const timer = setTimeout(() => finish(new Error("LRCLIB's check took too long")), 180000);
    for (let i = 0; i < n; i++) {
      const w = new Worker(code, { eval: true, workerData: { prefix, target: targetHex, start: i, step: n } });
      w.on('message', v => finish(null, String(v))); w.on('error', e => finish(e)); ws.push(w);
    }
  });
  trustedHandle('lrclib-publish', async (_e, d) => {
    const s = v => String(v ?? '').trim();
    const body = { trackName: s(d?.trackName), artistName: s(d?.artistName), albumName: s(d?.albumName), duration: Math.round(+d?.duration || 0) };
    if (!body.trackName || !body.artistName || !body.albumName || !(body.duration > 0)) throw new Error('song, artist, album and length are needed');
    if (s(d?.plainLyrics)) body.plainLyrics = s(d.plainLyrics);
    if (s(d?.syncedLyrics)) body.syncedLyrics = s(d.syncedLyrics);
    // (no lyrics at all would mark the song as instrumental on LRCLIB: not from here)
    if (!body.plainLyrics && !body.syncedLyrics) throw new Error('there are no lyrics to upload');
    const cr = await fetch('https://lrclib.net/api/request-challenge', { method: 'POST', headers: { 'user-agent': LRCLIB_UA } });
    if (!cr.ok) throw new Error('LRCLIB answered ' + cr.status);
    const ch = await cr.json();
    if (!/^[\w-]+$/.test(ch?.prefix || '') || !/^[0-9a-f]{64}$/i.test(ch?.target || '')) throw new Error('LRCLIB sent an unexpected check');
    const nonce = await solveLrclib(ch.prefix, ch.target);
    const r = await fetch('https://lrclib.net/api/publish', {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'user-agent': LRCLIB_UA, 'content-type': 'application/json', 'x-publish-token': ch.prefix + ':' + nonce },
    });
    if (r.ok) return { ok: true };
    const j = await r.json().catch(() => ({}));
    throw new Error(j.message || 'LRCLIB answered ' + r.status);
  });
  // the link Soranix was started with (asked for once, when the player is ready)
  trustedHandle('start-link', () => { const l = startLink; startLink = ''; return l; });
  // Hardened fork: never monitor the system clipboard.
  trustedHandle('link-watch', () => false);
  trustedHandle('link-notify', () => false);
  // Do not change system-wide protocol registrations.
  trustedHandle('spotify-links', async () => ({ on: false, error: 'Protocol takeover disabled' }));

  trustedHandle('scapi', async (_e, fn) => {
    if (fn === 'signedIn') return false;
    throw new Error('SoundCloud private API disabled pending supported OAuth');
  });

  // ---------------------------------------------------------------- Discord activity
  // "Listening to YouTube Music / SoundCloud / Spotify" on your Discord profile: Soranix talks to
  // the Discord app on this PC the way games do (its local connection, nothing over the internet
  // from here). The title is the name of the Discord application whose id the page sends (one per
  // service, made by you in Discord's Developer Portal); the song, artist, cover and progress bar
  // come from the player. Only the song shown is sent, to Discord.
  const net = require('net');
  const DC = { sock: null, appId: '', ready: false };
  const dcFrame = (op, obj) => { const j = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(8); h.writeInt32LE(op, 0); h.writeInt32LE(j.length, 4); return Buffer.concat([h, j]); };
  const dcPipe = i => (IS_WIN ? `\\\\?\\pipe\\discord-ipc-${i}` : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp', `discord-ipc-${i}`));
  function dcClose() { try { DC.sock?.destroy(); } catch {} DC.sock = null; DC.ready = false; DC.appId = ''; }
  async function dcConnect(appId) {
    if (DC.sock && DC.ready && DC.appId === appId) return true;
    dcClose();
    let sock = null;
    for (let i = 0; i < 10 && !sock; i++) {
      sock = await new Promise(res => { const s = net.createConnection(dcPipe(i), () => res(s)); s.once('error', () => res(null)); });
    }
    if (!sock) return false;   // Discord isn't running
    DC.sock = sock; DC.appId = appId;
    return new Promise(res => {
      let buf = Buffer.alloc(0), done = false;
      const end = v => { if (!done) { done = true; res(v); } };
      sock.on('data', d => {
        if (buf.length + d.length > 1024 * 1024) { sClose(); return; }
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 8) {
          const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
          if (len < 0 || len > 1024 * 1024 - 8) { sClose(); return; }
          if (buf.length < 8 + len) break;
          let msg = null; try { msg = JSON.parse(buf.subarray(8, 8 + len).toString()); } catch {}
          buf = buf.subarray(8 + len);
          if (op === 1 && msg?.evt === 'READY') { DC.ready = true; end(true); }
          else if (op === 2) { if (DC.sock === sock) dcClose(); end(false); }          // closed (an unknown app id, say)
          else if (op === 3) sock.write(dcFrame(4, msg));                              // ping -> pong
        }
      });
      const sClose = () => { sock.destroy(); if (DC.sock === sock) dcClose(); end(false); };
      sock.on('error', () => { if (DC.sock === sock) dcClose(); end(false); });
      sock.on('close', () => { if (DC.sock === sock) dcClose(); end(false); });
      sock.write(dcFrame(0, { v: 1, client_id: appId }));
      setTimeout(() => { if (!done) sClose(); }, 5000);
    });
  }
  trustedHandle('discord', async (_e, appId, activity) => {
    // off: the activity is taken away (closing the connection clears it too)
    if (!appId) { if (DC.sock && DC.ready) { try { DC.sock.write(dcFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: String(Date.now()) })); } catch {} } setTimeout(dcClose, 300); return 'off'; }
    if (!/^\d{15,22}$/.test(String(appId))) return 'bad-id';
    if (!(await dcConnect(String(appId)))) return DC.sock ? 'refused' : 'no-discord';
    try { DC.sock.write(dcFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || null }, nonce: String(Date.now()) })); }
    catch { dcClose(); return 'no-discord'; }
    return 'ok';
  });

  // ---------------------------------------------------------------- Last.fm
  // Scrobbling: the songs you play (any service) are added to your Last.fm profile. Last.fm's
  // desktop sign-in: a token, which you allow on last.fm in your browser, becomes a session key
  // (kept by the page with the API key). Every call is signed with the API secret (md5 of the
  // sorted parameters, as Last.fm asks). Only song, artist, album, length and time are sent.
  const LFM_API = 'https://ws.audioscrobbler.com/2.0/';
  trustedHandle('lastfm', async (_e, fn, a = {}) => {
    const key = String(a.key || '').trim(), secret = String(a.secret || '').trim();
    if (!/^[0-9a-f]{32}$/i.test(key) || !/^[0-9a-f]{32}$/i.test(secret)) return { error: 'bad-key' };
    const call = async (method, params, post) => {
      const p = { ...params, method, api_key: key };
      for (const k of Object.keys(p)) if (p[k] === undefined || p[k] === null || p[k] === '') delete p[k]; else p[k] = String(p[k]);
      p.api_sig = require('crypto').createHash('md5').update(Object.keys(p).sort().map(k => k + p[k]).join('') + secret, 'utf8').digest('hex');
      p.format = 'json';   // (not part of the signature)
      const body = new URLSearchParams(p);
      const r = await fetch(post ? LFM_API : LFM_API + '?' + body, post
        ? { method: 'POST', body, headers: { 'User-Agent': 'Soranix/' + app.getVersion() } }
        : { headers: { 'User-Agent': 'Soranix/' + app.getVersion() } });
      const j = await r.json().catch(() => null);
      if (!j) return { error: 'net', message: 'HTTP ' + r.status };
      return j.error ? { error: j.error, message: j.message || '' } : j;
    };
    try {
      if (fn === 'start') {
        const j = await call('auth.getToken', {}, false);
        if (j.error) return j;
        openLink(`https://www.last.fm/api/auth/?api_key=${key}&token=${encodeURIComponent(j.token)}`);
        return { token: j.token };
      }
      if (fn === 'finish') {
        const j = await call('auth.getSession', { token: a.token }, false);
        return j.error ? j : { sk: j.session?.key, user: j.session?.name };
      }
      const sk = String(a.sk || '');
      if (fn === 'nowplaying') {
        const s = a.song || {};
        return await call('track.updateNowPlaying', { sk, artist: s.artist, track: s.track, album: s.album, duration: s.dur ? Math.round(s.dur / 1000) : '' }, true);
      }
      if (fn === 'scrobble') {
        const p = { sk };
        (a.items || []).slice(0, 50).forEach((s, i) => Object.assign(p, {
          [`artist[${i}]`]: s.artist, [`track[${i}]`]: s.track, [`album[${i}]`]: s.album,
          [`timestamp[${i}]`]: s.timestamp, [`duration[${i}]`]: s.dur ? Math.round(s.dur / 1000) : '' }));
        return await call('track.scrobble', p, true);
      }
      return { error: 'unknown' };
    } catch (e) { return { error: 'net', message: e.message }; }
  });

  // ---------------------------------------------------------------- playlists made by others
  // Spotify's Web API lists the songs only of playlists you made or collaborate on. Playlists made
  // by someone else (or by Spotify) are read from Spotify's public embed player page instead (the
  // widget websites show), which lists up to 100 songs. No Web API request, no login sent.
  trustedHandle('spotify-embed', async (_e, id) => {
    if (!/^[A-Za-z0-9]{22}$/.test(String(id))) return { error: 'bad-id' };
    try {
      const ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`;
      const r = await fetch('https://open.spotify.com/embed/playlist/' + id, { headers: { 'User-Agent': ua, 'Accept-Language': 'en' } });
      if (!r.ok) return { error: 'HTTP ' + r.status };
      const m = /<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s.exec(await r.text());
      const e = m && JSON.parse(m[1]).props?.pageProps?.state?.data?.entity;
      if (!Array.isArray(e?.trackList)) return { error: 'none' };
      return {
        name: e.name || '', owner: e.subtitle || '', img: e.coverArt?.sources?.[0]?.url || '',
        tracks: e.trackList.filter(t => t && t.entityType === 'track' && /^spotify:track:[A-Za-z0-9]{22}$/.test(t.uri))
          .map(t => ({ uri: t.uri, name: String(t.title || ''), artist: String(t.subtitle || ''), dur: +t.duration || 0, playable: t.isPlayable !== false })),
      };
    } catch (err) { return { error: err.message }; }
  });

  // Hardened fork: no upstream update downloads or installation.
  trustedHandle('app-version', () => app.getVersion());
  trustedOn('update-check', () => {
    if (win && !win.isDestroyed()) win.webContents.send('update', { state: 'error', message: 'Automatic updates are disabled in this fork.' });
  });
  trustedOn('update-install', () => {});
  trustedHandle('update-progress', () => null);

  // The page reports where the player is (main + EQ + playlist). Keep the main window under
  // it and refresh the picture Alt-Tab shows. While a window is being dragged the picture is
  // cleared, so no ghost of the old position shows through.
  let player = null, dragging = false, shotTimer = 0, lastShot = '';
  // while dragging: make the picture window fully see-through, so it never shows a stale or
  // empty picture behind the moving player (it comes back with a fresh picture afterwards)
  const blank = () => { try { host.setOpacity(0); } catch {} host.webContents.executeJavaScript("document.getElementById('i').classList.remove('on')").catch(() => {}); };
  let snapping = false;
  const snap = async () => {
    if (snapping || !player || dragging || visualizerFullscreen || !layerVisible()) return;
    snapping = true;
    try {
      const img = await win.webContents.capturePage({ x: Math.round(player.x), y: Math.round(player.y), width: Math.round(player.w), height: Math.round(player.h) });
      if (img.isEmpty()) return;
      const url = img.toDataURL();
      if (url === lastShot) return;
      lastShot = url;
      await host.webContents.executeJavaScript(`document.getElementById('i').src=${JSON.stringify(url)}`);
      try { host.setOpacity(1); } catch {}
    } catch {} finally { snapping = false; }
  };
  trustedOn('player-rect', (_e, r) => {
    if (!r || !host || host.isDestroyed()) return;
    if (!['x','y','w','h'].every(k => Number.isFinite(r[k]) && Math.abs(r[k]) <= 65536) || r.w < 1 || r.h < 1) return;
    player = r;
    const ob = win.getBounds();
    const b = { x: Math.round(ob.x + r.x), y: Math.round(ob.y + r.y), width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)) };
    if (!host.isMinimized()) host.setBounds(b);
    if (r.dragging && !dragging) { lastShot = ''; blank(); }
    dragging = !!r.dragging;
    clearTimeout(shotTimer);
    if (!dragging) shotTimer = setTimeout(snap, 250);
  });
  setInterval(snap, 8000); // keeps the picture fresh without costly constant captures
  setInterval(() => { if (Date.now() < PREVIEW.until) snap(); }, 66); // live while a preview can show

  const fit = () => {
    if (!win || win.isDestroyed()) return;
    const sp = span();
    win.setBounds(sp.bounds);
    if (shapeKey) setShape(shapeRects, true);
    win.webContents.send('displays', sp.displays);
  };
  let fitTimer = 0;
  const fitSoon = () => {
    clearTimeout(fitTimer);
    if (visualizerFullscreen) fit();
    else fitTimer = setTimeout(fit, 300);
  };
  screen.on('display-metrics-changed', fitSoon);
  screen.on('display-added', fitSoon);
  screen.on('display-removed', fitSoon);
  trustedHandle('get-displays', () => span().displays);
  win.webContents.on('did-finish-load', fit);

  // sound (Chromium's audio service) and Spotify's decryption (the Widevine CDM) get an
  // above-normal priority, so the music keeps flowing smoothly while other apps work hard
  const os = require('os');
  const boosted = new Set();
  const boost = () => {
    for (const m of app.getAppMetrics()) {
      const name = String(m.serviceName || m.name || '');
      if (boosted.has(m.pid) || !(m.type === 'Utility' && /audio|cdm|media/i.test(name))) continue;
      try { os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); boosted.add(m.pid); } catch {}
    }
  };
  setInterval(boost, 5000);

  win.loadURL(ORIGIN + '/');
});
