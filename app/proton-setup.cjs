'use strict';
const {BrowserWindow,session} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

const downloads = ['https://account.proton.me/vpn/downloads','https://account.protonvpn.com/downloads'];
const accountOrigins = new Set(downloads.map(url=>new URL(url).origin));
const retryable = new Set([
  'ERR_CONNECTION_RESET','ERR_CONNECTION_CLOSED','ERR_CONNECTION_REFUSED',
  'ERR_NAME_NOT_RESOLVED','ERR_TIMED_OUT','ERR_CONNECTION_TIMED_OUT','ERR_ADDRESS_UNREACHABLE'
]);
const limit = 32768;
function isAccount(url, blob = false) {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || (blob && u.protocol === 'blob:')) &&
      !u.username && !u.password && accountOrigins.has(u.origin);
  } catch { return false; }
}

// A filename and a top-level tab URL alone do not identify a download's initiator.
function isProfileDownload(item, contents, frame) {
  try {
    const from = item.getInitiatorOrigin();
    if (!isAccount(from) || new URL(contents.getURL()).origin !== from ||
        (frame && frame !== contents.mainFrame)) return false;
    const url = item.getURL();
    return isAccount(url,true) && item.getURLChain().every(link => isAccount(link,true)) &&
      /\.conf$/i.test(item.getFilename()) && item.getTotalBytes() <= limit;
  } catch { return false; }
}

// Clean up partial files left by a crash. Never search the user's Downloads folder.
function clearPending(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if (entry.isFile() && /^proton-[a-f0-9-]{36}\.pending(?:\.crdownload)?$/.test(entry.name)) {
      fs.unlinkSync(path.join(dir,entry.name));
    }
  }
}

function openProtonSetup({code,dir,parent,onFinish}) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  clearPending(dir);
  const id = randomUUID();
  const target = path.join(dir,'proton-'+id+'.pending');
  // Never attach the setup listener to the general browser session. No preload,
  // credential extraction, browser history, or long-lived Proton login cookies.
  const isolated = session.fromPartition('nour-setup-'+id,{cache:false});
  isolated.setPermissionRequestHandler((_wc,_permission,reply) => reply(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest({urls:['<all_urls>']}, (details,reply) =>
    reply({cancel:details.resourceType === 'mainFrame' && !isAccount(details.url)}));
  const win = new BrowserWindow({
    parent, width:1080,height:825,minWidth:600,minHeight:480,autoHideMenuBar:true,
    title:'Proton VPN · '+code+' · Create and download a WireGuard profile to connect',
    webPreferences:{session:isolated,sandbox:true,contextIsolation:true,nodeIntegration:false}
  });
  win.removeMenu();
  win.on('page-title-updated',event=>event.preventDefault());
  const contents=win.webContents;
  contents.setWindowOpenHandler(()=>({action:'deny'}));
  let blocked=false;
  for (const event of ['will-navigate','will-redirect']) {
    contents.on(event,(e,url,_inPage,main)=>{
      if (main !== false && e.isMainFrame !== false && !isAccount(e.url || url)) {
        blocked=true;
        e.preventDefault();
      }
    });
  }
  let finished=false, active;
  const timeout=setTimeout(()=>finish('Setup timed out. Start Proton setup again.'),20*60*1000);
  timeout.unref();
  function cleanup() {
    for (const name of [target,target+'.crdownload']) fs.rmSync(name,{force:true});
  }
  function finish(error='',profile) {
    if (finished) return;
    finished=true;
    clearTimeout(timeout);
    if (active) { try { active.cancel(); } catch {} }
    if (!win.isDestroyed()) win.destroy();
    isolated.removeListener('will-download',receive);
    void isolated.clearStorageData().catch(()=>{});
    try { cleanup(); }
    catch { error='Could not clear the temporary profile. Restart Nour Browser before retrying.'; }
    onFinish(error,error ? undefined : profile);
  }
  function receive(event,item,source,frame) {
    if (finished || active || source!==contents || !isProfileDownload(item,contents,frame)) {
      event.preventDefault();
      if (!active && !finished) finish('Choose Download for a WireGuard configuration on the Proton account page.');
      return;
    }
    active=item;
    try {
      const name=item.getFilename();
      item.setSavePath(target);
      item.on('updated',()=>{ if (item.getReceivedBytes()>limit) item.cancel(); });
      item.once('done',(_event,state)=>{
        active=undefined;
        if (finished) { try { cleanup(); } catch {} return; }
        try {
          if (state!=='completed' || item.getSavePath()!==target) throw Error();
          const stat=fs.lstatSync(target);
          if (!stat.isFile() || !stat.size || stat.size>limit) throw Error();
          const text=fs.readFileSync(target,'utf8');
          finish('',{name,text});
        } catch { finish('The WireGuard download did not complete. Start setup again.'); }
      });
    } catch {
      event.preventDefault();
      finish('Could not prepare a private download. Retry setup or use Advanced.');
    }
  }
  isolated.on('will-download',receive);
  win.once('closed',()=>finish());
  contents.on('render-process-gone',()=>finish('The Proton window stopped. Start setup again.'));
  // Retry only the initial page load. Never replay a sign-in, follow an
  // untrusted redirect, or relax certificate checks to reach another host.
  async function loadAccount() {
    for (const url of downloads) {
      try {
        await win.loadURL(url);
        return;
      } catch (error) {
        if (finished || win.isDestroyed() || active) return;
        if (blocked) return finish('Proton setup stopped at an unexpected redirect. Use Advanced to import a .conf file.');
        const reason = /^ERR_[A-Z0-9_]{1,60}$/.test(error?.code) ? error.code : 'ERR_FAILED';
        if (reason==='ERR_ABORTED') return; // An in-page navigation can supersede the original load.
        if (url===downloads[0] && retryable.has(reason)) continue;
        return finish('Could not open Proton ('+reason+'). Retry or use Advanced to import a .conf file.');
      }
    }
  }
  void loadAccount();
  return {code,focus(){
    if (!win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  },close:()=>finish()};
}
module.exports={openProtonSetup,clearPending,isProfileDownload};
