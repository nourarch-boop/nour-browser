'use strict';
const {app, BrowserWindow, dialog, ipcMain, nativeTheme, shell} = require('electron');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {fileURLToPath} = require('node:url');
const fs = require('node:fs');
const path = require('node:path');
const page = path.join(__dirname, 'torrents.html');
const executable = path.join(__dirname, 'tools', 'torrent', 'python.exe');
const maxBytes = 16 * 1024 * 1024;
const isMagnet = value => typeof value === 'string' && /^magnet:\?/i.test(value.trim());
const isTorrent = value => typeof value === 'string' && /\.torrent$/i.test(value);

function installTorrents({owner, downloads, vpnOn = () => false}) {
  const panels = new Map();
  let current, stopping = false, lastWebPrompt = 0;
  let folder = app.getPath('downloads');
  const data = path.join(app.getPath('userData'), 'torrent-folder.json');
  try {
    const saved = JSON.parse(fs.readFileSync(data,'utf8'));
    if (typeof saved === 'string' && path.isAbsolute(saved) && !saved.startsWith('\\\\') &&
        fs.statSync(saved).isDirectory()) folder = saved;
  } catch {}

  function focus(panel) {
    if (!panel || panel.win.isDestroyed()) return;
    if (panel.win.isMinimized()) panel.win.restore();
    panel.win.show();
    panel.win.focus();
    current = panel;
  }

  function notify(panel, event) {
    if (panel.loaded && !panel.win.isDestroyed()) panel.win.webContents.send('torrent:update', event);
  }

  // Torrents never use the tab VPN: peers see this PC's normal address. The window says so
  // while the VPN is on, and asks once before the first contact with peers.
  function vpnChanged() {
    const on = vpnOn();
    for (const panel of panels.values()) {
      if (!on) panel.outsideVPN = false;
      notify(panel,{kind:'vpn',on});
    }
  }
  async function mayBypassVPN(panel) {
    if (!vpnOn() || panel.outsideVPN) return true;
    const {response} = await dialog.showMessageBox(panel.win,{
      type:'warning',title:'Torrents · Nour Browser',noLink:true,
      message:'Your VPN does not cover torrents.',
      detail:'If you continue, other people sharing this torrent will see your normal IP address, not the VPN’s.',
      buttons:['Cancel','Continue without VPN'],defaultId:0,cancelId:0
    });
    if (stopping || panel.win.isDestroyed()) return false;
    if (response === 1) panel.outsideVPN = true;
    else notify(panel,{kind:'vpn',on:vpnOn()});
    return response === 1;
  }

  function stop(panel) {
    const worker = panel.worker;
    if (!worker) return;
    panel.worker = null;
    if (worker.stdin.writable) worker.stdin.end('{"action":"cancel"}\n');
    const timeout = setTimeout(() => { if (worker.exitCode === null) worker.kill(); }, 4500);
    timeout.unref();
    worker.once('exit', () => clearTimeout(timeout));
  }

  function fail(panel, message) {
    stop(panel);
    panel.job?.reject(new Error(message));
    panel.job = null;
    panel.phase = 'error';
    notify(panel,{kind:'error',message});
  }

  function cancel(panel) {
    stop(panel);
    panel.job?.reject(new Error('Torrent cancelled.'));
    panel.job = null;
    panel.phase = 'cancelled';
    notify(panel,{kind:'cancelled',folder:panel.output});
  }

  function send(worker, request) {
    if (worker?.stdin.writable) worker.stdin.write(JSON.stringify(request) + '\n');
  }

  function load(panel, request) {
    if (panel.job || stopping || panel.win.isDestroyed()) return;
    stop(panel);
    panel.phase = 'loading';
    panel.output = '';
    panel.meta = null;
    notify(panel,{kind:'loading',magnet:request.action === 'magnet'});
    const child = spawn(executable,['-I','-B','-u','-X','utf8',path.join(__dirname,'torrent-worker.py')],{
      cwd:__dirname,windowsHide:true,stdio:['pipe','pipe','ignore']
    });
    panel.worker = child;
    const aborted = () => {
      if (child === panel.worker) fail(panel,'The torrent engine stopped. Reopen the torrent to try again.');
    };
    child.on('error',aborted);
    child.stdin.on('error',aborted);
    child.once('close',aborted);
    const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
    lines.on('line', line => {
      if (panel.worker !== child) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return fail(panel,'Invalid response from the torrent engine.'); }
      if (msg.kind === 'error') return fail(panel,msg.message);
      if (msg.kind === 'cancelled') return cancel(panel);
      if (msg.kind === 'ready') {
        panel.meta = msg.meta;
        panel.phase = 'ready';
      }
      if (msg.kind === 'started') panel.output = msg.folder;
      if (msg.kind === 'update' && panel.job) {
        panel.phase = msg.phase;
        panel.job.onProgress(msg.received,msg.total);
      }
      if (msg.kind === 'done') {
        panel.worker = null;
        child.stdin.end();
        panel.phase = 'done';
        panel.job?.resolve({path:msg.folder,total:msg.total});
        panel.job = null;
      }
      notify(panel,msg);
    });
    send(child,request);
  }

  function openFile(panel, file) {
    if (panel.job || !isTorrent(file) || !path.isAbsolute(file) || file.startsWith('\\\\'))
      return fail(panel,'Choose a local .torrent file.');
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw new Error();
    } catch { return fail(panel, 'The .torrent file must be readable and no larger than 16 MB.'); }
    load(panel,{action:'file',path:file});
  }

  function present(input) {
    if (stopping || !owner() || owner().isDestroyed()) return;
    if (!input && current && !current.win.isDestroyed()) {
      focus(current);
      return current;
    }
    if (panels.size >= 6) {
      focus(current);
      notify(current,{kind:'notice',message:'Close an unused torrent window before opening another.'});
      return;
    }
    const win = new BrowserWindow({
      title:'Torrents · Nour Browser', icon:path.join(__dirname,'nour-browser.png'),
      width:864, height:750, minWidth:660, minHeight:575, useContentSize:true,
      show:false, titleBarStyle:'hidden', backgroundColor:nativeTheme.shouldUseDarkColors ? '#323232' : '#ffffff',
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,
        preload:path.join(__dirname,'torrent-preload.cjs')}
    });
    win.removeMenu();
    const panel = {win, folder, phase:'empty', pending:input, loaded:false};
    current = panel;
    panels.set(win.webContents,panel);
    const contents = win.webContents;
    contents.setWindowOpenHandler(() => ({action:'deny'}));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-attach-webview',event => event.preventDefault());
    win.on('focus',() => {current = panel;});
    win.on('close',event => {
      if (panel.job && !stopping) {
        event.preventDefault();
        win.hide();
      }
    });
    win.once('closed',() => {
      if (panel.job) cancel(panel);
      else stop(panel);
      panels.delete(contents);
      if (current === panel) current = Array.from(panels.values()).at(-1);
    });
    win.once('ready-to-show',() => focus(panel));
    win.loadFile(page).catch(() => { if (!win.isDestroyed()) win.destroy(); });
    return panel;
  }

  async function pick(panel) {
    const result = await dialog.showOpenDialog(panel.win,{
      title:'Open a torrent',filters:[{name:'BitTorrent files',extensions:['torrent']}],
      properties:['openFile']
    });
    if (!result.canceled && !panel.win.isDestroyed() && !panel.job) openFile(panel,result.filePaths[0]);
  }
  function addFile(file) {
    return present({file});
  }
  function offerMagnet(value,fromPage=false) {
    if (!isMagnet(value)) return false;
    if (fromPage && Date.now() - lastWebPrompt < 2000) return true;
    if (fromPage) lastWebPrompt = Date.now();
    if (value.length <= 16384) present({magnet:value.trim()});
    else present({error:'This magnet link is too long.'});
    return true;
  }
  function openArgument(argv) {
    for (const arg of argv.slice(1)) {
      if (arg === '--torrents') {present();return;}
      if (isMagnet(arg)) {offerMagnet(arg);return;}
      if (isTorrent(arg) && path.isAbsolute(arg) && !arg.startsWith('\\\\')) {addFile(arg);return;}
    }
  }

  ipcMain.handle('torrent:request',async (event, action, value) => {
    const panel = panels.get(event.sender);
    if (!panel || event.senderFrame !== event.sender.mainFrame ||
        fileURLToPath(event.senderFrame.url) !== page) return;
    const {win} = panel;
    try {
      if (action === 'ready' && !panel.loaded) {
        panel.loaded = true;
        notify(panel,{kind:'folder',folder:panel.folder});
        notify(panel,{kind:'vpn',on:vpnOn()});
        const request = panel.pending;
        panel.pending = null;
        if (request?.file) openFile(panel,request.file);
        else if (request?.magnet) notify(panel,{kind:'magnet',link:request.magnet});
        else if (request?.error) fail(panel,request.error);
        else if (request?.browse) await pick(panel);
        return;
      }
      if (action === 'showFolder' && panel.output) {
        const error = await shell.openPath(panel.output);
        if (error) notify(panel,{kind:'notice',message:error});
        return;
      }
      if (action === 'close') {win.close();return;}
      if (action === 'cancel') {
        if (panel.job) panel.job.abort();
        else cancel(panel);
        return;
      }
      if (panel.job) {
        if (action === 'pause' || action === 'resume') send(panel.worker,{action});
        if (action === 'another') present({});
        return;
      }
      if (action === 'folder') {
        const r = await dialog.showOpenDialog(win,{title:'Choose where to save the files',
          defaultPath:panel.folder,properties:['openDirectory','createDirectory']});
        if (!r.canceled && !panel.job && !win.isDestroyed()) {
          const next = r.filePaths[0];
          if (next.startsWith('\\\\')) throw new Error('Choose a local drive or a mapped drive.');
          panel.folder = folder = next;
          notify(panel,{kind:'folder',folder});
          try { fs.writeFileSync(data,JSON.stringify(folder)); } catch {}
        }
      }
      if (action === 'open') return await pick(panel);
      if (action === 'drop' && typeof value === 'string') return openFile(panel,value);
      if (action === 'magnet' && isMagnet(value) && value.length <= 16384) {
        if (await mayBypassVPN(panel)) load(panel,{action:'magnet',link:value.trim()});
        return;
      }
      if (action === 'reset') {
        stop(panel);
        panel.phase = 'empty'; panel.meta = null; panel.output = '';
        notify(panel,{kind:'empty'});
      }
      if (action === 'start' && panel.phase === 'ready' && panel.worker &&
          Array.isArray(value) && value.length <= panel.meta.files.length) {
        const indices = new Set(value);
        const files = panel.meta.files.filter(x=>indices.has(x.index));
        if (!files.some(f=>f.size > 0)) return;
        const {worker} = panel;
        if (!await mayBypassVPN(panel) || panel.phase !== 'ready' || panel.worker !== worker) return;
        panel.phase = 'starting';
        const selection = files.map(x=>x.index);
        downloads.startExternal(panel.meta.name,({signal,onProgress}) => new Promise((resolve,reject) => {
          const abort = () => downloads.action('cancel',panel.job.id);
          panel.job = {resolve,reject,onProgress,abort};
          signal.addEventListener('abort',() => cancel(panel),{once:true});
          notify(panel,{kind:'starting',selection});
          send(panel.worker,{action:'start',folder:panel.folder,selected:selection});
        }),{torrent:true,details:() => focus(panel),onId:id => {panel.job.id = id;}});
      }
    } catch (err) {
      notify(panel,{kind:'notice',message:err.message});
    }
  });

  const pendingDownloads = new Set();
  function intercept(event, item) {
    if (!isTorrent(item.getFilename()) && !/^application\/x-bittorrent\b/i.test(item.getMimeType())
        && !/\.torrent(?:[?#]|$)/i.test(item.getURL())) return false;
    if (item.getTotalBytes() > maxBytes || pendingDownloads.size >= 4) {
      event.preventDefault();
      present({error:'This torrent is larger than 16 MB or too many files are pending.'});
      return true;
    }
    // Chromium performs the original request, preserving authentication and cookies.
    // Only metadata is saved here, never content or tracker traffic.
    let temp;
    try { temp = fs.mkdtempSync(path.join(app.getPath('temp'),'nour-bt-')); }
    catch { event.preventDefault();present({error:'Cannot save the torrent temporarily.'});return true; }
    const file = path.join(temp,'metadata.torrent');
    pendingDownloads.add(item);
    item.setSavePath(file);
    item.on('updated',() => { if (item.getReceivedBytes() > maxBytes) item.cancel(); });
    item.once('done',(_event,state) => {
      pendingDownloads.delete(item);
      const cleanup = () => {
        fs.rm(file,{force:true},() => fs.rmdir(temp,()=>{}));
      };
      if (state !== 'completed' || item.getReceivedBytes() > maxBytes || stopping) {
        cleanup();
        if (!stopping) present({error:'Could not retrieve a valid torrent up to 16 MB.'});
        return;
      }
      const panel = addFile(file);
      if (!panel) return cleanup();
      panel.win.once('closed',cleanup);
    });
    return true;
  }

  function shutdown() {
    stopping = true;
    for (const item of pendingDownloads) item.cancel();
    for (const panel of panels.values()) {
      stop(panel);
      panel.win.destroy();
    }
  }
  return {vpnChanged,present,addFile,offerMagnet,openArgument,intercept,shutdown,
    active:() => Array.from(panels.values()).some(panel => panel.job)};
}

module.exports = {installTorrents, isTorrent, isMagnet};
