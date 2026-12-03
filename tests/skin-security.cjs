'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const source = fs.readFileSync(require('node:path').join(__dirname, '../skin.js'), 'utf8').split('const skinText')[0];
const ctx = { ArrayBuffer, DataView, Uint8Array, TextDecoder, Blob, DecompressionStream };
vm.createContext(ctx);
vm.runInContext(source + '\nthis.unzipSkin = unzipSkin;', ctx);
function zip(name, bytes, declared = bytes.length, method = 0) {
  const filename = Buffer.from(name), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(declared, 22); local.writeUInt16LE(filename.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt32LE(bytes.length, 20); central.writeUInt32LE(declared, 24); central.writeUInt16LE(filename.length, 28);
  local.writeUInt16LE(method, 8); central.writeUInt16LE(method, 10);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + filename.length, 12); end.writeUInt32LE(local.length + filename.length + bytes.length, 16);
  const b = Buffer.concat([local,filename,bytes,central,filename,end]);
  return b.buffer.slice(b.byteOffset,b.byteOffset+b.length);
}
(async () => {
  const files = await ctx.unzipSkin(zip('main.bmp', Buffer.from('test')));
  assert.equal(Buffer.from(files['main.bmp']).toString(), 'test');
  assert.equal(Object.getPrototypeOf(files), null);
  await assert.rejects(() => ctx.unzipSkin(new ArrayBuffer(2)), /invalid skin size/);
  await assert.rejects(() => ctx.unzipSkin(zip('main.bmp', Buffer.from('x'), 17e6)), /expansion limit/);
  await assert.rejects(() => ctx.unzipSkin(zip('main.bmp', Buffer.from('x'), 2)), /size mismatch/);
  const {deflateRawSync} = require('node:zlib');
  const compressed = deflateRawSync(Buffer.alloc(100000, 42));
  assert.equal((await ctx.unzipSkin(zip('main.bmp', compressed, 100000, 8)))['main.bmp'].length, 100000);
  const bomb = deflateRawSync(Buffer.alloc(17000000));
  await assert.rejects(() => ctx.unzipSkin(zip('main.bmp', bomb, 1000000, 8)), /expansion limit/);
  const skipped = await ctx.unzipSkin(zip('payload.js', Buffer.from('evil')));
  assert.equal(Object.keys(skipped).length, 0);
  const truncated = zip('main.bmp',Buffer.from('x')); new DataView(truncated).setUint32(truncated.byteLength-6, 0xffffffff, true);
  await assert.rejects(() => ctx.unzipSkin(truncated), /truncated/);
  console.log('Skin parser: valid archive, short input, expansion cap, size mismatch, unsupported files and invalid offsets passed.');
})().catch(e => { console.error(e); process.exitCode = 1; });
