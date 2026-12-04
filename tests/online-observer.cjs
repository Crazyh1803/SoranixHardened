'use strict';
// Test-only entry point: hostname counts, never request paths, headers or tokens.
const { app, components, BrowserWindow } = require('electron');
const fs = require('node:fs');
if (!fs.existsSync('C:\\SoranixInput\\input-manifest.json') || !fs.existsSync('C:\\SoranixResults\\network-policy-ready.txt')) {app.exit(2);return;}
const hosts = Object.create(null);
const diagnostics={commands:[],licenseResponses:[],networkErrors:[],sdkErrors:[]};
const append=(list,value)=>{list.push(value);if(list.length>40)list.shift();};
const classify=message=>/drm|license|widevine|key.?system|encrypted|cdm/i.test(message)?'drm-or-license':/network|fetch|connection|HTTP/i.test(message)?'network':/account|premium|permission|not.allowed|authoriz/i.test(message)?'authorization-or-policy':'unclassified';
app.on('web-contents-created',(_event,wc)=>wc.on('console-message',(...args)=>{
  const message=typeof args[1]==='object'?args[1]?.message:args[2];
  if(typeof message==='string'&&message.startsWith('[sdk] playback_error'))append(diagnostics.sdkErrors,{at:Date.now(),classification:classify(message)});
}));
function record(value, layer) {
  try {const u=new URL(String(value));if(!['http:','https:','wss:'].includes(u.protocol))return;const key=layer+':'+u.protocol+'//'+u.hostname;if(!(key in hosts)&&Object.keys(hosts).length>=256)return;hosts[key]=(hosts[key]||0)+1;} catch {}
}
app.on('session-created', ses => {
  ses.webRequest.onBeforeRequest((details, callback) => {
    record(details.url,'chromium');
    const u=new URL(details.url);
    if(u.hostname==='api.spotify.com'&&/^\/v1\/me\/player\/(play|next|previous|pause|seek)$/.test(u.pathname))append(diagnostics.commands,{at:Date.now(),command:u.pathname.split('/').pop()});
    callback({cancel:u.protocol==='http:' && !(u.hostname==='127.0.0.1' && u.port==='8888')});
  });
  ses.webRequest.onCompleted(details=>{
    const u=new URL(details.url);if(/license|widevine/i.test(u.pathname))append(diagnostics.licenseResponses,{at:Date.now(),host:u.hostname,status:details.statusCode});
  });
  ses.webRequest.onErrorOccurred(details=>{
    const u=new URL(details.url);append(diagnostics.networkErrors,{at:Date.now(),host:u.hostname,error:/^net::[A-Z_0-9]+$/.test(details.error)?details.error:'network-error'});
  });
});
const fetchOriginal=globalThis.fetch;
globalThis.fetch=async function(url,...args){record(url?.url||url,'node');const response=await fetchOriginal.call(this,url,...args);record(response.url,'node-response');return response;};
const flush=()=>{
  fs.writeFileSync('C:\\SoranixResults\\network-hosts.json',JSON.stringify({hosts,notice:'Hostname counts only. Native Widevine/component traffic is not fully covered by this observer.'},null,2));
  fs.writeFileSync('C:\\SoranixResults\\playback-diagnostics.json',JSON.stringify(diagnostics,null,2));
};
setInterval(flush,2000).unref();app.on('before-quit',flush);
app.whenReady().then(()=>{
  const snapshot=()=>{try{fs.writeFileSync('C:\\SoranixResults\\components-status.json',JSON.stringify(components.status(),null,2));}catch{}};
  snapshot();setInterval(snapshot,5000).unref();
  let reading=false;
  setInterval(async()=>{
    if(reading)return;
    const win=BrowserWindow.getAllWindows().find(w=>{try{return new URL(w.webContents.getURL()).origin==='http://127.0.0.1:8888';}catch{return false;}});
    if(!win)return;reading=true;
    try {
      const state=await win.webContents.executeJavaScript(`(()=>{
        const probe=window.__sxPlaybackProbe??={player:null,events:[],uri:null,ordinal:0};
        if(typeof S!=='undefined'&&S.player&&probe.player!==S.player){
          probe.player=S.player;
          S.player.addListener('player_state_changed',s=>{
            if(!s)return;const uri=s.track_window?.current_track?.uri;
            if(uri!==probe.uri){probe.uri=uri;probe.ordinal++;}
            probe.events.push({at:Date.now(),track:probe.ordinal,position:s.position,duration:s.duration,paused:s.paused});
            if(probe.events.length>40)probe.events.shift();
          });
        }
        return {connected:typeof S!=='undefined'&&!!S.me,deviceReady:typeof S!=='undefined'&&!!S.deviceId,playing:typeof S!=='undefined'&&!S.paused&&!!S.track,fault:typeof S!=='undefined'&&!!S.playbackFault,events:probe.events};
      })()`);
      fs.writeFileSync('C:\\SoranixResults\\playback-status.json',JSON.stringify(state));
    }catch{}finally{reading=false;}
  },250).unref();
});
require('../main.js');
