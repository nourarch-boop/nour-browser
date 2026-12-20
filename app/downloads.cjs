const {app,shell} = require('electron');
const {randomUUID} = require('node:crypto');
const {readFileSync,writeFileSync,renameSync} = require('node:fs');
const path = require('node:path');

function downloadManager(onChange,{testDirectory,openTorrent} = {}) {
  const stateFile = path.join(app.getPath('userData'),'downloads.json');
  const active = new Map();
  let history = [];
  try {
    const stored = JSON.parse(readFileSync(stateFile,'utf8'));
    if (Array.isArray(stored)) history = stored.filter(entry => entry?.id && entry.name
      && ['completed','cancelled','interrupted'].includes(entry.state)
      && (entry.state !== 'completed' || (typeof entry.path === 'string' && path.isAbsolute(entry.path))));
  } catch {}
  let panelOpen = false;
  let timer;
  const snapshot = () => ({
    open:panelOpen,
    running:active.size,
    entries:[...active.values()].reverse().map(({entry}) => entry).concat(history)
      .map(({path:_path,...entry}) => entry)
  });
  function refresh() {
    clearTimeout(timer);
    timer = undefined;
    onChange(snapshot());
  }
  function persist() {
    try {
      const temporary = stateFile + '.tmp';
      writeFileSync(temporary,JSON.stringify(history),{mode:0o600});
      renameSync(temporary,stateFile);
    } catch {}
  }
  function start(_event,item) {
    const id = randomUUID();
    const requestedName = path.basename(item.getFilename().replaceAll('\\','/')).replace(/[\x00-\x1f\x7f]/g,'_');
    const name = requestedName && !['.','..'].includes(requestedName) ? requestedName : 'download';
    const entry = {id,name,state:'progressing',received:0,total:item.getTotalBytes()};
    if (testDirectory) item.setSavePath(path.join(testDirectory,name));
    else item.setSaveDialogOptions({title:'Save download',defaultPath:path.join(app.getPath('downloads'),name)});
    active.set(id,{item,entry});
    item.on('updated', (_changed,state) => {
      entry.state = item.isPaused() ? 'paused' : state;
      entry.resumable = item.canResume();
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      if (!timer) timer = setTimeout(refresh,150);
    });
    item.once('done', (_finished,state) => {
      active.delete(id);
      const target = item.getSavePath();
      entry.path = state === 'completed' && path.isAbsolute(target) ? target : '';
      if (target) entry.name = path.basename(target);
      entry.state = state;
      entry.received = item.getReceivedBytes();
      entry.total = item.getTotalBytes();
      entry.resumable = false;
      history = [entry,...history].slice(0,100);
      persist();
      refresh();
    });
    refresh();
  }
  function startExternal(name,run,{showPanel = false,torrent=false,details,onId} = {}) {
    const id = randomUUID();
    const entry = {id,name,state:'progressing',received:0,total:0,pausable:false,torrent};
    const controller = new AbortController();
    active.set(id,{entry,details,cancel:() => controller.abort()});
    if (showPanel) panelOpen = true;
    refresh();
    void run({
      signal:controller.signal,
      onProgress(received,total) {
        entry.received = received;
        entry.total = total;
        if (!timer) timer = setTimeout(refresh,150);
      }
    }).then(result => {
      Object.assign(entry,{name:path.basename(result.path),path:result.path,
        total:result.total,received:result.total,state:'completed'});
    }).catch(error => {
      entry.state = controller.signal.aborted ? 'cancelled' : 'interrupted';
      if (entry.state === 'interrupted') entry.notice = error.message;
    }).finally(() => {
      active.delete(id);
      history = [entry,...history].slice(0,100);
      persist();
      refresh();
    });
    onId?.(id);
  }
  function stopExternal() {
    for (const download of active.values()) download.cancel?.();
  }
  async function action(type,id) {
    if (type === 'toggle') panelOpen = !panelOpen;
    if (type === 'hide') panelOpen = false;
    if (type === 'clear') {history = []; persist();}
    const download = active.get(id);
    if (download) {
      const {item,entry} = download;
      if (type === 'details') download.details?.();
      if (item && type === 'pause' && entry.state === 'progressing') {
        item.pause();
        entry.state = 'paused';
        entry.resumable = item.canResume();
      }
      if (type === 'resume' && item?.canResume()) {
        item.resume();
        entry.state = 'progressing';
      }
      if (type === 'cancel') {
        if (item) item.cancel();
        else download.cancel();
      }
    }
    const completed = history.find(entry => entry.id === id && entry.state === 'completed');
    if (completed?.path) {
      if (type === 'folder') shell.showItemInFolder(completed.path);
      if (type === 'open') {
        if (openTorrent && !completed.torrent && /\.torrent$/i.test(completed.path)) return openTorrent(completed.path);
        const failure = await shell.openPath(completed.path);
        if (failure) completed.notice = 'The downloaded file could not be opened.';
      }
    }
    refresh();
  }
  return {start,startExternal,stopExternal,action,snapshot,refresh};
}

module.exports = {downloadManager};
