const {app, BrowserWindow, Menu, WebContentsView, dialog, ipcMain, session} = require('electron');
const path = require('node:path');
const drive = require('./drive.cjs');
const {vaultStore,isEnvelope,encrypt,decrypt} = require('./vault.cjs');
const {watchNetworkSpeed} = require('./network-speed.cjs');
const {downloadManager} = require('./downloads.cjs');
const youtube = require('./youtube-download.cjs');
const {selectionSearches} = require('./selection-search.cjs');
const {fileURLToPath} = require('node:url');
const {readFileSync} = require('node:fs');

app.setName('Nour Browser');
const smokeTest = process.argv.includes('--smoke-test');
const testWindowMode = process.argv.includes('--test-window-mode');
let browserFullscreen = false;
if (smokeTest) app.setPath('userData', require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(), 'nour-smoke-')));
// One Nour Browser per profile folder: a second copy on the same folder fights the first
// over its cookies and Home data (favorites seem to vanish or don't save). Opening it again
// brings the open window forward instead.
const secondCopy = !smokeTest && !app.requestSingleInstanceLock();
if (secondCopy) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
}
const appIcon = path.join(__dirname,'nour-browser.png');
const homePage = path.join(__dirname, 'home.html');
const vaultPage = path.join(__dirname,'vault.html');
const bundledWebsiteFonts = [...readFileSync(homePage,'utf8').matchAll(/@font-face\s*\{[^}]+\}/g)].map(match => match[0]);
const chromePage = path.join(__dirname, 'chrome.html');
const youtubePage = path.join(__dirname,'youtube-picker.html');
const youtubeExecutable = smokeTest && process.env.NOUR_TEST_YOUTUBE_EXECUTABLE
  ? process.env.NOUR_TEST_YOUTUBE_EXECUTABLE : path.join(__dirname,'tools',process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const downloadsPage = path.join(__dirname, 'downloads-glass.html');
const chromePreload = path.join(__dirname, 'chrome-preload.cjs');
const videoPreload = path.join(__dirname, 'video-fullscreen.js');
const videoQuality = readFileSync(path.join(__dirname, 'video-quality.js'), 'utf8');
const frameFullscreen = readFileSync(videoPreload, 'utf8').split('// Electron preload entry point')[0]
  + '\ninstallVideoFullscreen();';
const preferences = {contextIsolation:true, sandbox:true, nodeIntegration:false, disableHtmlFullscreenWindowResize:true};
const tabs = [];
let window;
let home;
let attachedView;
let activeTab;
let nextId = 1;
let stateVersion = 0;
let homeReady;
let downloads;
let downloadsView;
let downloadsState = {open:false,running:0,entries:[]};
let downloadsPosition;
let downloadsPinned = false;
let youtubePicker;
let websiteStylesheet = '';
let chromeColors;
const websiteFonts = {
  system:'system-ui,sans-serif',
  notoSans:'"Noto Sans","Noto Sans Arabic",system-ui,sans-serif',
  notoSerif:'"Noto Serif","Noto Naskh Arabic",Georgia,serif',
  adwaitaSans:'"Adwaita Sans","Inter",system-ui,sans-serif',
  cantarell:'Cantarell,"Segoe UI",system-ui,sans-serif',
  segoe:'"Segoe UI","Noto Sans",system-ui,sans-serif',
  arial:'Arial,sans-serif',
  verdana:'Verdana,sans-serif',
  trebuchet:'"Trebuchet MS","Noto Sans",sans-serif',
  dejavuSans:'"DejaVu Sans",sans-serif',
  liberationSans:'"Liberation Sans",Arial,sans-serif',
  georgia:'Georgia,serif',
  palatino:'"Palatino Linotype","Book Antiqua",Palatino,"Noto Serif",serif',
  dejavuSerif:'"DejaVu Serif",Georgia,serif',
  liberationSerif:'"Liberation Serif","Times New Roman",serif',
  times:'"Times New Roman",serif',
  mono:'ui-monospace,monospace',
  hack:'Hack,"Adwaita Mono","DejaVu Sans Mono",ui-monospace,monospace',
  notoArabic:'"Noto Sans Arabic","Noto Sans Arabic UI","Segoe UI",Tahoma,sans-serif',
  notoNaskh:'"Noto Naskh Arabic","Noto Naskh Arabic UI","Traditional Arabic","Amiri",serif',
  notoKufi:'"Noto Kufi Arabic","Cairo","Segoe UI",sans-serif',
  notoNastaliq:'"Noto Nastaliq Urdu","Noto Naskh Arabic",serif',
  cairo:'"Cairo","Noto Kufi Arabic","Noto Sans Arabic",sans-serif',
  amiri:'"Amiri","Noto Naskh Arabic",Georgia,serif',
  tajawal:'"Tajawal","Noto Sans Arabic","Segoe UI",sans-serif',
  tahoma:'Tahoma,"Noto Sans Arabic",sans-serif',
  outfit:'Outfit,system-ui,sans-serif',
  caprasimo:'Caprasimo,Georgia,serif'
};

function applyWebsiteTypography(tab) {
  if (!tab.stylePage?.ready) return;
  const contents = tab.view.webContents;
  const page = tab.stylePage;
  page.pending = (page.pending || Promise.resolve()).then(async () => {
    if (tab.stylePage !== page || contents.isDestroyed()) return;
    const desired = websiteStylesheet;
    if (page.css === desired) return;
    if (page.key) {
      await contents.removeInsertedCSS(page.key);
      page.key = undefined;
      page.css = '';
    }
    if (!desired || tab.stylePage !== page || contents.isDestroyed()) return;
    page.key = await contents.insertCSS(desired,{cssOrigin:'user'});
    page.css = desired;
  }).catch(() => {});
}

function webAddress(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
function searchAddress(value) {
  const raw = value.trim();
  if (!raw) return '';
  const url = webAddress(raw) || (/^[^\s/]+\.[^\s/]+/u.test(raw) ? webAddress('https://' + raw) : '');
  return url || 'https://www.google.com/search?' + new URLSearchParams({q:raw});
}
function addressOf(tab) {
  return tab?.atHome ? '' : webAddress(tab?.view?.webContents.getURL()) || tab?.pending || '';
}

async function publishState() {
  if (!window || window.isDestroyed() || !activeTab) return;
  const version = ++stateVersion;
  const tab = activeTab;
  const url = addressOf(tab);
  let saved = false;
  if (url) {
    try {
      await homeReady;
      saved = await home.webContents.executeJavaScript('desktopIsFavorite(' + JSON.stringify(url) + ')');
    } catch {}
  }
  if (version !== stateVersion || window.isDestroyed()) return;
  const navigation = tab.view?.webContents.navigationHistory;
  window.webContents.send('browser:state', {
    tabs:tabs.map(item => ({id:item.id, title:item.atHome ? 'Home' : item.title || item.pending || 'Loading…'})),
    active:tab.id, url, saved,
    back:!tab.atHome && Boolean(tab.view),
    forward:tab.atHome ? Boolean(tab.view) : Boolean(navigation?.canGoForward())
  });
}
// "Press Esc to exit full screen", drawn by the browser above the page when a page takes
// the whole screen, so a page can't hide it or pass off a fake browser bar as real.
const fullscreenHintPage = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'
  + '<style>html,body{margin:0;height:100%;background:transparent;display:grid;place-items:center;'
  + 'font:600 14px system-ui,sans-serif;user-select:none}div{padding:10px 18px;border-radius:999px;'
  + 'background:rgba(18,22,30,.88);color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.35)}</style>'
  + '<div>Press Esc to exit full screen</div>');
let fullscreenHint;
let fullscreenHintTimer;
function placeFullscreenHint() {
  if (!fullscreenHint?.getVisible() || !window || window.isDestroyed()) return;
  const {width} = window.getContentBounds();
  const hintWidth = Math.min(320,width);
  fullscreenHint.setBounds({x:Math.round((width-hintWidth)/2),y:24,width:hintWidth,height:48});
}
function showFullscreenHint() {
  if (!window || window.isDestroyed()) return;
  if (!fullscreenHint) {
    fullscreenHint = new WebContentsView({webPreferences:{...preferences}});
    fullscreenHint.setBackgroundColor('#00000000');
    fullscreenHint.webContents.on('will-navigate',event => event.preventDefault());
    fullscreenHint.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    fullscreenHint.webContents.loadURL(fullscreenHintPage).catch(() => {});
  }
  window.contentView.addChildView(fullscreenHint);
  fullscreenHint.setVisible(true);
  placeFullscreenHint();
  clearTimeout(fullscreenHintTimer);
  fullscreenHintTimer = setTimeout(hideFullscreenHint,3500);
}
function hideFullscreenHint() {
  clearTimeout(fullscreenHintTimer);
  if (fullscreenHint && !fullscreenHint.webContents.isDestroyed()) fullscreenHint.setVisible(false);
}
function setWindowFullscreen(videoFullscreen = false) {
  if (videoFullscreen) showFullscreenHint();
  else hideFullscreenHint();
  if (!smokeTest || testWindowMode) window.setFullScreen(browserFullscreen || videoFullscreen);
}
function toggleBrowserFullscreen() {
  if (activeTab?.videoFullscreen) {
    const contents = activeTab.view.webContents;
    contents.send('leave-video-fullscreen');
    contents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
    activeTab.videoFullscreen = false;
  } else {
    browserFullscreen = !browserFullscreen;
  }
  setWindowFullscreen();
  layout();
}
function layout() {
  if (!attachedView) return;
  const {width, height} = window.getContentBounds();
  placeFullscreenHint();
  const top = activeTab?.videoFullscreen && !activeTab.atHome ? 0 : 86;
  const bottom = top === 0 ? 0 : 32;
  attachedView.setBounds({x:0,y:top,width,height:Math.max(0,height-top-bottom)});
  if (!downloadsView) return;
  const visible = downloadsState.open && top !== 0;
  downloadsView.setVisible(visible);
  if (!visible) return;
  const cardWidth = Math.min(420,width);
  const cardHeight = Math.max(0,Math.min(440,height-top-bottom,145 + downloadsState.entries.length*72));
  const desired = downloadsPosition || {x:width-cardWidth-12,y:top};
  const x = Math.max(0,Math.min(width-cardWidth,desired.x));
  const y = Math.max(top,Math.min(height-bottom-cardHeight,desired.y));
  downloadsView.setBounds({x,y,width:cardWidth,height:cardHeight});
  if (window.contentView.children.at(-1) !== downloadsView) window.contentView.addChildView(downloadsView);
}
function publishDownloads() {
  if (!window || window.isDestroyed()) return;
  layout();
  window.webContents.send('browser:downloads',downloadsState);
  downloadsView?.webContents.send('browser:downloads',{...downloadsState,pinned:downloadsPinned});
}
function hideUnpinnedDownloads() {
  if (downloadsState.open && !downloadsPinned) void downloads.action('hide');
}
async function toggleDownloads() {
  await downloads.action('toggle');
  if (downloadsView.getVisible()) downloadsView.webContents.focus();
  else attachedView?.webContents.focus();
}
function selectTab(tab, focus = true) {
  if (!tab) return;
  if (tab !== activeTab) hideUnpinnedDownloads();
  if (activeTab && (tab !== activeTab || tab.atHome) && activeTab.videoFullscreen) {
    activeTab.videoFullscreen = false;
    activeTab.view?.webContents.send('leave-video-fullscreen');
    setWindowFullscreen();
  }
  activeTab = tab;
  const next = tab.atHome ? home : tab.view;
  if (next !== attachedView) {
    if (attachedView) window.contentView.removeChildView(attachedView);
    attachedView = next;
    window.contentView.addChildView(next);
    layout();
  }
  if (tab.atHome) {
    homeReady.then(() => {
      if (activeTab === tab && tab.atHome) {
        return home.webContents.executeJavaScript('desktopActivateHomeTab(' + tab.id + ')');
      }
    }).catch(() => {});
  }
  if (focus) next.webContents.focus();
  void publishState();
}
function newTab(url = '') {
  const tab = {id:nextId++, atHome:true, title:'', pending:'', view:null};
  tabs.push(tab);
  selectTab(tab);
  if (url) navigate(tab, url);
  return tab;
}
function closeTab(tab) {
  if (!tab) return;
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  if (tabs.length === 1) {
    window.close();
    return;
  }
  tabs.splice(index, 1);
  if (activeTab === tab) {
    selectTab(tabs[Math.min(index,tabs.length-1)]);
  }
  tab.view?.webContents.close();
  homeReady.then(() => home.webContents.executeJavaScript('desktopForgetHomeTab(' + tab.id + ')')).catch(() => {});
  void publishState();
}
const youtubeResolutions = new Map();
function availableYouTubeResolutions(url,{background = false} = {}) {
  const now = Date.now();
  for (const [address,entry] of youtubeResolutions) {
    if (entry.expires <= now) youtubeResolutions.delete(address);
  }
  const existing = youtubeResolutions.get(url);
  if (existing) return existing.result;
  if (background && [...youtubeResolutions.values()].filter(entry => entry.controller).length >= 2) return;
  const controller = new AbortController();
  const entry = {controller,expires:Infinity};
  entry.result = youtube.inspectVideo(youtubeExecutable,url,{signal:controller.signal}).then(info => {
    entry.expires = Date.now() + 15 * 60_000;
    return {ok:true,...info};
  },error => {
    entry.expires = Date.now() + 10_000;
    return {ok:false,message:error.message.slice(0,500)};
  }).finally(() => {
    entry.controller = undefined;
    for (const [address,old] of youtubeResolutions) {
      if (youtubeResolutions.size <= 16) break;
      if (!old.controller && old !== entry) youtubeResolutions.delete(address);
    }
  });
  youtubeResolutions.set(url,entry);
  return entry.result;
}

function showYouTubePicker(address = addressOf(activeTab)) {
  const url = youtube.videoAddress(address);
  if (!url) return;
  if (activeTab && youtube.videoAddress(addressOf(activeTab)) === url) activeTab.lastYoutubeVideo = url;
  if (youtubePicker) {
    youtubePicker.dialog.focus();
    return;
  }
  const dialog = new BrowserWindow({
    parent:window,modal:true,show:false,width:480,height:520,minWidth:400,minHeight:380,
    autoHideMenuBar:true,title:'Download video · Nour Browser',backgroundColor:'#10203a',
    webPreferences:{...preferences,preload:path.join(__dirname,'youtube-preload.cjs')}
  });
  const directory = youtube.dateDirectory(app.getPath('documents'));
  const playlistUrl = youtube.playlistAddress(address);
  const picker = {dialog,directory,url,playlistUrl,info:availableYouTubeResolutions(url),profile:selectedProfile()};
  youtubePicker = picker;
  dialog.webContents.on('will-navigate',event => event.preventDefault());
  dialog.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  dialog.on('closed',() => {
    if (youtubePicker === picker) youtubePicker = undefined;
  });
  dialog.loadFile(youtubePage).then(() => {
    if (!dialog.isDestroyed()) dialog.show();
  }).catch(() => { if (!dialog.isDestroyed()) dialog.close(); });
}

async function youtubeAutoEnabled(profile) {
  return home.webContents.executeJavaScript(
    "read(profileKey('youtube-auto-download'," + JSON.stringify(profile) + "),false) === true"
  );
}

function youtubePlaylist(address) {
  if (!youtube.videoAddress(address)) return '';
  return new URL(address).searchParams.get('list') || '';
}

function noteYouTubeFinished(tab,address) {
  const url = youtube.videoAddress(address);
  const playlist = youtubePlaylist(address);
  if (url && playlist && tab.lastYoutubeVideo === url) tab.finishedYoutubeVideo = {url,playlist};
}

async function noteYouTubePlayback(tab,address,getCurrentVideo = () => youtube.videoAddress(addressOf(tab))) {
  const url = youtube.videoAddress(address);
  if (!url) return;
  const prefetched = availableYouTubeResolutions(url,{background:true});
  const previous = tab.lastYoutubeVideo;
  if (previous === url) return;
  tab.lastYoutubeVideo = url;
  const finished = tab.finishedYoutubeVideo;
  tab.finishedYoutubeVideo = undefined;
  if (!finished || finished.url !== previous || finished.playlist !== youtubePlaylist(address) || tab.atHome) return;
  const profile = await selectedProfile();
  if (!await youtubeAutoEnabled(profile)) return;
  if (!tabs.includes(tab) || tab.atHome || tab.lastYoutubeVideo !== url || getCurrentVideo() !== url) return;
  const offered = tab.youtubeAutoOffered ??= new Set();
  if (offered.has(url)) return;
  if (offered.size >= 128) offered.delete(offered.values().next().value);
  offered.add(url);
  const directory = youtube.dateDirectory(app.getPath('documents'));
  downloads.startExternal(tab.title || 'YouTube video',async options => {
    const info = await (prefetched || availableYouTubeResolutions(url));
    if (options.signal.aborted) throw options.signal.reason;
    if (!info.ok) throw new Error(info.message);
    return youtube.saveVideo(youtubeExecutable,url,info.heights[0],directory,options);
  },{showPanel:false});
}

function youtubeEventTab(event) {
  const contents = event.sender;
  const frame = event.senderFrame;
  if (!frame || frame !== contents.mainFrame || !youtube.videoAddress(frame.url)) return;
  return tabs.find(candidate => candidate.view?.webContents === contents);
}
ipcMain.on('youtube:video-playing',event => {
  const tab = youtubeEventTab(event);
  if (tab) noteYouTubePlayback(tab,event.senderFrame.url).catch(console.error);
});
ipcMain.on('youtube:video-ended',(event,address) => {
  const tab = youtubeEventTab(event);
  if (tab && typeof address === 'string') noteYouTubeFinished(tab,address);
});

ipcMain.on('youtube:open-picker',event => {
  const contents = activeTab?.view?.webContents;
  if (!contents || activeTab.atHome || event.sender !== contents || event.senderFrame !== contents.mainFrame) return;
  showYouTubePicker();
});

const activeYouTubeIds = new Set();
let youtubePlaylistQueue = Promise.resolve();

function enqueueYouTubeDownload(title, url, id, height, directory, {allowLowerHeight = false, sequential = false} = {}) {
  if (id) activeYouTubeIds.add(id);
  const runDownload = options => youtube.saveVideo(youtubeExecutable, url, height, directory, {...options, allowLowerHeight})
    .finally(() => { if (id) activeYouTubeIds.delete(id); });
  if (!sequential) {
    downloads.startExternal(title, runDownload);
    return;
  }
  const previous = youtubePlaylistQueue;
  let release;
  youtubePlaylistQueue = new Promise(resolve => { release = resolve; });
  downloads.startExternal(title, async options => {
    try {
      await previous;
      if (options.signal.aborted) throw options.signal.reason;
      return await runDownload(options);
    } catch (error) {
      if (id) activeYouTubeIds.delete(id);
      throw error;
    } finally {
      release();
    }
  });
}

ipcMain.handle('youtube:picker',async (event,action,payload) => {
  const picker = youtubePicker;
  if (!picker || event.sender !== picker.dialog.webContents
      || event.senderFrame?.url !== require('node:url').pathToFileURL(youtubePage).href) return {ok:false};
  if (action === 'details') {
    const profile = await picker.profile;
    const auto = await youtubeAutoEnabled(profile);
    return {...await picker.info,directory:picker.directory,auto,hasPlaylist:Boolean(picker.playlistUrl)};
  }
  if (action === 'auto' && typeof payload === 'boolean') {
    const profile = await picker.profile;
    const ok = await home.webContents.executeJavaScript(
      "write(profileKey('youtube-auto-download'," + JSON.stringify(profile) + ")," + payload + ")"
    );
    return {ok};
  }
  if (action === 'close') {
    picker.dialog.close();
    return {ok:true};
  }
  if (action !== 'start') return {ok:false};
  const height = typeof payload === 'number' ? payload : payload?.height;
  const downloadPlaylist = Boolean(typeof payload === 'object' && payload?.playlist);
  const info = await picker.info;
  if (!info.ok || !info.heights.includes(height) || picker !== youtubePicker || picker.started) {
    return {ok:false,message:'Choose an available resolution.'};
  }
  picker.started = true;
  if (downloadPlaylist && picker.playlistUrl) {
    try {
      const items = await youtube.listPlaylistVideos(youtubeExecutable, picker.playlistUrl, {maxItems: 20});
      if (picker !== youtubePicker) return {ok:false};
      const existing = await youtube.existingVideoIds(path.join(app.getPath('documents'), 'MYVIDEOS'));
      const homeVideos = path.join(app.getPath('home'), 'MYVIDEOS');
      if (homeVideos !== path.join(app.getPath('documents'), 'MYVIDEOS')) {
        for (const id of await youtube.existingVideoIds(homeVideos)) existing.add(id);
      }
      const fresh = [];
      for (const item of items) {
        if (existing.has(item.id) || activeYouTubeIds.has(item.id)) continue;
        existing.add(item.id);
        fresh.push(item);
      }
      if (!fresh.length) {
        picker.started = false;
        return {ok:false,message:'All playlist videos are already downloaded (no duplicates).'};
      }
      for (const item of fresh) {
        enqueueYouTubeDownload(item.title, item.url, item.id, height, picker.directory, {allowLowerHeight: true, sequential: true});
      }
      setImmediate(() => { if (!picker.dialog.isDestroyed()) picker.dialog.close(); });
      return {ok:true, queued: fresh.length};
    } catch (error) {
      picker.started = false;
      return {ok:false,message:error.message || 'Could not load the playlist.'};
    }
  }
  const id = youtube.videoIdFromAddress(picker.url);
  enqueueYouTubeDownload(info.title, picker.url, id, height, picker.directory);
  setImmediate(() => { if (!picker.dialog.isDestroyed()) picker.dialog.close(); });
  return {ok:true};
});

function canShowContextMenu(contents) {
  return window && !window.isDestroyed() && (
    contents === window.webContents || contents === attachedView?.webContents
  );
}
async function showPageContextMenu(contents, params) {
  if (!canShowContextMenu(contents)) return;
  await homeReady;
  const theme = await home.webContents.executeJavaScript('desktopThemeMenu()');
  if (!canShowContextMenu(contents)) return;
  const items = [];
  const link = webAddress(params.linkURL);
  if (link) {
    items.push({label:'Open Link in New Tab',click:() => newTab(link)},{type:'separator'});
  }
  const selected = Boolean(params.selectionText?.trim());
  const edit = params.editFlags || {};
  if (params.isEditable) items.push({label:'Cut',enabled:Boolean(edit.canCut),click:() => contents.cut()});
  items.push({label:'Copy',enabled:params.isEditable ? Boolean(edit.canCopy) : selected,click:() => contents.copy()});
  if (params.isEditable) items.push({label:'Paste',enabled:Boolean(edit.canPaste),click:() => contents.paste()});

  const themeOptions = theme.options.map(({id,label}) => ({
    id,label,type:'radio',checked:id === theme.active,
    click:() => home.webContents.executeJavaScript('desktopChangeTheme(' + JSON.stringify(id) + ')').catch(console.error)
  }));
  themeOptions.push({type:'separator'},{
    label:'Appearance settings…',
    click:() => {
      if (!activeTab.atHome) newTab();
      home.webContents.executeJavaScript('openAppearance()').catch(console.error);
    }
  });
  items.push(
    {type:'separator'},
    {label:'New Tab',click:() => newTab()},
    {label:'Change Theme',submenu:themeOptions}
  );
  if (!params.isEditable && selected) {
    items.push({type:'separator'});
    for (const {id,label,address} of selectionSearches(params.selectionText)) {
      items.push({id,label,click:() => newTab(address)});
    }
  }
  Menu.buildFromTemplate(items).popup({window});
}
function attachContextMenu(contents) {
  contents.on('context-menu',(_event,params) => showPageContextMenu(contents,params).catch(console.error));
}
function createWebView(tab) {
  const view = new WebContentsView({webPreferences:{...preferences,partition:'persist:nour-web',preload:videoPreload}});
  const contents = view.webContents;
  attachContextMenu(contents);
  contents.on('dom-ready', () => {
    tab.stylePage = {ready:true,css:''};
    applyWebsiteTypography(tab);
  });
  contents.on('did-frame-finish-load', (_event, mainFrame, processId, routingId) => {
    const frame = contents.mainFrame.framesInSubtree.find(candidate =>
      candidate.processId === processId && candidate.routingId === routingId);
    if (frame && (webAddress(frame.url) || frame.url === 'about:blank' || frame.url === 'about:srcdoc')) {
      frame.executeJavaScript(mainFrame ? videoQuality : videoQuality + '\n' + frameFullscreen).catch(() => {});
    }
  });
  // Esc always leaves a page's full screen: caught here, before the page or one of its
  // frames (where the page's own Esc handling doesn't reach) can see or swallow it.
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || tab !== activeTab || !tab.videoFullscreen) return;
    event.preventDefault();
    toggleBrowserFullscreen();
  });
  contents.on('enter-html-full-screen', () => {
    if (tab === activeTab && !tab.atHome) {
      tab.videoFullscreen = true;
      setWindowFullscreen(true);
      layout();
    }
  });
  contents.on('leave-html-full-screen', () => {
    tab.videoFullscreen = false;
    if (tab === activeTab) {
      setWindowFullscreen();
      layout();
    }
  });
  contents.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
    if (!mainFrame || sameDocument) return;
    tab.stylePage = undefined;
    if (tab === activeTab) hideUnpinnedDownloads();
    if (!tab.videoFullscreen) return;
    tab.videoFullscreen = false;
    if (tab === activeTab) {
      setWindowFullscreen();
      layout();
    }
  });
  contents.setWindowOpenHandler(({url}) => {
    if (webAddress(url)) setImmediate(() => newTab(url));
    return {action:'deny'};
  });
  for (const name of ['will-navigate','will-redirect']) {
    contents.on(name, (event, url) => {
      if (!webAddress(event.url || url)) event.preventDefault();
    });
  }
  contents.on('page-title-updated', (_event,title) => {
    tab.title = title;
    void publishState();
  });
  for (const event of ['did-navigate','did-navigate-in-page','did-stop-loading']) {
    contents.on(event, () => {
      if (webAddress(contents.getURL())) tab.pending = '';
      void publishState();
    });
  }
  return view;
}
function navigate(tab, url) {
  if (!tab || !webAddress(url)) return;
  tab.view ??= createWebView(tab);
  tab.atHome = false;
  tab.pending = url;
  tab.title = '';
  selectTab(tab);
  tab.view.webContents.loadURL(url).catch(error => {
    if (error.code === 'ERR_ABORTED' || tab.view.webContents.isDestroyed()) return;
    tab.pending = '';
    tab.title = 'Page unavailable';
    tab.view.webContents.loadURL('data:text/plain;charset=utf-8,Unable%20to%20load%20this%20page.').catch(() => {});
    void publishState();
  });
}
function pageHistory(action) {
  const tab = activeTab;
  const navigation = tab.view?.webContents.navigationHistory;
  if (action === 'home' || (action === 'back' && !navigation?.canGoBack())) {
    hideUnpinnedDownloads();
    tab.atHome = true;
    selectTab(tab);
  } else if (action === 'back' && !tab.atHome) {
    navigation.goBack();
  } else if (action === 'forward' && tab.atHome && tab.view) {
    tab.atHome = false;
    selectTab(tab);
  } else if (action === 'forward' && navigation?.canGoForward()) {
    navigation.goForward();
  }
}
async function bookmark() {
  const actual = !activeTab?.atHome && activeTab?.view?.webContents;
  const url = actual && webAddress(actual.getURL());
  if (!url) return;
  const args = [url,actual.getTitle()].map(value => JSON.stringify(value)).join(',');
  await homeReady;
  await home.webContents.executeJavaScript('desktopFavorite(' + args + ')');
  void publishState();
}
function createWindow() {
  window = new BrowserWindow({
    width:1180,height:820,minWidth:390,minHeight:460,
    show:!smokeTest || testWindowMode || process.argv.includes('--test-video') || process.argv.includes('--test-youtube-picker'),
    title:'Nour Browser',icon:appIcon,backgroundColor:'#f6f2e9',
    webPreferences:{...preferences,preload:chromePreload}
  });
  if (!smokeTest || testWindowMode) window.maximize();
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  home = new WebContentsView({webPreferences:{...preferences,preload:path.join(__dirname,'home-preload.cjs')}});
  attachContextMenu(window.webContents);
  attachContextMenu(home.webContents);
  home.webContents.on('will-navigate', (event,url) => {
    event.preventDefault();
    const destination = webAddress(event.url || url);
    if (destination) navigate(activeTab,destination);
  });
  home.webContents.setWindowOpenHandler(({url}) => {
    if (webAddress(url)) {
      const tab = activeTab;
      setImmediate(() => navigate(tab,url));
    }
    return {action:'deny'};
  });
  const stopNetworkSpeed = watchNetworkSpeed(speed => {
    if (!window.isDestroyed()) window.webContents.send('browser:network-speed',speed);
  });
  window.on('resize',layout);
  window.on('closed',() => {
    stopNetworkSpeed();
    downloads.stopExternal();
    for (const entry of youtubeResolutions.values()) entry.controller?.abort();
    home.webContents.close();
    downloadsView.webContents.close();
    clearTimeout(fullscreenHintTimer);
    fullscreenHint?.webContents.close();
    for (const tab of tabs) tab.view?.webContents.close();
  });
  homeReady = home.webContents.loadFile(homePage);
  newTab();
  downloadsView = new WebContentsView({webPreferences:{...preferences,preload:chromePreload}});
  downloadsView.setBackgroundColor('#00000000');
  downloadsView.setVisible(false);
  downloadsView.webContents.on('will-navigate',event => event.preventDefault());
  downloadsView.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  window.contentView.addChildView(downloadsView);
  return Promise.all([homeReady,window.loadFile(chromePage),downloadsView.webContents.loadFile(downloadsPage)]);
}

