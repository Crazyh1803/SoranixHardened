'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root,f),'utf8');
for (const f of fs.readdirSync(root).filter(x=>x.endsWith('.js'))) {
  const r = spawnSync(process.execPath,['--check',path.join(root,f)],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr || 'Syntax check failed: '+f);
}
for (const f of ['helpers/clip.exe','helpers/balance.exe','spw-preload.js','ytm-preload.js','.github/workflows/build-mac-linux.yml']) assert(!fs.existsSync(path.join(root,f)), 'Unexpected legacy file: '+f);
const main=read('main.js'),preload=read('preload.js'),renderer=read('app.js'),build=read('build.js');
assert.match(main,/e\.senderFrame === win\.webContents\.mainFrame/);
assert.match(main,/isLocal\(e\.senderFrame\.url\)/);
assert.equal((main.match(/ipcMain\.handle\(/g)||[]).length,1);
assert.equal((main.match(/ipcMain\.on\(/g)||[]).length,1);
assert.match(preload,/if \(OURS && process\.isMainFrame\) contextBridge/);
assert.match(main,/setPermissionCheckHandler\(\(\) => false\)/);
assert.match(main,/setDisplayMediaRequestHandler\(\(_request, callback\) => callback\(\{\}\)\)/);
assert.match(renderer,/let sessionToken = null/);
assert.match(renderer,/target\.origin !== 'https:\/\/api\.spotify\.com'/);
for(const banned of ['clip.exe','balance.exe','msiexec','isOurServer','remote-debugging-port','spw-preload.js','ytm-preload.js']) assert(!main.includes(banned), 'Unexpected legacy mechanism: '+banned);
assert(!/clip\.exe|balance\.exe|spw-preload\.js|ytm-preload\.js/.test(build));
console.log('Static security regression checks passed. This is NOT a malware scan or runtime security certification.');
