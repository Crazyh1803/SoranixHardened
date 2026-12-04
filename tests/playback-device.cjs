'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
const code=source.slice(source.indexOf('async function recoverSpotifyDevice('),source.indexOf('/* The playlist window is the source of truth'));
function setup(api){const ctx={S:{player:{},deviceId:'test-device',stopped:true},api,ready:()=>true,sleep:async()=>{},showMsg:()=>{},libStatus:t=>ctx.error=t};vm.createContext(ctx);vm.runInContext(code+'\nthis.play=playBody;',ctx);return ctx;}
(async()=>{
  let calls=[];let ctx=setup(async(p,o)=>{calls.push([p,o]);});await ctx.play({uris:['test']});assert.equal(calls.length,1);assert.equal(ctx.S.stopped,false);
  calls=[];let starts=0;ctx=setup(async(p,o)=>{calls.push([p,o]);if(p.includes('/play?')&&starts++===0)throw Object.assign(Error('Device not found'),{status:404});if(p.endsWith('/devices'))return {devices:[{id:'test-device',is_restricted:false}]};});await ctx.play({uris:['test']});assert.equal(starts,2);assert.equal(calls[2][0],'/me/player');assert.equal(calls[2][1].body.device_ids[0],'test-device');assert.equal(ctx.S.stopped,false);
  let probes=0;ctx=setup(async p=>{if(p.endsWith('/devices')){probes++;return {devices:[]};}throw Object.assign(Error('Device not found'),{status:404});});await ctx.play({});assert.equal(probes,4);assert.match(ctx.error,/not registered/);assert(ctx.S.stopped);
  calls=[];ctx=setup(async p=>{calls.push(p);throw Object.assign(Error('Track not found'),{status:404});});await ctx.play({});assert.equal(calls.length,1);
  calls=[];ctx=setup(async p=>{calls.push(p);throw Object.assign(Error('Server error'),{status:500});});await ctx.play({});assert.equal(calls.length,1);
  calls=[];ctx=setup(async p=>{calls.push(p);if(p.endsWith('/devices')){ctx.S.player={};return {devices:[{id:'test-device'}]};}throw Object.assign(Error('Device not found'),{status:404});});await ctx.play({});assert.equal(calls.length,2);assert(!ctx.error);
  console.log('Device registration/transfer recovery, bounded retry, stale cancellation and non-device errors passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