ipcMain.on('website-typography', (event,font,weight,colors) => {
  if (event.sender !== home?.webContents || event.senderFrame?.url !== require('node:url').pathToFileURL(homePage).href) return;
  if ((font !== 'default' && !Object.hasOwn(websiteFonts,font))
      || !['default','400','600','700'].includes(weight)) return;
  const roles = ['ink','paper','soft','line','accent','control-text'];
  if (roles.every(role => typeof colors?.[role] === 'string' && /^#[a-f0-9]{6}$/i.test(colors[role]))) {
    chromeColors = Object.fromEntries(roles.map(role => [role,colors[role]]));
    if (!window.isDestroyed()) window.webContents.send('browser:chrome-theme',chromeColors);
  }
  const rules = [];
  if (font !== 'default') rules.push('font-family:' + websiteFonts[font] + ' !important');
  if (weight !== 'default') rules.push('font-weight:' + weight + ' !important');
  const family = {outfit:'Outfit',caprasimo:'Caprasimo'}[font];
  const faces = family ? bundledWebsiteFonts.filter(face => face.includes("font-family: '" + family + "'")).join('\n') : '';
  websiteStylesheet = rules.length ? faces + ':where(body,p,li,dd,dt,blockquote,td,label,article,h1,h2,h3,h4,h5,h6){' + rules.join(';') + '}' : '';
  for (const tab of tabs) applyWebsiteTypography(tab);
});

ipcMain.on('video-fullscreen', (event, enabled) => {
  const tab = activeTab;
  if (!tab || tab.atHome || event.sender !== tab.view?.webContents || typeof enabled !== 'boolean') return;
  tab.videoFullscreen = enabled;
  setWindowFullscreen(enabled);
  layout();
});

const store = vaultStore(app.getPath('userData'));
let vaultPrompt;
let openingVault = false;
const recentPrompts = new Map();

async function selectedProfile() {
  await homeReady;
  return home.webContents.executeJavaScript('activeProfile');
}

async function showVault(profile, record) {
  if (vaultPrompt || openingVault) return false;
  openingVault = true;
  try {
    const envelope = await store.read(profile);
    if (!record && !envelope) return false;
    if (!window || window.isDestroyed()) return false;
    const dialogWindow = new BrowserWindow({
      parent:window,modal:true,show:false,width:490,height:410,
      title:'Nour Browser · Passwords',autoHideMenuBar:true,
      webPreferences:{...preferences,preload:path.join(__dirname,'vault-preload.cjs')}
    });
    const prompt = {dialogWindow,profile,envelope,record,saving:false,records:null};
    vaultPrompt = prompt;
    dialogWindow.webContents.on('will-navigate', event => event.preventDefault());
    dialogWindow.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    dialogWindow.on('closed', () => {
      if (prompt.record) recentPrompts.set(profile + '\n' + prompt.record.origin + '\n' + prompt.record.username,Date.now());
      prompt.records = null;
      prompt.record = null;
      vaultPrompt = undefined;
    });
    try {
      await dialogWindow.loadFile(vaultPage);
      dialogWindow.show();
      return true;
    } catch (error) {
      if (!dialogWindow.isDestroyed()) dialogWindow.close();
      throw error;
    }
  } finally {
    openingVault = false;
  }
}

ipcMain.on('password-submitted', async (event, record) => {
  const sender = activeTab?.view?.webContents;
  const frame = event.senderFrame;
  if (smokeTest || vaultPrompt || openingVault || !window.isFocused() || activeTab?.atHome
      || sender !== event.sender || !frame || frame !== sender.mainFrame) return;
  try {
    const origin = new URL(frame.url).origin;
    if (!origin.startsWith('https://') || origin !== record?.origin
        || typeof record.username !== 'string' || record.username.length > 1024
        || typeof record.password !== 'string' || !record.password || record.password.length > 4096) return;
    const profile = await selectedProfile();
    if (!profile || sender !== activeTab?.view?.webContents || !window.isFocused()
        || Date.now() - (recentPrompts.get(profile + '\n' + origin + '\n' + record.username) || 0) < 15_000) return;
    await showVault(profile,{origin,username:record.username,password:record.password});
  } catch {
    // The website's submission continues even when the vault cannot be opened.
  }
});

function mergeVaultRecords(localRecords, cloudRecords) {
  const merged = [...localRecords];
  let changed = false;
  for (const item of cloudRecords) {
    if (!item || typeof item.origin !== 'string' || typeof item.username !== 'string' || typeof item.password !== 'string') continue;
    if (!merged.some(existing => existing.origin === item.origin && existing.username === item.username)) {
      merged.push(item);
      changed = true;
    }
  }
  return {records: merged, changed};
}

ipcMain.handle('vault:dialog', async (event, action, value) => {
  const prompt = vaultPrompt;
  if (!prompt || event.sender !== prompt.dialogWindow.webContents
      || event.senderFrame?.url !== require('node:url').pathToFileURL(vaultPage).href) return {ok:false};
  if (action === 'describe') return {ok:true,save:Boolean(prompt.record),create:!prompt.envelope,
    profile:prompt.profile,origin:prompt.record?.origin,username:prompt.record?.username,connected:drive.isConnected()};
  if (action === 'close') {
    prompt.dialogWindow.close();
    return {ok:true};
  }
  if (action === 'reveal' && Number.isInteger(value) && prompt.records?.[value]) {
    return {ok:true,password:prompt.records[value].password};
  }
  if (action !== 'submit' || prompt.saving || typeof value !== 'string' || !value || value.length > 1024) return {ok:false};
  prompt.saving = true;
  try {
    if (!prompt.envelope && value.length < 12) return {ok:false,message:'Enter a passphrase of at least 12 characters.'};
    let records = prompt.envelope ? await decrypt(prompt.profile,value,prompt.envelope) : [];
    if (vaultPrompt !== prompt) return {ok:false};
    let mergedCloud = false;
    let pending = await store.readPending(prompt.profile);
    if (!pending && drive.isConnected()) {
      try { pending = await drive.restoreVault(prompt.profile); } catch {}
    }
    if (pending && isEnvelope(pending) && JSON.stringify(pending) !== JSON.stringify(prompt.envelope)) {
      try {
        const cloudRecords = await decrypt(prompt.profile,value,pending);
        const result = mergeVaultRecords(records, cloudRecords);
        records = result.records;
        mergedCloud = result.changed || Boolean(await store.readPending(prompt.profile));
        await store.clearPending(prompt.profile);
      } catch {
        // Cloud vault uses a different passphrase; keep local passwords untouched.
      }
    }
    if (prompt.record) {
      const record = prompt.record;
      const next = records.filter(item => item.origin !== record.origin || item.username !== record.username);
      const encrypted = await encrypt(prompt.profile,value,[...next,record]);
      if (vaultPrompt !== prompt) return {ok:false};
      await store.write(prompt.profile,encrypted);
      // The confirmation also authorizes an encrypted backup when Drive is already connected.
      if (drive.isConnected()) {
        try {
          await drive.backupVault(prompt.profile,encrypted);
        } catch {
          return {ok:true,notice:'Saved on this PC. Use Back up profile to retry the Google Drive backup.'};
        }
      }
      return {ok:true,notice:drive.isConnected() ? '' : 'Saved on this PC. Use Back up profile to save an encrypted copy to Google Drive.'};
    }
    if (mergedCloud) {
      const encrypted = await encrypt(prompt.profile,value,records);
      if (vaultPrompt !== prompt) return {ok:false};
      await store.write(prompt.profile,encrypted);
      prompt.envelope = encrypted;
      if (drive.isConnected()) {
        try { await drive.backupVault(prompt.profile,encrypted); } catch {}
      }
    }
    prompt.records = records;
    return {ok:true,records:records.map(({origin,username},index) => ({origin,username,index}))};
  } catch (error) {
    return {ok:false,message:error.message};
  } finally {
    prompt.saving = false;
  }
});

let cloudBusy = false;
ipcMain.handle('profile-cloud', async (event, action, data) => {
  if (event.sender !== home?.webContents || fileURLToPath(event.senderFrame.url) !== homePage) {
    return {ok:false, message:'Cloud backup is only available from Nour Browser Home.'};
  }
  if (action === 'vault-open') {
    const profile = await selectedProfile();
    if (!profile) return {ok:false,message:'Select a named profile first.'};
    try {
      return await showVault(profile) ? {ok:true} : {ok:false,message:'There are no saved passwords for this profile.'};
    } catch (error) {
      return {ok:false,message:error.message};
    }
  }
  if (action === 'config-status') {
    return {ok:true, configured: await drive.hasConfig(), connected: await drive.canAutoSync()};
  }
  if (action === 'sync') {
    if (!(await drive.canAutoSync()) || cloudBusy) return {ok:true, skipped:true};
    if (data?.version !== 1 || typeof data.profile !== 'string' || !data.profile) return {ok:false, message:'Invalid sync payload.'};
    cloudBusy = true;
    try {
      await drive.backup(data, {interactive:false});
      const envelope = await store.read(data.profile);
      if (envelope && !(await store.readPending(data.profile))) await drive.backupVault(data.profile, envelope, {interactive:false});
      return {ok:true};
    } catch (error) {
      return {ok:false, message:error.message};
    } finally {
      cloudBusy = false;
    }
  }
  if (cloudBusy) return {ok:false, message:'A Google Drive operation is already running.'};
  cloudBusy = true;
  try {
    if (action === 'select-config') {
      const selection = await dialog.showOpenDialog(window, {
        title: 'Select Google Desktop OAuth JSON',
        defaultPath: app.getPath('downloads'),
        filters: [{name: 'JSON files', extensions: ['json']}],
        properties: ['openFile']
      });
      if (selection.canceled || !selection.filePaths.length) return {ok:true, canceled:true};
      await drive.importConfig(selection.filePaths[0]);
      return {ok:true, configured:true};
    }
    if (action === 'connect') {
      await drive.authorize();
      let targetProfile = typeof data === 'string' ? data : '';
      let snapshot = targetProfile ? await drive.restore(targetProfile, true) : null;
      let envelope = targetProfile ? await drive.restoreVault(targetProfile) : null;
      // The newest backup of any profile is only a starting point when no profile was
      // chosen. A named profile without a backup of its own starts fresh: taking another
      // profile's backup would mix favorites, and its password vault (sealed to that other
      // profile's name) could never be opened under this one.
      if (!targetProfile) {
        snapshot = await drive.restoreLatest();
        if (snapshot?.profile) {
          targetProfile = snapshot.profile;
          envelope = await drive.restoreVault(snapshot.profile);
        }
      }
      if (snapshot && snapshot.profile !== targetProfile) snapshot = null;
      if (envelope && !isEnvelope(envelope)) throw new Error('The cloud password vault is invalid.');
      let vaultState = 'none';
      if (targetProfile) {
        const localEnvelope = await store.read(targetProfile);
        if (envelope) {
          if (!localEnvelope) {
            await store.write(targetProfile, envelope);
            vaultState = 'downloaded';
          } else if (JSON.stringify(localEnvelope) !== JSON.stringify(envelope)) {
            await store.writePending(targetProfile, envelope);
            vaultState = 'pending-merge';
          } else {
            vaultState = 'synced';
          }
        } else if (localEnvelope) {
          await drive.backupVault(targetProfile, localEnvelope);
          vaultState = 'uploaded';
        }
      }
      return {ok:true, profile: targetProfile || undefined, snapshot, vaultState};
    }
    else if (action === 'backup' && data?.version === 1 && typeof data.profile === 'string') {
      await drive.backup(data);
      const envelope = await store.read(data.profile);
      if (envelope && !(await store.readPending(data.profile))) await drive.backupVault(data.profile,envelope);
    } else if (action === 'restore' && typeof data === 'string') {
      let snapshot = await drive.restore(data,true);
      const envelope = await drive.restoreVault(data);
      if (snapshot && snapshot.profile !== data) snapshot = null;
      if (!snapshot && !envelope) throw new Error('No Google Drive backup was found for this profile name.');
      if (envelope && !isEnvelope(envelope)) throw new Error('The cloud password vault is invalid.');
      let vaultState = 'none';
      if (envelope) {
        const localEnvelope = await store.read(data);
        if (!localEnvelope) {
          await store.write(data, envelope);
          vaultState = 'downloaded';
        } else if (JSON.stringify(localEnvelope) !== JSON.stringify(envelope)) {
          await store.writePending(data, envelope);
          vaultState = 'pending-merge';
        } else {
          vaultState = 'synced';
        }
      }
      return {ok:true,snapshot,vaultState};
    }
    // (no 'vault-restore': the Home page never used it, and it let the page replace the
    // profile's saved-password vault with any file it passed in)
    else return {ok:false, message:'Invalid Google Drive operation.'};
    return {ok:true};
  } catch (error) {
    return {ok:false, message:error.message};
  } finally {
    cloudBusy = false;
  }
});

ipcMain.on('browser:action', (event, action, value) => {
  const onCard = event.sender === downloadsView?.webContents;
  if (!onCard && event.sender !== window?.webContents) return;
  try {
    if (fileURLToPath(event.senderFrame.url) !== (onCard ? downloadsPage : chromePage)) return;
  } catch {
    return;
  }
  if (onCard) {
    if (action === 'download:ready') publishDownloads();
    if (action === 'download:pin') {
      downloadsPinned = !downloadsPinned;
      if (downloadsPinned) {
        publishDownloads();
      } else {
        downloads.action('hide').then(() => attachedView?.webContents.focus()).catch(console.error);
      }
    }
    if (action === 'download:move' && downloadsView.getVisible()
        && Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
      const {x,y} = downloadsView.getBounds();
      downloadsPosition = {x:x+Math.round(value.x),y:y+Math.round(value.y)};
      layout();
      downloadsPosition = downloadsView.getBounds();
    }
    if (typeof action === 'string' && /^download:(hide|clear|open|folder|pause|resume|cancel)$/.test(action)) {
      downloads.action(action.slice('download:'.length),value).then(() => {
        if (action === 'download:hide') attachedView?.webContents.focus();
      }).catch(console.error);
    }
    return;
  }
  if (action === 'ready') {
    void publishState();
    downloads.refresh();
    if (chromeColors) window.webContents.send('browser:chrome-theme',chromeColors);
  }
  if (action === 'download:toggle') toggleDownloads().catch(console.error);
  if (action === 'quit') window.close();
  if (action === 'new') newTab();
  if (action === 'select') selectTab(tabs.find(tab => tab.id === value));
  if (action === 'close') closeTab(tabs.find(tab => tab.id === value));
  if (action === 'navigate' && typeof value === 'string') navigate(activeTab, searchAddress(value));
  if (['back','forward','home'].includes(action)) pageHistory(action);
  if (action === 'bookmark') bookmark().catch(console.error);
});

app.whenReady().then(async () => {
  if (secondCopy) return;
  if (!smokeTest && typeof app.configureHostResolver === 'function') {
    app.configureHostResolver({
      enableBuiltInResolver: true,
      secureDnsMode: 'automatic',
      secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query']
    });
  }
  const webSession = session.fromPartition('persist:nour-web');
  downloads = downloadManager(data => {
    downloadsState = data;
    publishDownloads();
  },{testDirectory:smokeTest ? path.join(app.getPath('userData'),'test-downloads') : undefined});
  webSession.on('will-download',downloads.start);
  session.defaultSession.on('will-download',downloads.start);
  // Honest identity: Electron's own user agent ("... NourBrowser/0.27.3 Chrome/x Electron/x
  // Safari/537.36") is kept as it is. Removing "Electron/x" made sites like Cloudflare see a
  // browser claiming to be Chrome that doesn't behave like Chrome, which they treat as a bot.
  const honestUserAgent = webSession.getUserAgent();
  if (process.argv.includes('--print-user-agent')) console.log('User agent: ' + honestUserAgent);
  const allowedWebPermissions = new Set([
    'storage-access',
    'top-level-storage-access',
    'persistent-storage',
    'clipboard-sanitized-write',
    // not 'clipboard-read': it let any site read the clipboard (copied passwords too)
    // without asking. Ctrl+V and the Paste menu still paste, as they are your own action.
    'fullscreen',
    'mediaKeySystem'
  ]);
  webSession.setPermissionRequestHandler((_contents,permission,reply) => reply(allowedWebPermissions.has(permission)));
  webSession.setPermissionCheckHandler((_contents,permission) => allowedWebPermissions.has(permission));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'File',submenu:[
      {label:'New Tab',accelerator:'Ctrl+T',click:() => newTab()},
      {label:'Close Tab',accelerator:'Ctrl+W',click:() => closeTab(activeTab)},
      {label:'Quit Nour Browser',accelerator:'Ctrl+Q',click:() => window.close()}
    ]},
    {role:'editMenu'},
    {label:'View',submenu:[
      {label:'Downloads',accelerator:'Ctrl+J',click:() => toggleDownloads().catch(console.error)},
      {id:'toggle-browser-fullscreen',label:'Toggle Fullscreen',accelerator:'F11',click:toggleBrowserFullscreen}
    ]},
    {label:'Navigate',submenu:[
      {label:'Add to Favorites',accelerator:'Ctrl+B',click:() => bookmark().catch(console.error)},
      {label:'Home',accelerator:'Ctrl+Shift+H',click:() => pageHistory('home')},
      {label:'Back',accelerator:'Alt+Left',click:() => pageHistory('back')},
      {label:'Forward',accelerator:'Alt+Right',click:() => pageHistory('forward')},
      {label:'Reload',accelerator:'Ctrl+R',click:() => attachedView?.webContents.reload()}
    ]}
  ]));
  await createWindow();
  if (!smokeTest) return;
  const assert = require('node:assert/strict');
  const firstHome = activeTab;
  await home.webContents.executeJavaScript("query.value = 'existing search draft'");
  const freshHome = newTab();
  await Promise.resolve();
  assert.equal(await home.webContents.executeJavaScript('query.value'),'');
  selectTab(firstHome);
  await Promise.resolve();
  assert.equal(await home.webContents.executeJavaScript('query.value'),'existing search draft');
  closeTab(freshHome);
  console.log('New Home tabs start with an empty search box and keep their own drafts.');
  if (process.argv.includes('--test-group-fonts')) {
    const results = await home.webContents.executeJavaScript(`(async () => {
      folders.push('Reading');
      render();
      const outfit = (await document.fonts.load('400 18px Outfit','Reading'))[0]?.status;
      const caprasimo = (await document.fonts.load('400 18px Caprasimo','Reading'))[0]?.status;
      const defaultFont = getComputedStyle(document.querySelector('.folder-tile .group-name')).fontFamily;
      openAppearance();
      const select = document.querySelector('#appearance-group-font');
      select.value = 'caprasimo';
      select.dispatchEvent(new Event('change'));
      const preview = getComputedStyle(document.querySelector('.preview-folder .group-name')).fontFamily;
      document.querySelector('#save-appearance').click();
      const folder = getComputedStyle(document.querySelector('.folder-tile .group-name')).fontFamily;
      openFolder('Reading');
      const headingFont = getComputedStyle(document.querySelector('#favorites-title')).fontFamily;
      openFolder('');
      return {outfit,caprasimo,defaultFont,preview,folder,headingFont,saved:readAppearance().groupFont};
    })()`);
    assert.equal(results.outfit,'loaded');
    assert.equal(results.caprasimo,'loaded');
    assert.match(results.defaultFont,/Outfit/);
    for (const value of [results.preview,results.folder,results.headingFont]) assert.match(value,/Caprasimo/);
    assert.equal(results.saved,'caprasimo');
    console.log('Both bundled group fonts loaded, previewed, and saved correctly.');
  }
  if (testWindowMode) {
    for (let attempt=0; attempt<30 && !window.isMaximized(); attempt++) {
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.equal(window.isMaximized(),true);
    assert.equal(window.isFullScreen(),false);
    assert.equal(attachedView.getBounds().y,86);
    const toggle = Menu.getApplicationMenu().getMenuItemById('toggle-browser-fullscreen');
    assert.equal(toggle.accelerator,'F11');
    toggle.click();
    assert.equal(window.isFullScreen(),true);
    toggle.click();
    assert.equal(window.isFullScreen(),false);
    console.log('Maximized startup, visible browser toolbar, and F11 fullscreen action passed.');
  }
  const server = require('node:http').createServer((req,res) => {
    if (req.url === '/attachment') {
      res.writeHead(200,{'Content-Type':'text/plain','Content-Disposition':'attachment; filename="nour-test.txt"'});
      res.end('Nour Browser download test');
      return;
    }
    res.setHeader('Content-Type','text/html');
    res.end('<title>Bookmark test</title><div id=movie_player class=html5-video-player style="position:relative;width:480px;height:240px"><video width=480 height=240></video></div><p>Test page</p>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  navigate(activeTab,url);
  await new Promise(resolve => activeTab.view.webContents.once('did-finish-load',resolve));
  const searchTargets = selectionSearches('  cafés & tea  ');
  assert.deepEqual(searchTargets.map(target => target.id),['google','youtube','images','maps','translate','wiki']);
  assert.equal(new URL(searchTargets[1].address).searchParams.get('search_query'),'cafés & tea');
  assert.equal(new URL(searchTargets[2].address).searchParams.get('tbm'),'isch');
  assert.equal(selectionSearches('   ').length,0);
  if (process.argv.includes('--test-context-menu')) {
    const contents = activeTab.view.webContents;
    const nativePopup = Menu.prototype.popup;
    let items;
    try {
      Menu.prototype.popup = function () {items=this.items;};
      await showPageContextMenu(contents,{isEditable:false,selectionText:'Nour Browser'});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),
        ['Copy','New Tab','Change Theme','Search Google','Search YouTube','Search Google Images','Search Google Maps','Translate with Google','Search Wikipedia']);
      await showPageContextMenu(contents,{isEditable:false,selectionText:''});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),['Copy','New Tab','Change Theme']);
      assert.equal(items[0].enabled,false);
      const themeItem = items.find(item => item.label === 'Change Theme');
      const blue = themeItem.submenu.getMenuItemById('blue');
      await blue.click();
      assert.equal(await home.webContents.executeJavaScript('desktopThemeMenu().active'),'blue');
      assert.equal(await window.webContents.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()"),'#f3f7fd');
      await showPageContextMenu(contents,{isEditable:true,selectionText:'private',editFlags:{canCut:true,canCopy:true,canPaste:true}});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),['Cut','Copy','Paste','New Tab','Change Theme']);
      const website = activeTab;
      items.find(item => item.label === 'New Tab').click();
      const newHome = activeTab;
      assert.equal(newHome.atHome,true);
      assert.notEqual(newHome,website);
      await showPageContextMenu(home.webContents,{isEditable:false,selectionText:''});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),['Copy','New Tab','Change Theme']);
      closeTab(newHome);
    } finally {
      Menu.prototype.popup = nativePopup;
    }
    console.log('Selected text context menu and search destinations passed.');
  }
  if (process.argv.includes('--test-web-typography')) {
    const page = activeTab.view.webContents;
    const defaultFont = await page.executeJavaScript("getComputedStyle(document.querySelector('p')).fontFamily");
    async function change(font,weight) {
      await home.webContents.executeJavaScript(`(() => {
        document.querySelector('#open-appearance').click();
        const font = document.querySelector('#website-body-font');
        const weight = document.querySelector('#website-body-weight');
        font.value = ${JSON.stringify(font)};
        weight.value = ${JSON.stringify(weight)};
        font.dispatchEvent(new Event('change'));
        weight.dispatchEvent(new Event('change'));
        document.querySelector('#save-appearance').click();
      })()`);
      for (let attempt=0; attempt<30; attempt++) {
        const expected = weight === 'default' ? '400' : weight;
        const rendered = await page.executeJavaScript("getComputedStyle(document.querySelector('p')).fontWeight");
        if (rendered === expected) break;
        await new Promise(resolve => setTimeout(resolve,100));
      }
      return page.executeJavaScript("(() => {const style=getComputedStyle(document.querySelector('p'));return [style.fontFamily,style.fontWeight];})()");
    }
    assert.deepEqual(await change('mono','700'),['ui-monospace, monospace','700']);
    assert.deepEqual(await change('mono','400'),['ui-monospace, monospace','400']);
    const saved = await home.webContents.executeJavaScript("readAppearance().websiteFont");
    assert.equal(saved,'mono');
    for (const [id,family] of [['outfit','Outfit'],['caprasimo','Caprasimo']]) {
      await change(id,'400');
      await activeTab.stylePage.pending;
      const fontState = await page.executeJavaScript(`(async () => {
        const loaded = await document.fonts.load('400 16px ' + ${JSON.stringify(family)},'Test page');
        return [getComputedStyle(document.querySelector('p')).fontFamily,loaded[0]?.status];
      })()`);
      assert.match(fontState[0],new RegExp(family));
      assert.equal(fontState[1],'loaded');
    }
    const defaultStyle = await change('default','default');
    await activeTab.stylePage.pending;
    assert.equal(await page.executeJavaScript("getComputedStyle(document.querySelector('p')).fontFamily"),defaultFont);
    assert.equal(defaultStyle[1],'400');
    console.log('Website body font, bold, regular, and reset passed in a real website tab.');
  }
  if (process.argv.includes('--test-video')) {
    const contents = activeTab.view.webContents;
    for (const expected of [true,false]) {
      await contents.executeJavaScript(`window.fullscreenTest = new Promise(resolve => {
        const video = document.querySelector('video');
        const observer = new MutationObserver(() => {
          observer.disconnect();
          resolve(video.hasAttribute('data-nour-expanded'));
        });
        observer.observe(video,{attributes:true,attributeFilter:['data-nour-expanded']});
        setTimeout(() => { observer.disconnect(); resolve('no fullscreen change'); },2500);
      }); void 0;`);
      contents.focus();
      for (const clickCount of [1,2]) {
        contents.sendInputEvent({type:'mouseDown',x:80,y:100,button:'left',clickCount});
        contents.sendInputEvent({type:'mouseUp',x:80,y:100,button:'left',clickCount});
      }
      assert.equal(await contents.executeJavaScript('window.fullscreenTest'),expected);
    }
    console.log('Video double-click toggled fullscreen in the desktop tab.');
  }
  await bookmark();
  assert.equal(await home.webContents.executeJavaScript('desktopIsFavorite(' + JSON.stringify(url) + ')'),true);
  const previous = activeTab;
  newTab();
  assert.equal(tabs.length,2);
  assert.equal(attachedView,home);
  assert.equal(addressOf(activeTab),'');
  const savedIcon = await home.webContents.executeJavaScript(`(async () => {
    const edit = [...document.querySelectorAll('.edit-favorite-icon')].find(
      button => button.getAttribute('aria-label') === 'Edit Bookmark test'
    );
    const card = edit.closest('.favorite-card');
    const link = card.querySelector('.favorite-link');
    const icon = link.querySelector('.favorite-icon');
    // each step answers with what went wrong, so a failure says where it broke
    if (getComputedStyle(icon).width !== '112px' || getComputedStyle(icon).height !== '112px'
        || link.lastElementChild.textContent !== 'Bookmark test' || link.querySelector('small'))
      return 'favorite card: icon ' + getComputedStyle(icon).width + ' x ' + getComputedStyle(icon).height
        + ', label "' + link.lastElementChild.textContent + '", small: ' + Boolean(link.querySelector('small'));
    edit.click();
    const dialog = document.querySelector('#favorite-icon-dialog');
    // the dialog edits the name as well as the icon now, so the name field takes focus first
    if (!dialog.open || document.activeElement.id !== 'icon-edit-name')
      return 'icon dialog open: ' + dialog.open + ', focus on: ' + document.activeElement.id;
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 80;
    const drawing = canvas.getContext('2d');
    drawing.fillStyle = '#fff';
    drawing.fillRect(0,0,200,80);
    drawing.fillStyle = '#123456';
    drawing.fillRect(80,20,40,40);
    drawing.fillStyle = '#fff';
    drawing.fillRect(95,35,10,10);
    const image = await new Promise(resolve => canvas.toBlob(resolve));
    const transfer = new DataTransfer();
    transfer.items.add(new File([image],'screenshot.png',{type:'image/png'}));
    dialog.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
    const preview = document.querySelector('#icon-edit-status');
    if (!preview.textContent) await new Promise(resolve => {
      const observer = new MutationObserver(() => {observer.disconnect();resolve();});
      observer.observe(preview,{childList:true});
      setTimeout(() => {observer.disconnect();resolve();},3000);
    });
    const toggle = document.querySelector('#trim-icon-background');
    if (!toggle.checked || toggle.disabled)
      return 'trim switch checked: ' + toggle.checked + ', disabled: ' + toggle.disabled + ', status: ' + preview.textContent;
    async function pixelAt(data,x,y) {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const sample = document.createElement('canvas');
      sample.width = sample.height = 160;
      const context = sample.getContext('2d');
      context.drawImage(bitmap,0,0);
      bitmap.close();
      return [...context.getImageData(x,y,1,1).data];
    }
    const trimmed = iconEdit.draft;
    const samples = [await pixelAt(trimmed,12,80),await pixelAt(trimmed,0,80),await pixelAt(trimmed,80,80)];
    if (samples[0][0] !== 18 || samples[1][3] !== 0 || samples[2].some(value => value !== 255))
      return 'trimmed icon pixels (12,80) (0,80) (80,80): ' + JSON.stringify(samples);
    toggle.click();
    const untrimmed = await pixelAt(iconEdit.draft,12,80);
    if (untrimmed.some(value => value !== 255)) return 'untrimmed icon pixel (12,80): ' + JSON.stringify(untrimmed);
    toggle.click();
    document.querySelector('#save-favorite-icon').click();
    const saved = read(profileKey('fieldnote-favorites'),[]).find(item => item.name === 'Bookmark test');
    return !dialog.open && isCustomIcon(saved?.customIcon)
      || 'after Save: dialog open: ' + dialog.open + ', saved icon: ' + String(saved?.customIcon).slice(0,40)
        + ', status: ' + document.querySelector('#icon-edit-status').textContent;
  })()`);
  assert.equal(savedIcon,true);
  const tabCount = await window.webContents.executeJavaScript(`new Promise(resolve => {
    const list = document.querySelector('#tab-list');
    const observer = new MutationObserver(() => {
      if (list.children.length === 1) {observer.disconnect();resolve(list.children.length);}
    });
    observer.observe(list,{childList:true});
    list.lastElementChild.dispatchEvent(new MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true}));
    setTimeout(() => {observer.disconnect();resolve(list.children.length);},3000);
  })`);
  assert.equal(tabCount,1);
  assert.equal(activeTab,previous);
  assert.equal(addressOf(activeTab),url);
  console.log('Screenshot paste, background trimming, saving, and middle-click tab closing passed.');
  const speedText = await window.webContents.executeJavaScript(`new Promise(resolve => {
    const output = document.querySelector('#download-speed');
    const hasSample = () => /^\\d/.test(output.textContent);
    if (hasSample()) return resolve(output.textContent);
    const observer = new MutationObserver(() => {
      if (hasSample()) { observer.disconnect(); resolve(output.textContent); }
    });
    observer.observe(output,{childList:true});
    setTimeout(() => { observer.disconnect(); resolve(output.textContent); },3500);
  })`);
  if (!process.argv.includes('--allow-unavailable-network')) assert.match(speedText,/^\d+\.\d{2} MB\/s$/);
  activeTab.view.webContents.downloadURL(new URL('attachment',url).href);
  for (let attempt=0; attempt<35 && !downloads.snapshot().entries.some(entry => entry.state === 'completed'); attempt++) {
    await new Promise(resolve => setTimeout(resolve,100));
  }
  assert.equal(downloads.snapshot().entries[0]?.state,'completed');
  assert.equal(readFileSync(path.join(app.getPath('userData'),'test-downloads','nour-test.txt'),'utf8'),
    'Nour Browser download test');
  assert.equal(downloadsView.getVisible(),false);
  await downloads.action('toggle');
  assert.equal(downloadsView.getVisible(),true);
  assert.equal(await downloadsView.webContents.executeJavaScript("document.querySelector('#downloads-list').textContent.includes('nour-test.txt')"),true);
  assert.equal(attachedView.getBounds().width,window.getContentBounds().width);
  const originalX = downloadsView.getBounds().x;
  await downloadsView.webContents.executeJavaScript("window.browser.action('download:move',{x:-50,y:20})");
  for (let attempt=0; attempt<20 && downloadsView.getBounds().x === originalX; attempt++) {
    await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.equal(downloadsView.getBounds().x,originalX-50);
  const offGlow = await downloadsView.webContents.executeJavaScript("getComputedStyle(document.querySelector('.pin-led')).boxShadow");
  await downloadsView.webContents.executeJavaScript("document.querySelector('#downloads-pin').click()");
  for (let attempt=0; attempt<20 && !downloadsPinned; attempt++) {
    await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.equal(downloadsPinned,true);
  const onGlow = await downloadsView.webContents.executeJavaScript("getComputedStyle(document.querySelector('.pin-led')).boxShadow");
  assert.notEqual(onGlow,offGlow);
  const pageWithDownload = activeTab;
  const temporaryTab = newTab();
  assert.equal(downloadsView.getVisible(),true);
  selectTab(pageWithDownload);
  closeTab(temporaryTab);
  await downloadsView.webContents.executeJavaScript("document.querySelector('#downloads-pin').click()");
  for (let attempt=0; attempt<20 && downloadsView.getVisible(); attempt++) {
    await new Promise(resolve => setTimeout(resolve,50));
  }
  assert.equal(downloadsPinned,false);
  assert.equal(downloadsView.getVisible(),false);
  await downloads.action('toggle');
  assert.equal(downloadsView.getVisible(),true);
  assert.equal(downloadsPinned,false);
  await downloads.action('hide');
  console.log('Glass Card overlay, dragging, pinning, and hiding on LED off passed.');
  console.log('A real HTTP attachment was saved and appeared in Downloads.');
  if (process.argv.includes('--test-youtube-picker')) {
    const contents = activeTab.view.webContents;
    const preload = readFileSync(videoPreload,'utf8');
    const start = preload.indexOf('function installYouTubeDownloadButton');
    const end = preload.indexOf("\nif (location.protocol === 'https:'",start);
    const install = preload.slice(start,end);
    await contents.executeJavaScript(install + "\ninstallYouTubeDownloadButton(() => { window.downloadControlClicked = true; },() => true);");
    await contents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const position = await contents.executeJavaScript(`(() => {
      const player = document.querySelector('#movie_player');
      const button = player.querySelector('nour-player-download');
      const rect = button.getBoundingClientRect();
      return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2),
        offset:Math.round(player.getBoundingClientRect().right-rect.right)};
    })()`);
    assert.equal(position.offset,16);
    contents.focus();
    contents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:position.x,y:position.y});
    contents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:position.x,y:position.y});
    for (let attempt=0; attempt<20; attempt++) {
      if (await contents.executeJavaScript('window.downloadControlClicked === true')) break;
      await new Promise(resolve => setTimeout(resolve,50));
    }
    assert.equal(await contents.executeJavaScript('window.downloadControlClicked === true'),true);
    console.log('The floating download control appeared on the player and accepted a click.');
    app.setPath('documents',app.getPath('userData'));
    const videoUrl = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
    const prefetched = availableYouTubeResolutions(videoUrl,{background:true});
    assert.equal(availableYouTubeResolutions(videoUrl,{background:true}),prefetched);
    assert.deepEqual((await prefetched).heights,[1080,360]);
    showYouTubePicker(videoUrl);
    const picker = youtubePicker;
    assert.equal(picker.info,prefetched);
    await new Promise(resolve => picker.dialog.webContents.once('did-finish-load',resolve));
    const resolution = await picker.dialog.webContents.executeJavaScript(`new Promise(resolve => {
      const options = document.querySelector('#choices');
      const check = () => options.querySelector('input:checked')?.value;
      if (check()) return resolve(check());
      const observer = new MutationObserver(() => {
        if (check()) { observer.disconnect(); resolve(check()); }
      });
      observer.observe(options,{childList:true});
      setTimeout(() => {observer.disconnect();resolve(check());},4000);
    })`);
    assert.equal(resolution,'1080');
    await picker.dialog.webContents.executeJavaScript("document.querySelector('#save').click(); true");
    for (let attempt=0; attempt<40 && !downloads.snapshot().entries.some(entry => entry.name === 'Fixture video.mp4'); attempt++) {
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.equal(readFileSync(path.join(picker.directory,'Fixture video.mp4'),'utf8'),'resolution 1080');
    assert.match(picker.directory,/MYVIDEOS[/]\d{4}\.\d{2}\.\d{2} VIDEOS$/);
    assert.equal(downloads.snapshot().entries.find(entry => entry.name === 'Fixture video.mp4').state,'completed');
    console.log('The YouTube popup reused prefetched resolutions, chose 1080p, and saved a test file.');
    if (process.argv.includes('--test-youtube-auto')) {
      const count = downloads.snapshot().entries.length;
      while (youtubePicker) await new Promise(resolve => setTimeout(resolve,25));
      const autoUrl = 'https://www.youtube.com/watch?v=YE7VzlLtp-4';
      await availableYouTubeResolutions(autoUrl);
      showYouTubePicker(autoUrl);
      const configurator = youtubePicker.dialog;
      await new Promise(resolve => configurator.webContents.once('did-finish-load',resolve));
      await configurator.webContents.executeJavaScript("window.videoDownload.request('auto',true)");
      await new Promise(resolve => {
        configurator.once('closed',resolve);
        configurator.close();
      });
      showYouTubePicker(autoUrl);
      const cancel = youtubePicker.dialog;
      await new Promise(resolve => cancel.webContents.once('did-finish-load',resolve));
      for (let tries=0;tries<20;tries++) {
        if (await cancel.webContents.executeJavaScript("!document.querySelector('#stop-auto').hidden")) break;
        await new Promise(resolve => setTimeout(resolve,50));
      }
      assert.equal(await cancel.webContents.executeJavaScript("!document.querySelector('#stop-auto').hidden"),true);
      await cancel.webContents.executeJavaScript("document.querySelector('#stop-auto').click()");
      assert.equal(await cancel.webContents.executeJavaScript("document.querySelector('#stop-auto').hidden"),true);
      assert.equal(downloads.snapshot().entries.length,count);
      await new Promise(resolve => {
        cancel.once('closed',resolve);
        cancel.close();
      });
      const firstInPlaylist = videoUrl + '&list=PLNourBrowserFixture';
      const nextInPlaylist = autoUrl + '&list=PLNourBrowserFixture';
      await noteYouTubePlayback(activeTab,firstInPlaylist,() => videoUrl);
      await noteYouTubePlayback(activeTab,nextInPlaylist,() => autoUrl);
      assert.equal(youtubePicker,undefined,'A manual skip should not start auto-download');
      await noteYouTubePlayback(activeTab,firstInPlaylist,() => videoUrl);
      await downloads.action('hide');
      const playlistTab = activeTab;
      noteYouTubeFinished(playlistTab,firstInPlaylist);
      const temporaryHome = newTab();
      await noteYouTubePlayback(playlistTab,nextInPlaylist,() => autoUrl);
      assert.equal(youtubePicker,undefined);
      assert.equal(downloads.snapshot().open,false);
      assert.equal(downloads.snapshot().entries.length,count+1);
      for (let tries=0;tries<60 && downloads.snapshot().running;tries++) {
        await new Promise(resolve => setTimeout(resolve,100));
      }
      assert.equal(downloads.snapshot().entries[0]?.state,'completed');
      assert.equal(downloadsView.getVisible(),false);
      closeTab(temporaryHome);
      console.log('Playlist completion downloaded the next video in a background tab without opening any popup.');
    }
  }
  console.log('Network speed status bar, desktop tabs, HTTP navigation, and profile bookmarking passed.');
  if (process.argv.includes('--test-vault')) {
    const profile = 'Vault test';
    await showVault(profile,{origin:'https://example.test',username:'demo',password:'test-only-secret'});
    const prompt = vaultPrompt.dialogWindow;
    const saved = await prompt.webContents.executeJavaScript("window.vault.request('submit','test-only-vault-passphrase')");
    assert.equal(saved.ok,true);
    const envelope = await store.read(profile);
    assert.equal(isEnvelope(envelope),true);
    assert.equal(JSON.stringify(envelope).includes('test-only-secret'),false);
    await assert.rejects(decrypt(profile,'wrong passphrase',envelope),/did not unlock/);
    await assert.rejects(decrypt('Another profile','test-only-vault-passphrase',envelope),/did not unlock/);
    assert.equal((await decrypt(profile,'test-only-vault-passphrase',envelope))[0].password,'test-only-secret');
    prompt.close();
    console.log('Vault dialog, encrypted storage, wrong-passphrase rejection, and profile isolation passed.');
  }
  // Home must still come up when its saved data is damaged (half-written, or edited by hand):
  // the good entries are kept, and the rest falls back to the defaults.
  await home.webContents.executeJavaScript(`(() => {
    localStorage.setItem('nour-browser-profiles','{"not":"a list"}');
    localStorage.setItem('fieldnote-theme','{"palette":"pine","font":"no-such-font","heading":7,"size":"huge","colors":null}');
    localStorage.setItem('fieldnote-favorites','[null,5,"text",{"name":"Kept","url":"https://example.test/"},'
      + '{"name":"Bad address","url":"not an address"},{"name":2}]');
    localStorage.setItem('fieldnote-folders','"not a list"');
    localStorage.setItem('fieldnote-grid','"not a grid"');
    localStorage.setItem('nour-browser-history','[{"at":"soon","url":5},null,'
      + JSON.stringify({at:Date.now(),url:'https://example.test/',label:'Kept'}) + ']');
    return true;
  })()`);
  const homeReloaded = new Promise(resolve => home.webContents.once('did-finish-load',resolve));
  home.webContents.reload();
  await homeReloaded;
  const damagedHome = await home.webContents.executeJavaScript(`({
    names:[...document.querySelectorAll('.favorite-card .favorite-link')].map(link => link.lastElementChild.textContent),
    font:appearance.font, size:appearance.size, favorite:desktopIsFavorite('https://example.test/'),
    history:recentHistory().length
  })`);
  assert.deepEqual(damagedHome,{names:['Kept'],font:'system',size:16,favorite:true,history:1});
  console.log('Home came up with damaged saved data, keeping the good entries.');
  server.close();
  if (process.argv.includes('--test-close-window')) {
    window.once('closed',() => console.log('The Quit button closed the browser window.'));
    await window.webContents.executeJavaScript("document.querySelector('#quit-browser').click(); true");
    return;
  }
  if (process.argv.includes('--test-close-last-tab')) {
    window.once('closed',() => console.log('Closing the last tab closed the browser window.'));
    await window.webContents.executeJavaScript("document.querySelector('.tab button:last-child').click(); true");
    return;
  }
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
app.on('window-all-closed', () => app.quit());
