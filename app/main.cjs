const {app, BrowserWindow, Menu, WebContentsView, clipboard, dialog, ipcMain, nativeTheme, session} = require('electron');
const path = require('node:path');
const drive = require('./drive.cjs');
// vault.cjs: only to move passwords saved the old way (behind a passphrase) to the new store
const {vaultStore,decrypt} = require('./vault.cjs');
const {passwordStore,passwordOrigin} = require('./passwords.cjs');
const {watchNetworkSpeed} = require('./network-speed.cjs');
const {downloadManager} = require('./downloads.cjs');
const youtube = require('./youtube-download.cjs');
const {installTorrents,isTorrent,isMagnet} = require('./torrents.cjs');
let torrents;
function torrentURL(value) {
  try { return Boolean(torrents && webAddress(value) && isTorrent(new URL(value).pathname)); }
  catch { return false; }
}
const {selectionSearches} = require('./selection-search.cjs');
const {fileURLToPath} = require('node:url');
const {readFileSync} = require('node:fs');

app.setName('Nour Browser');
const windowsVPN = process.platform === 'win32';
let vpn;
if (windowsVPN) {
  app.commandLine.appendSwitch('force-webrtc-ip-handling-policy','disable_non_proxied_udp');
  app.commandLine.appendSwitch('disable-quic');
  app.commandLine.appendSwitch('dns-prefetch-disable');
}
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
  app.on('second-instance', (_event,argv) => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    torrents?.openArgument(argv);
    if (argv.includes('--vpn')) vpn?.show();
  });
}
const appIcon = path.join(__dirname,'nour-browser.png');
const homePage = path.join(__dirname, 'home.html');
const passwordsPage = path.join(__dirname,'passwords.html');
const passwordsPreload = path.join(__dirname,'passwords-preload.cjs');
const bundledWebsiteFonts = [...readFileSync(homePage,'utf8').matchAll(/@font-face\s*\{[^}]+\}/g)].map(match => match[0]);
const chromePage = path.join(__dirname, 'chrome.html');
const youtubePage = path.join(__dirname,'youtube-picker.html');
const youtubeExecutable = smokeTest && process.env.NOUR_TEST_YOUTUBE_EXECUTABLE
  ? process.env.NOUR_TEST_YOUTUBE_EXECUTABLE : path.join(__dirname,'tools',process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const downloadsPage = path.join(__dirname, 'downloads-glass.html');
const chromePreload = path.join(__dirname, 'chrome-preload.cjs');
const autocorrectPreload = path.join(__dirname, 'autocorrect.js');
const autocorrectScript = readFileSync(autocorrectPreload, 'utf8');
const videoPreload = path.join(__dirname, 'video-fullscreen.js');
const videoQuality = readFileSync(path.join(__dirname, 'video-quality.js'), 'utf8');
const frameFullscreen = readFileSync(videoPreload, 'utf8').split('// Electron preload entry point')[0]
  + '\ninstallVideoFullscreen();';
const preferences = {contextIsolation:true, sandbox:true, nodeIntegration:false, spellcheck:true, disableHtmlFullscreenWindowResize:true};
const SINGLE_TOP = 86;
const SPLIT_TOP = 114;
const SPLIT_DIVIDER = 5;
const tabs = [];
const panes = [
  {index:0, tabs, activeTab:null, attachedView:null, home:null, homeReady:null, suggestionHeight:0},
  {index:1, tabs:[], activeTab:null, attachedView:null, home:null, homeReady:null, suggestionHeight:0}
];
let splitScreen = false;
let splitRatio = 0.5;
let activePaneIndex = 0;
let window;
let home;
let attachedView;
let activeTab;
let nextId = 1;
let stateVersion = 0;
let homeReady;
const isHomeContents = contents => Boolean(contents)
  && (contents === panes[0].home?.webContents || contents === panes[1].home?.webContents);
const visiblePanes = () => splitScreen ? panes : [panes[0]];
const allTabs = () => splitScreen ? [...panes[0].tabs, ...panes[1].tabs] : panes[0].tabs;
const findTabById = id => panes[0].tabs.find(tab => tab.id === id) || panes[1].tabs.find(tab => tab.id === id);
const paneOfTab = tab => panes[1].tabs.includes(tab) ? panes[1] : panes[0].tabs.includes(tab) ? panes[0] : null;
function paneOfContents(contents) {
  if (!contents) return null;
  for (const pane of visiblePanes()) {
    if (pane.home?.webContents === contents || pane.tabs.some(tab => tab.view?.webContents === contents)) return pane;
  }
  return null;
}
function syncActiveGlobals() {
  const pane = panes[splitScreen ? activePaneIndex : 0];
  activeTab = pane.activeTab;
  attachedView = pane.attachedView;
}
function setActivePane(index, publish = true) {
  const next = splitScreen && index === 1 ? 1 : 0;
  if (activePaneIndex === next) {
    syncActiveGlobals();
    return;
  }
  activePaneIndex = next;
  syncActiveGlobals();
  if (publish) void publishState();
}
function splitGeometry(totalWidth) {
  const usable = Math.max(0, totalWidth - SPLIT_DIVIDER);
  const leftWidth = Math.round(usable * splitRatio);
  return {leftWidth, rightX:leftWidth + SPLIT_DIVIDER, rightWidth:Math.max(0, usable - leftWidth)};
}
let downloads;
let downloadsView;
let downloadsState = {open:false,running:0,entries:[]};
let downloadsPosition;
let downloadsPinned = false;
let youtubePicker;
let websiteStylesheet = '';
// The look chosen on Home. Nour's own look (Auto, Light, Dark) is in nour.css, which every
// local page loads and which follows nativeTheme. A colour theme is worn on top of it: its
// colours are given to the toolbar, Downloads, VPN, Torrents… as they load and when it changes.
let themeColors;
const worn = new WeakMap();
function dress(contents) {
  if (contents.isDestroyed() || isHomeContents(contents) || contents.session !== session.defaultSession) return;
  const previous = worn.get(contents);
  const css = themeColors && ':root{color-scheme:' + themeColors.scheme + ';'
    + themeColors.roles.map(([role,color]) => '--' + role + ':' + color).join(';') + '}';
  worn.set(contents,(async () => {
    const key = await previous;
    if (key) await contents.removeInsertedCSS(key);
    return css ? contents.insertCSS(css) : '';
  })().catch(() => ''));
}
app.on('web-contents-created',(_event,contents) => contents.on('dom-ready',() => {
  worn.delete(contents);
  dress(contents);
}));
const isDark = () => themeColors ? themeColors.scheme === 'dark' : nativeTheme.shouldUseDarkColors;
const surfaceColor = () => isDark() ? '#323232' : '#ffffff';
// Windows draws the minimise, maximise and close buttons over the toolbar's first row
const windowButtons = () => ({color:'#00000000',symbolColor:isDark() ? '#d6d6d6' : '#3a4047',height:39});
function refreshLook() {
  for (const contents of require('electron').webContents.getAllWebContents()) dress(contents);
  if (window && !window.isDestroyed()) window.setTitleBarOverlay?.(windowButtons());
}
nativeTheme.on('updated',refreshLook);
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
  return tab?.atHome ? '' : webAddress(tab?.view?.webContents.getURL()) || tab?.pending || tab?.lazyUrl || '';
}

async function paneSnapshot(pane) {
  const tab = pane.activeTab;
  if (!tab) return {tabs:[], active:0, url:'', saved:false, back:false, forward:false};
  const url = addressOf(tab);
  let saved = false;
  if (url) {
    try {
      await homeReady;
      saved = await home.webContents.executeJavaScript('desktopIsFavorite(' + JSON.stringify(url) + ')');
    } catch {}
  }
  const navigation = tab.view?.webContents.navigationHistory;
  const hasPage = Boolean(tab.view || tab.lazyUrl);
  return {
    tabs:pane.tabs.map(item => ({
      id:item.id,
      home:item.atHome,
      title:item.atHome ? 'Home' : item.title || item.pending || item.lazyUrl || 'Loading…'
    })),
    active:tab.id,
    url,
    saved,
    back:!tab.atHome && hasPage,
    forward:tab.atHome ? hasPage : Boolean(navigation?.canGoForward())
  };
}

async function publishState() {
  if (!window || window.isDestroyed() || !panes[0].activeTab) return;
  const version = ++stateVersion;
  const splitItem = Menu.getApplicationMenu()?.getMenuItemById('toggle-split-screen');
  if (splitItem) splitItem.checked = splitScreen;
  const paneStates = splitScreen
    ? await Promise.all([paneSnapshot(panes[0]), paneSnapshot(panes[1])])
    : [await paneSnapshot(panes[0])];
  if (version !== stateVersion || window.isDestroyed()) return;
  const current = paneStates[splitScreen ? activePaneIndex : 0] || paneStates[0];
  window.webContents.send('browser:state', {
    version:app.getVersion(),
    torrentsAvailable:Boolean(torrents),
    split:splitScreen,
    splitRatio,
    activePane:splitScreen ? activePaneIndex : 0,
    panes:paneStates,
    ...current
  });
}
// "Press Esc to exit full screen", drawn by the browser above the page when a page takes
// the whole screen, so a page can't hide it or pass off a fake browser bar as real.
const fullscreenHintPage = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'
  + '<style>html,body{margin:0;height:100%;background:transparent;display:grid;place-items:center;'
  + 'font:13px Inter,"Segoe UI Variable Text","Segoe UI",sans-serif;user-select:none}div{padding:10px 18px;border-radius:999px;'
  + 'background:rgba(42,42,42,.95);color:#fff;box-shadow:0 3px 20px rgba(0,0,0,.4)}</style>'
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
function fullscreenVideoTab() {
  for (const pane of visiblePanes()) {
    if (pane.activeTab?.videoFullscreen && !pane.activeTab.atHome) return pane.activeTab;
  }
  return null;
}
function toggleBrowserFullscreen() {
  const videoTab = fullscreenVideoTab();
  if (videoTab) {
    const contents = videoTab.view?.webContents;
    contents?.send('leave-video-fullscreen');
    contents?.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
    videoTab.videoFullscreen = false;
  } else {
    browserFullscreen = !browserFullscreen;
  }
  setWindowFullscreen();
  layout();
}
function raiseOverlays() {
  if (!window || window.isDestroyed()) return;
  const children = window.contentView.children;
  const topPaneIndex = Math.max(...visiblePanes().map(pane => children.indexOf(pane.attachedView)));
  for (const overlay of [downloadsView, passwordBubble?.view, microphone?.asking()?.view, fullscreenHint]) {
    if (!overlay) continue;
    const idx = children.indexOf(overlay);
    if (idx >= 0 && idx < topPaneIndex) window.contentView.addChildView(overlay);
  }
}
function layout() {
  if (!window || window.isDestroyed() || !panes[0].attachedView) return;
  const {width, height} = window.getContentBounds();
  placeFullscreenHint();
  const videoTab = fullscreenVideoTab();
  const baseTop = videoTab ? 0 : splitScreen ? SPLIT_TOP : SINGLE_TOP;
  const bottom = baseTop === 0 ? 0 : 32;
  if (videoTab) {
    for (const pane of visiblePanes()) {
      if (!pane.attachedView) continue;
      if (pane.activeTab === videoTab) {
        pane.attachedView.setVisible(true);
        pane.attachedView.setBounds({x:0,y:0,width,height});
      } else {
        pane.attachedView.setVisible(false);
      }
    }
  } else if (!splitScreen) {
    const top = SINGLE_TOP + panes[0].suggestionHeight;
    panes[0].attachedView.setVisible(true);
    panes[0].attachedView.setBounds({x:0,y:top,width,height:Math.max(0,height-top-bottom)});
  } else {
    const {leftWidth, rightX, rightWidth} = splitGeometry(width);
    const top0 = SPLIT_TOP + panes[0].suggestionHeight;
    const top1 = SPLIT_TOP + panes[1].suggestionHeight;
    panes[0].attachedView.setVisible(true);
    panes[0].attachedView.setBounds({x:0,y:top0,width:leftWidth,height:Math.max(0,height-top0-bottom)});
    if (panes[1].attachedView) {
      panes[1].attachedView.setVisible(true);
      panes[1].attachedView.setBounds({x:rightX,y:top1,width:rightWidth,height:Math.max(0,height-top1-bottom)});
    }
  }
  if (!downloadsView) return;
  const visible = downloadsState.open && baseTop !== 0;
  downloadsView.setVisible(visible);
  placePasswordBubble();
  microphone?.place();
  if (!visible) {
    raiseOverlays();
    return;
  }
  const cardWidth = Math.min(420,width);
  const cardHeight = Math.max(0,Math.min(440,height-baseTop-bottom,145 + downloadsState.entries.length*72));
  const desired = downloadsPosition || {x:width-cardWidth-12,y:baseTop};
  const x = Math.max(0,Math.min(width-cardWidth,desired.x));
  const y = Math.max(baseTop,Math.min(height-bottom-cardHeight,desired.y));
  downloadsView.setBounds({x,y,width:cardWidth,height:cardHeight});
  raiseOverlays();
  placePasswordBubble();
  microphone?.place();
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
function materializeLazyTab(tab) {
  if (!tab || tab.atHome || tab.view || !tab.lazyUrl) return;
  const url = tab.lazyUrl;
  tab.lazyUrl = '';
  tab.view = createWebView(tab);
  tab.pending = url;
  tab.view.webContents.loadURL(url).catch(error => {
    if (error.code === 'ERR_ABORTED' || !tab.view?.webContents || tab.view.webContents.isDestroyed()) return;
    tab.pending = '';
    tab.title = 'Page unavailable';
    tab.view.webContents.loadURL('data:text/plain;charset=utf-8,Unable%20to%20load%20this%20page.').catch(() => {});
    void publishState();
  });
}
function selectTabInPane(pane, tab, focus = true) {
  if (!pane || !tab || !pane.tabs.includes(tab)) return;
  if (tab !== pane.activeTab) {
    hideUnpinnedDownloads();
    if (pane.suggestionHeight) { pane.suggestionHeight = 0; layout(); }
  }
  // the "Save password?" card belongs to the page you signed in on
  if (passwordBubble && passwordBubble.pane === pane && (passwordBubble.tab !== tab || tab.atHome)) closePasswordBubble();
  if (pane.activeTab && (tab !== pane.activeTab || tab.atHome) && pane.activeTab.videoFullscreen) {
    pane.activeTab.videoFullscreen = false;
    pane.activeTab.view?.webContents.send('leave-video-fullscreen');
    setWindowFullscreen();
  }
  if (!tab.atHome) materializeLazyTab(tab);
  pane.activeTab = tab;
  const next = tab.atHome ? pane.home : tab.view;
  if (next !== pane.attachedView) {
    if (microphone?.asking()?.contents === pane.attachedView?.webContents) microphone.dismiss();
    if (pane.attachedView && window && !window.isDestroyed()) window.contentView.removeChildView(pane.attachedView);
    pane.attachedView = next;
    if (next && window && !window.isDestroyed()) window.contentView.addChildView(next);
  }
  if (focus || !splitScreen) activePaneIndex = pane.index;
  syncActiveGlobals();
  layout();
  if (tab.atHome && pane.homeReady) {
    pane.homeReady.then(() => {
      if (pane.activeTab === tab && tab.atHome && !pane.home.webContents.isDestroyed()) {
        return pane.home.webContents.executeJavaScript('desktopActivateHomeTab(' + tab.id + ')');
      }
    }).catch(() => {});
  }
  if (focus && next && !next.webContents.isDestroyed()) next.webContents.focus();
  void publishState();
}
function selectTab(tab, focus = true) {
  const pane = paneOfTab(tab);
  if (pane) selectTabInPane(pane, tab, focus);
}
// Like Chrome and Edge: a new blank tab puts the cursor in the address bar, ready to type
// a website or a search. Until the toolbar has loaded (at start), the request waits for it.
let chromeReady = false;
let addressFocusPending = false;
let addressFocusPane = 0;
function focusAddressBar(paneIndex = activePaneIndex) {
  if (!window || window.isDestroyed()) return;
  const target = splitScreen && paneIndex === 1 ? 1 : 0;
  setActivePane(target, false);
  window.webContents.focus();
  if (chromeReady) window.webContents.send('browser:focus-address', target);
  else {
    addressFocusPending = true;
    addressFocusPane = target;
  }
}
function newTab(url = '', paneIndex = activePaneIndex) {
  const target = splitScreen && paneIndex === 1 ? 1 : 0;
  const pane = panes[target];
  const tab = {id:nextId++, atHome:true, title:'', pending:'', view:null};
  pane.tabs.push(tab);
  setActivePane(target, false);
  selectTabInPane(pane, tab, Boolean(url));
  if (url) navigate(tab, url);
  else focusAddressBar(target);
  return tab;
}
function createHomeView(paneIndex) {
  const view = new WebContentsView({webPreferences:{...preferences,preload:path.join(__dirname,'home-preload.cjs')}});
  attachContextMenu(view.webContents);
  view.webContents.on('focus', () => setActivePane(paneIndex));
  view.webContents.on('will-navigate', (event,url) => {
    event.preventDefault();
    const destination = webAddress(event.url || url);
    const pane = panes[paneIndex];
    if (destination && pane.activeTab) {
      setActivePane(paneIndex, false);
      navigate(pane.activeTab, destination);
    }
  });
  view.webContents.setWindowOpenHandler(({url}) => {
    if (webAddress(url)) {
      const pane = panes[paneIndex];
      const tab = pane.activeTab;
      setImmediate(() => {
        if (tab) {
          setActivePane(paneIndex, false);
          navigate(tab, url);
        }
      });
    }
    return {action:'deny'};
  });
  return view;
}
function ensureRightHome() {
  if (!panes[1].home || panes[1].home.webContents.isDestroyed()) {
    panes[1].home = createHomeView(1);
    panes[1].homeReady = panes[1].home.webContents.loadFile(homePage);
  }
  return panes[1].homeReady;
}
function cloneTabDescriptor(srcTab) {
  const url = addressOf(srcTab);
  if (srcTab.atHome || !url) {
    return {id:nextId++, atHome:true, title:'', pending:'', view:null, sourceHomeId:srcTab.id};
  }
  return {id:nextId++, atHome:false, title:srcTab.title || '', pending:url, lazyUrl:url, view:null};
}
async function copyHomeDrafts(pairs) {
  if (!pairs.length || !panes[0].homeReady || !panes[1].homeReady) return;
  try {
    await Promise.all([panes[0].homeReady, panes[1].homeReady]);
    if (panes[0].home.webContents.isDestroyed() || panes[1].home.webContents.isDestroyed()) return;
    const ids = pairs.map(([fromId]) => fromId);
    const drafts = await panes[0].home.webContents.executeJavaScript(`(() => {
      if (homeSearchTab !== undefined) homeSearchDrafts.set(homeSearchTab, query.value);
      return ${JSON.stringify(ids)}.map(id => homeSearchDrafts.get(id) || '');
    })()`);
    const entries = pairs.map(([, toId], idx) => [toId, drafts[idx] || '']);
    await panes[1].home.webContents.executeJavaScript(`(() => {
      for (const [id, text] of ${JSON.stringify(entries)}) {
        homeSearchDrafts.set(id, text);
        if (homeSearchTab === id) query.value = text;
      }
    })()`);
  } catch {}
}
function enterSplitScreen(onlyTab = null) {
  if (splitScreen) return;
  ensureRightHome();
  const sourceTabs = onlyTab ? [onlyTab] : [...panes[0].tabs];
  const activeIdx = onlyTab ? 0 : Math.max(0, sourceTabs.indexOf(panes[0].activeTab));
  splitScreen = true;
  panes[1].tabs = [];
  panes[1].suggestionHeight = 0;
  const homePairs = [];
  for (const src of sourceTabs) {
    const copy = cloneTabDescriptor(src);
    if (copy.sourceHomeId) {
      homePairs.push([copy.sourceHomeId, copy.id]);
      delete copy.sourceHomeId;
    }
    panes[1].tabs.push(copy);
  }
  const chosen = panes[1].tabs[activeIdx] || panes[1].tabs[0];
  // Eagerly load up to 6 duplicated website tabs so both sides render live side by side.
  let eagerCount = 0;
  if (chosen && !chosen.atHome) {
    materializeLazyTab(chosen);
    eagerCount++;
  }
  for (const tab of panes[1].tabs) {
    if (eagerCount >= 6) break;
    if (!tab.atHome && !tab.view) {
      materializeLazyTab(tab);
      eagerCount++;
    }
  }
  selectTabInPane(panes[1], chosen, false);
  void copyHomeDrafts(homePairs);
  layout();
  void publishState();
}
function exitSplitScreen(keepPaneIndex = 0) {
  if (!splitScreen) return;
  if (keepPaneIndex === 1 && panes[1].tabs.length) {
    if (panes[0].attachedView && window && !window.isDestroyed()) {
      window.contentView.removeChildView(panes[0].attachedView);
    }
    if (panes[1].attachedView && window && !window.isDestroyed()) {
      window.contentView.removeChildView(panes[1].attachedView);
    }
    for (const tab of panes[0].tabs) {
      tab.view?.webContents.close();
      panes[0].homeReady?.then(() => panes[0].home.webContents.executeJavaScript('desktopForgetHomeTab(' + tab.id + ')')).catch(() => {});
    }
    const keptTabs = [...panes[1].tabs];
    const keptActive = panes[1].activeTab || keptTabs[0];
    panes[0].tabs.length = 0;
    panes[0].tabs.push(...keptTabs);
    panes[0].activeTab = null;
    panes[0].attachedView = null;
    panes[0].suggestionHeight = 0;
    panes[1].tabs = [];
    panes[1].activeTab = null;
    panes[1].attachedView = null;
    panes[1].suggestionHeight = 0;
    splitScreen = false;
    activePaneIndex = 0;
    selectTabInPane(panes[0], keptActive, true);
    return;
  }
  if (panes[1].attachedView && window && !window.isDestroyed()) {
    window.contentView.removeChildView(panes[1].attachedView);
  }
  for (const tab of panes[1].tabs) {
    if (passwordBubble?.tab === tab) closePasswordBubble();
    tab.view?.webContents.close();
    panes[1].homeReady?.then(() => panes[1].home.webContents.executeJavaScript('desktopForgetHomeTab(' + tab.id + ')')).catch(() => {});
  }
  panes[1].tabs = [];
  panes[1].activeTab = null;
  panes[1].attachedView = null;
  panes[1].suggestionHeight = 0;
  splitScreen = false;
  activePaneIndex = 0;
  syncActiveGlobals();
  layout();
  panes[0].attachedView?.webContents.focus();
  void publishState();
}
function toggleSplitScreen() {
  if (splitScreen) exitSplitScreen(0);
  else enterSplitScreen();
}
function duplicateTab(tab, targetPaneIndex = paneOfTab(tab)?.index ?? 0) {
  const sourcePane = paneOfTab(tab);
  if (!sourcePane) return null;
  if (targetPaneIndex === 1 && !splitScreen) {
    enterSplitScreen(tab);
    return panes[1].activeTab;
  }
  const destPane = panes[splitScreen && targetPaneIndex === 1 ? 1 : 0];
  const copy = cloneTabDescriptor(tab);
  delete copy.sourceHomeId;
  const insertAt = destPane === sourcePane ? sourcePane.tabs.indexOf(tab) + 1 : destPane.tabs.length;
  destPane.tabs.splice(insertAt, 0, copy);
  if (!copy.atHome) materializeLazyTab(copy);
  selectTabInPane(destPane, copy, true);
  return copy;
}
function closeTab(tab) {
  const pane = paneOfTab(tab);
  if (!pane) return;
  const index = pane.tabs.indexOf(tab);
  if (index < 0) return;
  if (pane.tabs.length === 1) {
    if (splitScreen) {
      exitSplitScreen(pane.index === 0 ? 1 : 0);
      return;
    }
    window.close();
    return;
  }
  pane.tabs.splice(index, 1);
  if (passwordBubble?.tab === tab) closePasswordBubble();
  if (pane.activeTab === tab) {
    selectTabInPane(pane, pane.tabs[Math.min(index, pane.tabs.length - 1)], pane.index === activePaneIndex);
  }
  tab.view?.webContents.close();
  pane.homeReady?.then(() => pane.home.webContents.executeJavaScript('desktopForgetHomeTab(' + tab.id + ')')).catch(() => {});
  syncActiveGlobals();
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
    parent:window,modal:true,show:false,width:500,height:520,minWidth:400,minHeight:380,
    titleBarStyle:'hidden',title:'Download video · Nour Browser',backgroundColor:surfaceColor(),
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
  if (!allTabs().includes(tab) || tab.atHome || tab.lastYoutubeVideo !== url || getCurrentVideo() !== url) return;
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
  return allTabs().find(candidate => candidate.view?.webContents === contents);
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
  const pane = visiblePanes().find(candidate => !candidate.activeTab?.atHome && candidate.activeTab?.view?.webContents === event.sender);
  const contents = pane?.activeTab?.view?.webContents;
  if (!contents || event.senderFrame !== contents.mainFrame) return;
  setActivePane(pane.index, false);
  showYouTubePicker(addressOf(pane.activeTab));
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
    contents === window.webContents || visiblePanes().some(pane => contents === pane.attachedView?.webContents)
  );
}
async function showPageContextMenu(contents, params) {
  if (!canShowContextMenu(contents)) return;
  const contextPane = paneOfContents(contents);
  if (contextPane) setActivePane(contextPane.index, false);
  const targetPaneIndex = contextPane?.index ?? activePaneIndex;
  await homeReady;
  const theme = await home.webContents.executeJavaScript('desktopThemeMenu()');
  if (!canShowContextMenu(contents)) return;
  const items = [];
  if (torrents && isMagnet(params.linkURL)) {
    items.push({label:'Open magnet in Torrents',click:() => torrents?.offerMagnet(params.linkURL)},{type:'separator'});
  }
  const link = webAddress(params.linkURL);
  if (link) {
    items.push({label:'Open link in new tab',click:() => newTab(link, targetPaneIndex)});
    if (splitScreen) {
      items.push({label:'Open link in other pane',click:() => newTab(link, targetPaneIndex === 0 ? 1 : 0)});
    }
    items.push({type:'separator'});
  }
  const misspelled = params.isEditable && typeof params.misspelledWord === 'string' ? params.misspelledWord.trim() : '';
  if (misspelled) {
    const suggestions = Array.isArray(params.dictionarySuggestions) ? params.dictionarySuggestions.slice(0, 5) : [];
    if (suggestions.length) {
      for (const word of suggestions) {
        items.push({label:word, click:() => contents.replaceMisspelling(word)});
      }
    } else {
      items.push({label:'No spelling suggestions', enabled:false});
    }
    items.push(
      {label:'Add to dictionary', click:() => contents.session.addWordToSpellCheckerDictionary(misspelled)},
      {type:'separator'}
    );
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
      const targetHome = panes[targetPaneIndex]?.home || home;
      if (!panes[targetPaneIndex]?.activeTab?.atHome) newTab('', targetPaneIndex);
      // the settings open on Home, so the keys go there, not to the address bar
      targetHome.webContents.focus();
      targetHome.webContents.executeJavaScript('openAppearance()').catch(console.error);
    }
  });
  items.push(
    {type:'separator'},
    {label:'New tab',click:() => newTab('', targetPaneIndex)},
    {label:'Change theme',submenu:themeOptions},
    ...(visiblePanes().some(pane => contents === pane.attachedView?.webContents) ? microphone?.menu(contents) || [] : [])
  );
  if (!params.isEditable && selected) {
    items.push({type:'separator'});
    for (const {id,label,address} of selectionSearches(params.selectionText)) {
      items.push({id,label,click:() => newTab(address, targetPaneIndex)});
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
  contents.on('focus', () => {
    const pane = paneOfTab(tab);
    if (pane) setActivePane(pane.index);
  });
  contents.on('dom-ready', () => {
    tab.stylePage = {ready:true,css:''};
    applyWebsiteTypography(tab);
  });
  contents.on('did-frame-finish-load', (_event, mainFrame, processId, routingId) => {
    const frame = contents.mainFrame.framesInSubtree.find(candidate =>
      candidate.processId === processId && candidate.routingId === routingId);
    if (frame && (webAddress(frame.url) || frame.url === 'about:blank' || frame.url === 'about:srcdoc')) {
      frame.executeJavaScript(mainFrame ? videoQuality : videoQuality + '\n' + frameFullscreen + '\n' + autocorrectScript).catch(() => {});
    }
  });
  // Esc always leaves a page's full screen: caught here, before the page or one of its
  // frames (where the page's own Esc handling doesn't reach) can see or swallow it.
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || !tab.videoFullscreen) return;
    event.preventDefault();
    toggleBrowserFullscreen();
  });
  contents.on('enter-html-full-screen', () => {
    const pane = paneOfTab(tab);
    if (pane && tab === pane.activeTab && !tab.atHome) {
      tab.videoFullscreen = true;
      setWindowFullscreen(true);
      layout();
    }
  });
  contents.on('leave-html-full-screen', () => {
    const wasFullscreen = tab.videoFullscreen;
    tab.videoFullscreen = false;
    if (wasFullscreen) {
      setWindowFullscreen(Boolean(fullscreenVideoTab()));
      layout();
    }
  });
  contents.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
    if (!mainFrame || sameDocument) return;
    tab.stylePage = undefined;
    const pane = paneOfTab(tab);
    if (pane && tab === pane.activeTab) hideUnpinnedDownloads();
    if (!tab.videoFullscreen) return;
    tab.videoFullscreen = false;
    setWindowFullscreen(Boolean(fullscreenVideoTab()));
    layout();
  });
  contents.setWindowOpenHandler(({url}) => {
    if (torrents?.offerMagnet(url,true)) return {action:'deny'};
    if (torrentURL(url)) setImmediate(() => {if (!contents.isDestroyed()) contents.downloadURL(url);});
    else if (webAddress(url)) {
      const targetPane = paneOfTab(tab)?.index ?? activePaneIndex;
      setImmediate(() => newTab(url, targetPane));
    }
    return {action:'deny'};
  });
  for (const name of ['will-navigate','will-redirect']) {
    contents.on(name, (event, url) => {
      const address = event.url || url;
      if (torrents?.offerMagnet(address,true) || !webAddress(address)) event.preventDefault();
      else if (name === 'will-navigate' && torrentURL(address)) {
        event.preventDefault();
        contents.downloadURL(address);
      }
    });
  }
  const recordVisit = () => {
    const url = webAddress(contents.getURL());
    if (!url) return;
    const args = [contents.getTitle(),url].map(value => JSON.stringify(value)).join(',');
    homeReady.then(() => home.webContents.executeJavaScript('desktopRecordHistory(' + args + ')')).catch(() => {});
  };
  contents.on('did-finish-load', recordVisit);
  contents.on('did-navigate-in-page', (_event,_url,mainFrame) => {
    if (mainFrame) recordVisit();
  });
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
  if (torrentURL(url)) {
    // always the tabs' session, so the VPN covers it (Home's own session is outside the VPN)
    session.fromPartition('persist:nour-web').downloadURL(url);
    return;
  }
  tab.lazyUrl = '';
  tab.view ??= createWebView(tab);
  tab.atHome = false;
  tab.pending = url;
  tab.title = '';
  selectTab(tab);
  tab.view.webContents.loadURL(url).catch(error => {
    if (error.code === 'ERR_ABORTED' || !tab.view?.webContents || tab.view.webContents.isDestroyed()) return;
    tab.pending = '';
    tab.title = 'Page unavailable';
    tab.view.webContents.loadURL('data:text/plain;charset=utf-8,Unable%20to%20load%20this%20page.').catch(() => {});
    void publishState();
  });
}
function pageHistory(action, paneIndex = activePaneIndex) {
  const pane = panes[splitScreen && paneIndex === 1 ? 1 : 0];
  const tab = pane.activeTab;
  if (!tab) return;
  setActivePane(pane.index, false);
  const navigation = tab.view?.webContents.navigationHistory;
  if (action === 'home' || (action === 'back' && !navigation?.canGoBack())) {
    hideUnpinnedDownloads();
    tab.atHome = true;
    selectTabInPane(pane, tab);
  } else if (action === 'back' && !tab.atHome) {
    navigation.goBack();
  } else if (action === 'forward' && tab.atHome && (tab.view || tab.lazyUrl)) {
    tab.atHome = false;
    selectTabInPane(pane, tab);
  } else if (action === 'forward' && navigation?.canGoForward()) {
    navigation.goForward();
  }
}
async function bookmark(paneIndex = activePaneIndex) {
  const pane = panes[splitScreen && paneIndex === 1 ? 1 : 0];
  const tab = pane.activeTab;
  const actual = !tab?.atHome && tab?.view?.webContents;
  const url = (actual && webAddress(actual.getURL())) || (!tab?.atHome && webAddress(tab?.lazyUrl));
  if (!url) return;
  const title = (actual && actual.getTitle()) || tab.title || '';
  const args = [url,title].map(value => JSON.stringify(value)).join(',');
  await homeReady;
  await home.webContents.executeJavaScript('desktopFavorite(' + args + ')');
  if (panes[1].home && !panes[1].home.webContents.isDestroyed()) {
    panes[1].home.webContents.executeJavaScript(
      "favorites = readList(profileKey('fieldnote-favorites'), [...starterFavorites], validFavorite); render();"
    ).catch(() => {});
  }
  void publishState();
}
function createWindow() {
  window = new BrowserWindow({
    width:1180,height:820,minWidth:390,minHeight:460,
    show:!smokeTest || testWindowMode || process.argv.includes('--test-video') || process.argv.includes('--test-youtube-picker') || process.argv.includes('--test-autocorrect'),
    title:'Nour Browser',icon:appIcon,backgroundColor:surfaceColor(),
    titleBarStyle:'hidden',titleBarOverlay:windowButtons(),
    webPreferences:{...preferences,preload:chromePreload}
  });
  if (!smokeTest || testWindowMode) window.maximize();
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  home = createHomeView(0);
  panes[0].home = home;
  attachContextMenu(window.webContents);
  const stopNetworkSpeed = watchNetworkSpeed(speed => {
    if (!window.isDestroyed()) window.webContents.send('browser:network-speed',speed);
  });
  window.on('resize',layout);
  window.on('close',event => {
    if (torrents?.active() && dialog.showMessageBoxSync(window,{
      type:'question',title:'Active torrents',message:'Stop your torrent downloads and quit?',
      detail:'Partial files will stay in the download folder.',buttons:['Keep downloading','Stop and quit'],
      defaultId:0,cancelId:0}) === 0) event.preventDefault();
  });
  window.on('closed',() => {
    stopNetworkSpeed();
    vpn?.stop();
    torrents?.shutdown();
    downloads.stopExternal();
    for (const entry of youtubeResolutions.values()) entry.controller?.abort();
    panes[0].home?.webContents.close();
    panes[1].home?.webContents.close();
    downloadsView.webContents.close();
    clearTimeout(fullscreenHintTimer);
    fullscreenHint?.webContents.close();
    closePasswordBubble();
    for (const tab of [...panes[0].tabs, ...panes[1].tabs]) tab.view?.webContents.close();
  });
  homeReady = home.webContents.loadFile(homePage);
  panes[0].homeReady = homeReady;
  newTab();
  downloadsView = new WebContentsView({webPreferences:{...preferences,preload:chromePreload}});
  downloadsView.setBackgroundColor('#00000000');
  downloadsView.setVisible(false);
  downloadsView.webContents.on('will-navigate',event => event.preventDefault());
  downloadsView.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  window.contentView.addChildView(downloadsView);
  return Promise.all([homeReady,window.loadFile(chromePage),downloadsView.webContents.loadFile(downloadsPage)]);
}

ipcMain.on('website-typography', (event,font,weight,colors,look) => {
  if (!isHomeContents(event.sender) || event.senderFrame?.url !== require('node:url').pathToFileURL(homePage).href) return;
  if ((font !== 'default' && !Object.hasOwn(websiteFonts,font))
      || !['default','400','600','700'].includes(weight)) return;
  const roles = Object.entries(colors || {}).filter(([role,color]) => /^[a-z-]{1,20}$/.test(role)
    && typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color));
  themeColors = look === 'theme-light' || look === 'theme-dark' ? {scheme:look.slice(6),roles} : undefined;
  // Light and Dark reach websites too, as in other browsers; Auto and colour themes leave them to Windows
  nativeTheme.themeSource = look === 'light' || look === 'dark' ? look : 'system';
  refreshLook();
  const rules = [];
  if (font !== 'default') rules.push('font-family:' + websiteFonts[font] + ' !important');
  if (weight !== 'default') rules.push('font-weight:' + weight + ' !important');
  const family = {outfit:'Outfit',caprasimo:'Caprasimo'}[font];
  const faces = family ? bundledWebsiteFonts.filter(face => face.includes("font-family: '" + family + "'")).join('\n') : '';
  websiteStylesheet = rules.length ? faces + ':where(body,p,li,dd,dt,blockquote,td,label,article,h1,h2,h3,h4,h5,h6){' + rules.join(';') + '}' : '';
  for (const tab of allTabs()) applyWebsiteTypography(tab);
});

ipcMain.on('video-fullscreen', (event, enabled) => {
  if (typeof enabled !== 'boolean') return;
  const pane = visiblePanes().find(candidate => !candidate.activeTab?.atHome && candidate.activeTab?.view?.webContents === event.sender);
  const tab = pane?.activeTab;
  if (!tab) return;
  tab.videoFullscreen = enabled;
  setWindowFullscreen(Boolean(fullscreenVideoTab()));
  layout();
});

// Saved passwords: offered for saving after you sign in, filled in on the sign-in page next
// time, listed in Account → Saved passwords, and carried to Google Drive with the profile.
const passwords = passwordStore(app.getPath('userData'));
const oldVaults = vaultStore(app.getPath('userData'));
const recentPrompts = new Map();
let microphone;
let passwordBubble;
let passwordManager;

async function selectedProfile() {
  await homeReady;
  return home.webContents.executeJavaScript('activeProfile');
}
const siteName = origin => new URL(origin).host;

// Google Drive: the profile's passwords go up and come down with it (newest change wins).
async function syncPasswords(profile, options = {}) {
  if (!profile) return null;
  const cloud = await drive.restorePasswords(profile,options);
  const result = await passwords.mergeCloud(profile,cloud);
  if (result.upload) await drive.backupPasswords(profile,result.cloud,options);
  return result.count;
}
const passwordSyncTimers = new Map();
// after a change on this PC: copy it to Drive a moment later, when Drive is connected
function schedulePasswordSync(profile) {
  if (!profile) return;
  clearTimeout(passwordSyncTimers.get(profile));
  passwordSyncTimers.set(profile,setTimeout(async () => {
    passwordSyncTimers.delete(profile);
    try {
      if (await drive.canAutoSync()) await syncPasswords(profile,{interactive:false});
    } catch {
      // the next automatic backup (every minute) tries again
    }
  },3000));
}

// "Save password?" card under the toolbar, on the right, after you sign in
function placePasswordBubble() {
  const bubble = passwordBubble;
  if (!bubble || !window || window.isDestroyed()) return;
  const top = fullscreenVideoTab() ? 0 : splitScreen ? SPLIT_TOP : SINGLE_TOP;
  bubble.view.setVisible(top !== 0);
  const {width} = window.getContentBounds();
  const {leftWidth, rightX, rightWidth} = splitGeometry(width);
  const paneLeft = splitScreen && bubble.pane?.index === 1 ? rightX : 0;
  const paneWidth = splitScreen ? (bubble.pane?.index === 1 ? rightWidth : leftWidth) : width;
  const bubbleWidth = Math.min(380, Math.max(240, paneWidth - 24));
  let right = paneLeft + paneWidth - 12;
  if (downloadsView?.getVisible()) {
    const dlBounds = downloadsView.getBounds();
    if (dlBounds.x < right && dlBounds.x + dlBounds.width > right - bubbleWidth) {
      right = Math.min(right, dlBounds.x - 8);
    }
  }
  bubble.view.setBounds({x:Math.max(paneLeft + 12, right - bubbleWidth), y:top + 6, width:bubbleWidth, height:184});
}
function closePasswordBubble() {
  const bubble = passwordBubble;
  if (!bubble) return;
  passwordBubble = undefined;
  clearTimeout(bubble.timer);
  if (window && !window.isDestroyed()) window.contentView.removeChildView(bubble.view);
  if (!bubble.view.webContents.isDestroyed()) bubble.view.webContents.close();
}
function offerToSave(tab, profile, record, update, pane = paneOfTab(tab) || panes[0]) {
  closePasswordBubble();
  const view = new WebContentsView({webPreferences:{...preferences,preload:passwordsPreload}});
  view.setBackgroundColor('#00000000');
  view.webContents.on('will-navigate',event => event.preventDefault());
  view.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  const bubble = {view,tab,pane,profile,record,update};
  passwordBubble = bubble;
  // left alone, it goes away after a minute, like "Not now"
  bubble.timer = setTimeout(() => { if (passwordBubble === bubble) closePasswordBubble(); },60_000);
  window.contentView.addChildView(view);
  placePasswordBubble();
  bubble.ready = view.webContents.loadFile(passwordsPage).catch(() => {});
  return bubble;
}

ipcMain.on('password-submitted', async (event, record) => {
  const pane = visiblePanes().find(candidate => !candidate.activeTab?.atHome && candidate.activeTab?.view?.webContents === event.sender);
  const tab = pane?.activeTab;
  const frame = event.senderFrame;
  if (!tab || !frame || frame !== event.sender.mainFrame) return;
  if (!smokeTest && !window.isFocused()) return;
  try {
    const origin = passwordOrigin(frame.url);
    if (!origin || origin !== record?.origin
        || typeof record.username !== 'string' || record.username.length > 1024
        || typeof record.password !== 'string' || !record.password || record.password.length > 4096) return;
    const profile = await selectedProfile();
    if (typeof profile !== 'string' || tab !== pane.activeTab) return;
    // the same sign-in sent twice in a row (some sites submit twice) is offered once
    const key = [profile,origin,record.username,record.password].join('\n');
    for (const [old,time] of recentPrompts) if (Date.now() - time > 15_000) recentPrompts.delete(old);
    if (recentPrompts.has(key) || await passwords.isNever(profile,origin)) return;
    const existing = (await passwords.forSite(profile,origin)).find(item => item.username === record.username);
    if (existing?.password === record.password || tab !== pane.activeTab) return;
    recentPrompts.set(key,Date.now());
    offerToSave(tab,profile,{origin,username:record.username,password:record.password},Boolean(existing),pane);
  } catch {
    // the website's sign-in goes on even when its password can't be offered for saving
  }
});

// A tab's own page script asks for the sign-ins saved for the site it shows, to fill in
// its sign-in form. Only the tab's top page gets them, only for its own site, and only for
// https sites (or a server on this PC).
ipcMain.handle('passwords:for-page', async event => {
  try {
    const frame = event.senderFrame;
    if (!allTabs().some(tab => tab.view?.webContents === event.sender) || !frame || frame !== event.sender.mainFrame) return [];
    const origin = passwordOrigin(frame.url);
    if (!origin) return [];
    const profile = await selectedProfile();
    if (passwordOrigin(frame.url) !== origin) return [];
    return (await passwords.forSite(profile,origin)).map(({username,password}) => ({username,password}));
  } catch {
    return [];
  }
});

// Account → Saved passwords
async function showPasswordManager(profile) {
  if (passwordManager) {
    passwordManager.dialogWindow.focus();
    return;
  }
  const dialogWindow = new BrowserWindow({
    parent:window,modal:true,show:false,width:600,height:560,minWidth:420,minHeight:360,
    title:'Nour Browser · Saved passwords',titleBarStyle:'hidden',backgroundColor:surfaceColor(),
    webPreferences:{...preferences,preload:passwordsPreload}
  });
  const manager = {dialogWindow,profile,records:[],never:[]};
  passwordManager = manager;
  dialogWindow.webContents.on('will-navigate',event => event.preventDefault());
  dialogWindow.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  dialogWindow.on('closed',() => {
    manager.records = [];
    if (passwordManager === manager) passwordManager = undefined;
  });
  try {
    await dialogWindow.loadFile(passwordsPage);
    if (!smokeTest) dialogWindow.show();
  } catch (error) {
    if (!dialogWindow.isDestroyed()) dialogWindow.close();
    throw error;
  }
}
async function managerState(manager, message = '') {
  manager.records = (await passwords.list(manager.profile)).sort((a,b) =>
    siteName(a.origin).localeCompare(siteName(b.origin)) || a.username.localeCompare(b.username));
  manager.never = await passwords.neverList(manager.profile);
  const oldVault = await oldVaults.read(manager.profile).catch(() => null)
    || await oldVaults.readPending(manager.profile).catch(() => null);
  return {ok:true,mode:'list',profile:manager.profile,message,oldVault:Boolean(oldVault),
    cloud:Boolean(manager.profile) && await drive.canAutoSync().catch(() => false),
    records:manager.records.map(({origin,username},index) => ({site:siteName(origin),username,index})),
    never:manager.never.map((origin,index) => ({site:siteName(origin),index}))};
}
// Passwords saved the old way (a vault opened with a passphrase) move over once, with that
// passphrase typed one last time. The old vault file is kept, renamed, as a backup.
async function moveOldVault(profile, passphrase) {
  const envelope = await oldVaults.read(profile);
  const pending = await oldVaults.readPending(profile).catch(() => null);
  if (!envelope && !pending) return 0;
  let records = [];
  if (envelope) records = await decrypt(profile,passphrase,envelope);
  if (pending) {
    try { records = records.concat(await decrypt(profile,passphrase,pending)); }
    catch (error) { if (!envelope) throw error; }
  }
  const moved = await passwords.addMany(profile,records);
  await oldVaults.retire(profile);
  return moved;
}
async function managerAction(manager, action, value) {
  try {
    if (action === 'describe') return await managerState(manager);
    if (action === 'close') {
      manager.dialogWindow.close();
      return {ok:true};
    }
    const record = Number.isInteger(value) ? manager.records[value] : undefined;
    if (action === 'reveal' && record) return {ok:true,password:record.password};
    if (action === 'copy' && record) {
      clipboard.writeText(record.password);
      return {ok:true};
    }
    if (action === 'remove' && record) {
      await passwords.remove(manager.profile,record.origin,record.username);
      schedulePasswordSync(manager.profile);
      return await managerState(manager,'Removed the password for ' + siteName(record.origin) + '.');
    }
    if (action === 'allow' && Number.isInteger(value) && manager.never[value]) {
      await passwords.allow(manager.profile,manager.never[value]);
      return await managerState(manager);
    }
    if (action === 'move-old' && typeof value === 'string' && value && value.length <= 1024) {
      const moved = await moveOldVault(manager.profile,value);
      schedulePasswordSync(manager.profile);
      return await managerState(manager,moved === 1 ? 'Moved 1 password.' : 'Moved ' + moved + ' passwords.');
    }
  } catch (error) {
    return {ok:false,message:error.message};
  }
  return {ok:false};
}
async function bubbleAction(bubble, action) {
  if (action === 'describe') {
    return {ok:true,mode:'save',update:bubble.update,site:siteName(bubble.record.origin),username:bubble.record.username,
      cloud:Boolean(bubble.profile) && await drive.canAutoSync().catch(() => false)};
  }
  try {
    if (action === 'save') {
      await passwords.save(bubble.profile,bubble.record);
      schedulePasswordSync(bubble.profile);
    } else if (action === 'never') {
      await passwords.never(bubble.profile,bubble.record.origin);
    } else if (action !== 'dismiss') {
      return {ok:false};
    }
  } catch (error) {
    return {ok:false,message:error.message};
  }
  setImmediate(() => { if (passwordBubble === bubble) closePasswordBubble(); });
  return {ok:true};
}
ipcMain.handle('passwords:page', async (event, action, value) => {
  const bubble = passwordBubble && event.sender === passwordBubble.view.webContents ? passwordBubble : null;
  const manager = passwordManager && event.sender === passwordManager.dialogWindow.webContents ? passwordManager : null;
  if ((!bubble && !manager) || event.senderFrame?.url !== require('node:url').pathToFileURL(passwordsPage).href) return {ok:false};
  return bubble ? bubbleAction(bubble,action) : managerAction(manager,action,value);
});

let cloudBusy = false;
// per profile: the backup text Drive holds as far as this PC knows, and that file's
// modifiedTime when this PC last read or wrote it
const lastProfileUpload = new Map();
const lastPulled = new Map();
ipcMain.handle('profile-cloud', async (event, action, data) => {
  if (!isHomeContents(event.sender) || fileURLToPath(event.senderFrame.url) !== homePage) {
    return {ok:false, message:'Cloud backup is only available from Nour Browser Home.'};
  }
  if (action === 'passwords-open') {
    try {
      await showPasswordManager(await selectedProfile());
      return {ok:true};
    } catch (error) {
      return {ok:false,message:error.message};
    }
  }
  if (action === 'config-status') {
    return {ok:true, configured: await drive.hasConfig(), connected: await drive.canAutoSync()};
  }
  // Every minute (and soon after each change) Home first pulls the profile's backup, merges
  // what other PCs changed, then syncs the result back.
  if (action === 'pull') {
    if (typeof data !== 'string' || !data || cloudBusy || !(await drive.canAutoSync())) return {ok:false, skipped:true};
    try {
      const result = await drive.pullIfChanged(data, lastPulled.get(data), {interactive:false});
      if (!result.exists) return {ok:true, snapshot:null};
      let snapshot = null;
      if (result.snapshot?.profile === data) {
        snapshot = result.snapshot;
        lastProfileUpload.set(data, JSON.stringify(snapshot));
      }
      lastPulled.set(data, result.modifiedTime);
      return {ok:true, snapshot};
    } catch (error) {
      return {ok:false, message:error.message};
    }
  }
  if (action === 'sync') {
    if (!(await drive.canAutoSync()) || cloudBusy) return {ok:true, skipped:true};
    if (data?.version !== 1 || typeof data.profile !== 'string' || !data.profile) return {ok:false, message:'Invalid sync payload.'};
    cloudBusy = true;
    try {
      // the profile backup is only rewritten when something changed
      const text = JSON.stringify(data);
      if (lastProfileUpload.get(data.profile) !== text) {
        // Another PC changed the backup after this one last read it: don't overwrite its
        // change; Home pulls and merges it first, then tries again.
        const known = lastPulled.get(data.profile);
        if (known !== undefined && await drive.backupTime(data.profile, {interactive:false}) !== known) {
          return {ok:true, skipped:true, stale:true};
        }
        const saved = await drive.backup(data, {interactive:false});
        lastProfileUpload.set(data.profile, text);
        if (saved?.modifiedTime) lastPulled.set(data.profile, saved.modifiedTime);
      }
      await syncPasswords(data.profile, {interactive:false});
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
      // The newest backup of any profile is only a starting point when no profile was
      // chosen. A named profile without a backup of its own starts fresh: taking another
      // profile's backup would mix its favorites and passwords into this one.
      if (!targetProfile) {
        snapshot = await drive.restoreLatest();
        if (snapshot?.profile) targetProfile = snapshot.profile;
      }
      if (snapshot && snapshot.profile !== targetProfile) snapshot = null;
      // this PC's saved passwords and the ones on Drive are joined, both ways
      const passwordCount = targetProfile ? await syncPasswords(targetProfile) : null;
      return {ok:true, profile: targetProfile || undefined, snapshot, passwords:passwordCount};
    }
    else if (action === 'backup' && data?.version === 1 && typeof data.profile === 'string') {
      const saved = await drive.backup(data);
      lastProfileUpload.set(data.profile, JSON.stringify(data));
      if (saved?.modifiedTime) lastPulled.set(data.profile, saved.modifiedTime);
      return {ok:true, passwords:await syncPasswords(data.profile)};
    } else if (action === 'restore' && typeof data === 'string') {
      let snapshot = await drive.restore(data,true);
      if (snapshot && snapshot.profile !== data) snapshot = null;
      const passwordCount = await syncPasswords(data);
      if (!snapshot && !passwordCount) throw new Error('No Google Drive backup was found for this profile name.');
      return {ok:true,snapshot,passwords:passwordCount};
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

ipcMain.on('torrent:magnet-link',(event,url) => {
  if (visiblePanes().some(pane => event.sender === pane.activeTab?.view?.webContents) && event.senderFrame === event.sender.mainFrame)
    torrents?.offerMagnet(url,true);
});
ipcMain.on('browser:action', (event, action, value) => {
  // a last message can arrive while the window is closing
  if (!window || window.isDestroyed()) return;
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
    if (typeof action === 'string' && /^download:(hide|clear|open|folder|pause|resume|cancel|details)$/.test(action)) {
      downloads.action(action.slice('download:'.length),value).then(() => {
        if (action === 'download:hide') attachedView?.webContents.focus();
      }).catch(console.error);
    }
    return;
  }
  if (action === 'ready') {
    chromeReady = true;
    vpn?.publish();
    if (addressFocusPending) {
      addressFocusPending = false;
      focusAddressBar(addressFocusPane);
    }
    void publishState();
    downloads.refresh();
  }
  if (action === 'menu' && Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
    const menu = Menu.getApplicationMenu();
    const chosen = menu.items.find(item => item.label === value.name);
    (chosen?.submenu || menu).popup({window,x:Math.round(value.x),y:Math.round(value.y)});
  }
  if (action === 'tab:menu' && Number.isSafeInteger(value?.id) && Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
    const tab = findTabById(value.id);
    const pane = paneOfTab(tab);
    if (tab && pane) {
      const otherPane = pane.index === 0 ? 1 : 0;
      Menu.buildFromTemplate([
        {label:'Duplicate tab', click:() => duplicateTab(tab, pane.index)},
        {label:splitScreen ? 'Duplicate to other pane' : 'Open in split screen', click:() => {
          if (splitScreen) duplicateTab(tab, otherPane);
          else toggleSplitScreen();
        }},
        {type:'separator'},
        {label:'Close tab', click:() => closeTab(tab)}
      ]).popup({window, x:Math.round(value.x), y:Math.round(value.y)});
    }
  }
  if (action === 'pane:focus' && (value === 0 || value === 1)) setActivePane(value);
  if (action === 'split:toggle') toggleSplitScreen();
  if (action === 'split:ratio' && Number.isFinite(value)) {
    splitRatio = Math.max(0.25, Math.min(0.75, value));
    layout();
  }
  if (action === 'vpn') vpn?.show();
  if (action === 'vpn:quick') void vpn?.quickConnect();
  if (action === 'torrents') torrents?.present();
  if (action === 'address:suggest' && typeof value?.query === 'string'
      && value.query.length <= 4096 && Number.isSafeInteger(value.id)) {
    const {id,query} = value;
    const pane = splitScreen && value.pane === 1 ? 1 : 0;
    const sender = event.sender;
    homeReady.then(() => home.webContents.executeJavaScript(
      'desktopAddressSuggestions(' + JSON.stringify(query) + ')'
    )).then(entries => {
      if (!sender.isDestroyed()) sender.send('browser:address-suggestions',{pane,id,entries});
    }).catch(() => {
      if (!sender.isDestroyed()) sender.send('browser:address-suggestions',{pane,id,entries:[]});
    });
  }
  if (action === 'address:height') {
    const paneIdx = splitScreen && value?.pane === 1 ? 1 : 0;
    const rawHeight = typeof value === 'number' ? value : value?.height;
    if (Number.isFinite(rawHeight)) {
      panes[paneIdx].suggestionHeight = Math.max(0,Math.min(270,Math.round(rawHeight)));
      layout();
    }
  }
  if (action === 'download:toggle') toggleDownloads().catch(console.error);
  if (action === 'quit') window.close();
  const targetPane = typeof value === 'object' && value !== null && (value.pane === 0 || value.pane === 1)
    ? value.pane : activePaneIndex;
  if (action === 'new') newTab('', targetPane);
  if (action === 'select') selectTab(findTabById(value));
  if (action === 'close') closeTab(findTabById(value));
  if (action === 'duplicate') duplicateTab(findTabById(value) || activeTab);
  const rawNavigate = typeof value === 'string' ? value : typeof value?.url === 'string' ? value.url : null;
  if (action === 'navigate' && rawNavigate !== null && !torrents?.offerMagnet(rawNavigate)) {
    const pane = panes[splitScreen && targetPane === 1 ? 1 : 0];
    setActivePane(pane.index, false);
    if (pane.activeTab) navigate(pane.activeTab, searchAddress(rawNavigate));
  }
  if (['back','forward','home'].includes(action)) pageHistory(action, targetPane);
  if (action === 'bookmark') bookmark(targetPane).catch(console.error);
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
  for (const targetSession of [session.defaultSession, webSession]) {
    targetSession.setSpellCheckerEnabled(true);
    const available = new Set(targetSession.availableSpellCheckerLanguages || []);
    const languages = [...new Set([...(targetSession.getSpellCheckerLanguages?.() || []), 'en-US', 'en-GB'])]
      .filter(code => available.has(code));
    if (languages.length) targetSession.setSpellCheckerLanguages(languages);
    targetSession.registerPreloadScript({type:'frame', filePath:autocorrectPreload});
  }
  if (windowsVPN) {
    vpn = require('./vpn.cjs').installVPN({session:webSession,owner:()=>window,openTab:url=>newTab(url),onChange:()=>torrents?.vpnChanged()});
    youtube.useProxy(vpn.toolProxy);
    require('./local-pages.cjs').serveLocalPages({local:session.defaultSession,web:webSession,vpn});
    await vpn.restore();
  }
  const hasTorrentWorker = process.platform === 'win32' && require('node:fs').existsSync(path.join(__dirname,'tools','torrent','python.exe'));
  downloads = downloadManager(data => {
    downloadsState = data;
    publishDownloads();
  },{openTorrent:hasTorrentWorker ? file => torrents.addFile(file) : undefined,testDirectory:smokeTest ? path.join(app.getPath('userData'),'test-downloads') : undefined});
  if (hasTorrentWorker) {
    torrents = installTorrents({owner:() => window,downloads,vpnOn:() => Boolean(vpn?.isOn())});
  }
  const incoming = (event,item) => {
    if (!torrents?.intercept(event,item)) downloads.start(event,item);
  };
  webSession.on('will-download',incoming);
  session.defaultSession.on('will-download',incoming);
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
  microphone = require('./microphone.cjs').installMicrophone({
    folder:app.getPath('userData'),
    owner:() => window,
    activeContents:() => visiblePanes().map(pane => pane.attachedView?.webContents).filter(Boolean),
    cardOffset:contents => {
      if (!window || window.isDestroyed()) return null;
      const {width} = window.getContentBounds();
      if (!splitScreen) return {x:12, y:SINGLE_TOP + 6, maxWidth:width - 24};
      const {leftWidth, rightX, rightWidth} = splitGeometry(width);
      const onRight = paneOfContents(contents)?.index === 1;
      return {x:(onRight ? rightX : 0) + 12, y:SPLIT_TOP + 6, maxWidth:(onRight ? rightWidth : leftWidth) - 24};
    },
    preferences
  });
  webSession.setPermissionRequestHandler((contents,permission,reply,details) => {
    if (permission === 'media') microphone.request(contents,details,reply);
    else reply(allowedWebPermissions.has(permission));
  });
  webSession.setPermissionCheckHandler((contents,permission,origin,details) =>
    permission === 'media' ? microphone.check(contents,origin,details) : allowedWebPermissions.has(permission));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'File',submenu:[
      {label:'New tab',accelerator:'Ctrl+T',click:() => newTab()},
      {label:'Duplicate tab',accelerator:'Ctrl+Shift+D',click:() => duplicateTab(activeTab)},
      ...(torrents ? [{id:'open-torrent',label:'Open torrent file…',accelerator:'Ctrl+O',click:() => torrents.present({browse:true})}] : []),
      {label:'Close tab',accelerator:'Ctrl+W',click:() => closeTab(activeTab)},
      {label:'Quit Nour Browser',accelerator:'Ctrl+Q',click:() => window.close()}
    ]},
    {role:'editMenu'},
    {label:'View',submenu:[
      {id:'toggle-split-screen',label:'Split screen',type:'checkbox',checked:false,accelerator:'Ctrl+Shift+S',click:toggleSplitScreen},
      ...(vpn ? [{id:'view-vpn',label:'Browser VPN…',accelerator:'Ctrl+Shift+U',click:()=>vpn.show()}] : []),
      ...(torrents ? [{id:'view-torrents',label:'Torrents',accelerator:'Ctrl+Shift+J',click:() => torrents.present()}] : []),
      {label:'Downloads',accelerator:'Ctrl+J',click:() => toggleDownloads().catch(console.error)},
      {id:'toggle-browser-fullscreen',label:'Full screen',accelerator:'F11',click:toggleBrowserFullscreen}
    ]},
    {label:'Navigate',submenu:[
      {label:'Add to favourites',accelerator:'Ctrl+B',click:() => bookmark().catch(console.error)},
      {label:'Home',accelerator:'Ctrl+Shift+H',click:() => pageHistory('home')},
      {label:'Back',accelerator:'Alt+Left',click:() => pageHistory('back')},
      {label:'Forward',accelerator:'Alt+Right',click:() => pageHistory('forward')},
      {label:'Reload',accelerator:'Ctrl+R',click:() => attachedView?.webContents.reload()}
    ]}
  ]));
  await createWindow();
  if (!smokeTest) {
    torrents?.openArgument(process.argv);
    if (process.argv.includes('--vpn')) vpn?.show();
    return;
  }
  const assert = require('node:assert/strict');
  const firstHome = activeTab;
  await home.webContents.executeJavaScript("query.value = 'existing search draft'");
  await window.webContents.executeJavaScript("document.querySelector('#address').blur()");
  const freshHome = newTab();
  await Promise.resolve();
  assert.equal(await home.webContents.executeJavaScript('query.value'),'');
  // the cursor waits in the address bar, ready to type
  let focusedBox;
  for (let wait = 0; wait < 40; wait++) {
    focusedBox = await window.webContents.executeJavaScript('document.activeElement?.id');
    if (focusedBox === 'address') break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(focusedBox,'address');
  selectTab(firstHome);
  await Promise.resolve();
  assert.equal(await home.webContents.executeJavaScript('query.value'),'existing search draft');
  closeTab(freshHome);
  console.log('New tabs put the cursor in the address bar; Home search boxes keep their own drafts.');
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
    assert.match(results.defaultFont,/Inter/);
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
    if (req.url === '/login') {
      res.end('<title>Sign-in test</title><form method=post action=/signed-in><input name=user autocomplete=username>'
        + '<input name=pass type=password autocomplete=current-password><button>Sign in</button></form>');
      return;
    }
    if (req.url === '/signed-in') {
      req.resume();
      res.end('<title>Signed in</title><p>Welcome</p>');
      return;
    }
    if (req.url === '/subframe') {
      res.end('<!doctype html><input id=sub type=text>');
      return;
    }
    if (req.url === '/editor') {
      res.end('<!doctype html><title>Editor test</title>'
        + '<input id=plain type=text><textarea id=area></textarea>'
        + '<div id=rich contenteditable=true></div><input id=secret type=password>'
        + '<iframe id=child src=/subframe></iframe>');
      return;
    }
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
    const micLabel = 'Microphone for ' + new URL(url).host;
    try {
      Menu.prototype.popup = function () {items=this.items;};
      await showPageContextMenu(contents,{isEditable:false,selectionText:'Nour Browser'});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),
        ['Copy','New tab','Change theme',micLabel,'Search Google','Search YouTube','Search Google Images','Search Google Maps','Translate with Google','Search Wikipedia']);
      await showPageContextMenu(contents,{isEditable:false,selectionText:''});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),['Copy','New tab','Change theme',micLabel]);
      assert.equal(items[0].enabled,false);
      const themeItem = items.find(item => item.label === 'Change theme');
      const blue = themeItem.submenu.getMenuItemById('blue');
      await blue.click();
      assert.equal(await home.webContents.executeJavaScript('desktopThemeMenu().active'),'blue');
      assert.equal(await window.webContents.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()"),'#f3f7fd');
      await showPageContextMenu(contents,{isEditable:true,selectionText:'private',editFlags:{canCut:true,canCopy:true,canPaste:true}});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),['Cut','Copy','Paste','New tab','Change theme',micLabel]);
      const website = activeTab;
      items.find(item => item.label === 'New tab').click();
      const newHome = activeTab;
      assert.equal(newHome.atHome,true);
      assert.notEqual(newHome,website);
      await showPageContextMenu(home.webContents,{isEditable:false,selectionText:''});
      assert.deepEqual(items.map(item => item.label).filter(Boolean),['Copy','New tab','Change theme']);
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
  if (process.argv.includes('--test-passwords') || process.argv.includes('--test-vault')) {
    const fs = require('node:fs/promises');
    const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
    async function until(check, what) {
      for (let attempt = 0; attempt < 80; attempt++) {
        const value = await check();
        if (value) return value;
        await wait(100);
      }
      throw new Error('Timed out waiting for ' + what);
    }
    const profile = await selectedProfile();
    const loginAddress = new URL('login',url).href;
    const site = new URL(url).origin;
    const loaded = () => new Promise(resolve => activeTab.view.webContents.once('did-finish-load',resolve));
    async function signIn(password, freshPassword) {
      let pageLoaded = loaded();
      navigate(activeTab,loginAddress);
      await pageLoaded;
      const page = activeTab.view.webContents;
      page.focus();
      if (freshPassword) {
        // saved before: the form fills in by itself
        await until(() => page.executeJavaScript("document.querySelector('[name=user]').value === 'demo'"),'the form to fill in');
      } else {
        await page.executeJavaScript("document.querySelector('[name=user]').focus()");
        await page.insertText('demo');
      }
      await page.executeJavaScript("document.querySelector('[name=pass]').focus(); document.querySelector('[name=pass]').select()");
      await page.insertText(password);
      pageLoaded = loaded();
      await page.executeJavaScript("document.querySelector('form').requestSubmit(); true",true);
      await pageLoaded;
      const bubble = await until(() => passwordBubble,'the Save password card');
      await bubble.ready;
      const card = bubble.view.webContents;
      await until(() => card.executeJavaScript("document.body.dataset.ready === 'true'"),'the card to show');
      const shown = await card.executeJavaScript("[document.querySelector('#title').textContent,document.querySelector('#detail').textContent]");
      // the card fits its space under the toolbar, buttons and all
      const fit = await card.executeJavaScript("[Math.ceil(document.querySelector('#save-card').getBoundingClientRect().bottom),innerHeight,innerWidth]");
      assert.ok(fit[0] <= fit[1] && fit[2] >= 300,'Save card is ' + fit[0] + 'px tall in a ' + fit[2] + ' x ' + fit[1] + ' space');
      await card.executeJavaScript("document.querySelector('#save').click()");
      await until(() => !passwordBubble,'the card to close after Save');
      return shown;
    }
    // signing in by typing offers to save; Save keeps it, sealed on disk, for this profile only
    assert.deepEqual(await signIn('test-only-secret'),['Save password?',new URL(url).host + ' · demo']);
    assert.deepEqual((await passwords.forSite(profile,site)).map(({username,password}) => [username,password]),
      [['demo','test-only-secret']]);
    assert.equal((await passwords.forSite('Another profile',site)).length,0);
    const sealed = path.join(app.getPath('userData'),'passwords');
    for (const name of await fs.readdir(sealed)) {
      assert.equal((await fs.readFile(path.join(sealed,name))).includes('test-only-secret'),false);
    }
    // the next visit fills the form in; typing a new password offers to update it
    assert.deepEqual(await signIn('test-only-newer',true),['Update password?',new URL(url).host + ' · demo']);
    assert.equal((await passwords.forSite(profile,site))[0].password,'test-only-newer');
    let pageLoaded = loaded();
    navigate(activeTab,loginAddress);
    await pageLoaded;
    assert.deepEqual(await until(async () => {
      const values = await activeTab.view.webContents.executeJavaScript(
        "[document.querySelector('[name=user]').value,document.querySelector('[name=pass]').value]");
      return values[1] && values;
    },'the saved password to be filled in'),['demo','test-only-newer']);
    // Account → Saved passwords: Show, then moving passwords from an old passphrase vault
    await showPasswordManager(profile);
    let manager = passwordManager.dialogWindow.webContents;
    await until(() => manager.executeJavaScript("document.body.dataset.ready === 'true'"),'Saved passwords to open');
    await manager.executeJavaScript("document.querySelector('#password-list .show').click()");
    await until(() => manager.executeJavaScript("document.querySelector('#password-list .secret').textContent === 'test-only-newer'"),
      'Show to reveal the password');
    passwordManager.dialogWindow.close();
    await until(() => !passwordManager,'Saved passwords to close');
    const {encrypt} = require('./vault.cjs');
    await oldVaults.write(profile,await encrypt(profile,'test-only-vault-passphrase',
      [{origin:'https://old.example',username:'old',password:'test-only-old'}]));
    await showPasswordManager(profile);
    manager = passwordManager.dialogWindow.webContents;
    await until(() => manager.executeJavaScript("document.body.dataset.ready === 'true'"),'Saved passwords to reopen');
    assert.equal(await manager.executeJavaScript("document.querySelector('#old-vault').hidden"),false);
    const tryPassphrase = value => manager.executeJavaScript("document.querySelector('#old-passphrase').value = "
      + JSON.stringify(value) + "; document.querySelector('#old-form').requestSubmit(); true");
    await tryPassphrase('wrong passphrase');
    await until(() => manager.executeJavaScript("/did not unlock/.test(document.querySelector('#status').textContent)"),
      'a wrong passphrase to be refused');
    await tryPassphrase('test-only-vault-passphrase');
    await until(() => manager.executeJavaScript("document.querySelector('#old-vault').hidden"),'the old passwords to move');
    assert.deepEqual((await passwords.list(profile)).map(item => item.username).sort(),['demo','old']);
    assert.equal(await oldVaults.read(profile),null);
    await manager.executeJavaScript("[...document.querySelectorAll('#password-list li')]"
      + ".find(row => row.textContent.includes('old.example')).querySelector('.remove').click()");
    await until(async () => (await passwords.list(profile)).length === 1,'Remove to delete the password');
    passwordManager.dialogWindow.close();
    // Google Drive: the newest change wins both ways, and removals travel too
    const later = Date.now() + 60_000;
    const merged = await passwords.mergeCloud(profile,{version:1,
      records:[{origin:'https://cloud.example',username:'c',password:'test-only-cloud',saved:later}],
      removed:[{origin:site,username:'demo',at:later}]});
    assert.deepEqual((await passwords.list(profile)).map(item => item.username),['c']);
    assert.equal(merged.upload,true);
    assert.equal((await passwords.mergeCloud(profile,merged.cloud)).upload,false);
    console.log('Password saving, updating, filling in, Saved passwords, moving old vault passwords, and Drive merging passed.');
  }
  // Google Drive favorites sync: edits, additions, removals and order from both PCs meet
  const syncCheck = await home.webContents.executeJavaScript(`(() => {
    const item = (name, url) => ({name, url, folder:''});
    const entries = list => list.map(entry => [entry.url, fingerprint(entry)]);
    const names = list => list.map(entry => entry.name);
    const a = item('A','https://a.test/'), b = item('B','https://b.test/'), c = item('C','https://c.test/');
    // here: A renamed, B removed, L added; there: C removed, D added
    const both = names(mergeThreeWay(entries([a,b,c]), [{...a,name:'A renamed'},c,item('L','https://l.test/')],
      [a,b,item('D','https://d.test/')], favoriteKey, fingerprint));
    // reordered here: this order stays, the other PC's new one is added
    const reordered = names(mergeThreeWay(entries([a,b,c]), [c,a,b], [a,b,c,item('D','https://d.test/')],
      favoriteKey, fingerprint));
    if (!profiles.includes('Sync test')) {
      profiles = [...profiles,'Sync test'];
      write(profilesKey,profiles);
    }
    activateProfile('Sync test');
    favorites = [a,b];
    write(profileKey('fieldnote-favorites'),favorites);
    folders = ['Old group'];
    write(profileKey('fieldnote-folders'),folders);
    write(cloudBaseKey('Sync test'),cloudBaseOf(buildCloudSnapshot('Sync test')));
    // the other PC removed B and the group, added C and changed the grid; this one added L
    const cloud = JSON.parse(JSON.stringify({...buildCloudSnapshot('Sync test'),
      favorites:[a,c], folders:[], grid:{cols:7,rows:2}}));
    favorites = [...favorites,item('L','https://l.test/')];
    write(profileKey('fieldnote-favorites'),favorites);
    const used = mergeFromCloud(cloud,'Sync test');
    return {both, reordered, used, names:names(favorites), stored:names(read(profileKey('fieldnote-favorites'),[])),
      folders, grid:read(profileKey('fieldnote-grid'),null)};
  })()`);
  assert.deepEqual(syncCheck,{both:['A renamed','D','L'], reordered:['C','A','B','D'], used:true,
    names:['A','C','L'], stored:['A','C','L'], folders:[], grid:{cols:7,rows:2}});
  console.log('Favorites sync merged edits, additions, removals, order, and grid from both PCs.');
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
  if (process.argv.includes('--test-autocorrect')) {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function sendKeys(contents, text) {
      contents.focus();
      for (const ch of text) {
        if (ch === '\b') {
          contents.sendInputEvent({type:'keyDown', keyCode:'Backspace'});
          contents.sendInputEvent({type:'keyUp', keyCode:'Backspace'});
        } else if (ch === '\n') {
          contents.sendInputEvent({type:'keyDown', keyCode:'Enter'});
          contents.sendInputEvent({type:'char', keyCode:'\r'});
          contents.sendInputEvent({type:'keyUp', keyCode:'Enter'});
        } else {
          const code = ch === ' ' ? 'Space' : ch;
          contents.sendInputEvent({type:'keyDown', keyCode:code});
          contents.sendInputEvent({type:'char', keyCode:ch});
          contents.sendInputEvent({type:'keyUp', keyCode:code});
        }
        await pause(12);
      }
    }
    const editorUrl = new URL('editor', url).href;
    const editorLoaded = new Promise(resolve => activeTab.view.webContents.once('did-finish-load', resolve));
    navigate(activeTab, editorUrl);
    await editorLoaded;
    const page = activeTab.view.webContents;

    // 1. Website <input>: auto-correct on Space, revert on Backspace, keep dismissed word on next Space
    await page.executeJavaScript("document.querySelector('#plain').focus()");
    await sendKeys(page, 'teh ');
    assert.equal(await page.executeJavaScript("document.querySelector('#plain').value"), 'the ');
    await sendKeys(page, '\b');
    assert.equal(await page.executeJavaScript("document.querySelector('#plain').value"), 'teh');
    await sendKeys(page, ' dont!');
    assert.equal(await page.executeJavaScript("document.querySelector('#plain').value"), "teh don't!");

    // 2. Website <textarea> and [contenteditable] and <input type=password>
    await page.executeJavaScript("document.querySelector('#area').focus()");
    await sendKeys(page, 'i beleive ');
    assert.equal(await page.executeJavaScript("document.querySelector('#area').value"), 'I believe ');

    await page.executeJavaScript(`(() => {
      const rich = document.querySelector('#rich');
      rich.textContent = '';
      rich.focus();
      const range = document.createRange();
      range.selectNodeContents(rich);
      range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    })()`);
    await sendKeys(page, 'recieve ');
    assert.equal(await page.executeJavaScript("document.querySelector('#rich').textContent.replace(/\\u00a0/g,' ')"), 'receive ');

    await page.executeJavaScript("document.querySelector('#secret').focus()");
    await sendKeys(page, 'teh ');
    assert.equal(await page.executeJavaScript("document.querySelector('#secret').value"), 'teh ');

    // 3. Subframe <iframe> <input>
    await page.executeJavaScript("document.querySelector('#child').contentDocument.querySelector('#sub').focus()");
    await sendKeys(page, 'THis ');
    assert.equal(await page.executeJavaScript("document.querySelector('#child').contentDocument.querySelector('#sub').value"), 'This ');

    // 4. Toolbar address bar & Home search box
    await window.webContents.executeJavaScript("(() => { const a = document.querySelector('#address'); a.value = ''; a.focus(); })()");
    await sendKeys(window.webContents, 'teh ');
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('#address').value"), 'the ');
    await window.webContents.executeJavaScript("(() => { const a = document.querySelector('#address'); a.value = ''; a.focus(); })()");
    await sendKeys(window.webContents, 'teh.com');
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('#address').value"), 'teh.com');

    pageHistory('home');
    await home.webContents.executeJavaScript("(() => { query.value = ''; query.focus(); })()");
    await sendKeys(home.webContents, 'brwoser ');
    assert.equal(await home.webContents.executeJavaScript('query.value'), 'browser ');
    pageHistory('forward');

    // 5. Right-click spellcheck suggestions & Add to dictionary
    const nativePopup = Menu.prototype.popup;
    let spellItems;
    let replacedWith = '';
    const origReplace = page.replaceMisspelling;
    page.replaceMisspelling = word => { replacedWith = word; };
    try {
      Menu.prototype.popup = function () { spellItems = this.items; };
      await showPageContextMenu(page, {
        isEditable:true,
        misspelledWord:'recieve',
        dictionarySuggestions:['receive', 'relieve'],
        editFlags:{canCut:true, canCopy:true, canPaste:true}
      });
      assert.deepEqual(spellItems.slice(0, 3).map(item => item.label), ['receive', 'relieve', 'Add to dictionary']);
      spellItems[0].click();
      assert.equal(replacedWith, 'receive');
    } finally {
      page.replaceMisspelling = origReplace;
      Menu.prototype.popup = nativePopup;
    }
    console.log('Universal typing auto-correction, Backspace revert, URL/password safety, and spellcheck menu passed.');
  }
  if (process.argv.includes('--test-split-screen')) {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function until(check, label) {
      for (let i = 0; i < 60; i++) {
        const ok = await check();
        if (ok) return ok;
        await pause(50);
      }
      throw new Error('Timed out waiting for ' + label);
    }
    // Ensure pane 0 has two tabs: a website tab and a Home tab
    const firstSiteUrl = url;
    const editorSiteUrl = new URL('editor', url).href;
    navigate(activeTab, firstSiteUrl);
    await new Promise(resolve => activeTab.view.webContents.once('did-finish-load', resolve));
    const secondLeftTab = newTab(editorSiteUrl);
    await new Promise(resolve => secondLeftTab.view.webContents.once('did-finish-load', resolve));
    assert.equal(panes[0].tabs.length, 2);

    // Click Split Screen in toolbar: duplicates all open tabs into the right pane with its own address bar
    await window.webContents.executeJavaScript("document.querySelector('#split-toggle').click(); true");
    await until(() => splitScreen && panes[1].tabs.length === 2, 'split screen to duplicate open tabs');
    await until(() => window.webContents.executeJavaScript(
      "document.body.dataset.split === 'true' && !document.querySelector('#pane-1').hidden && document.querySelectorAll('#tab-list-2 .tab').length === 2"
    ), 'right pane tab strip and address bar to render');

    assert.equal(addressOf(panes[0].tabs[0]), firstSiteUrl);
    assert.equal(addressOf(panes[1].tabs[0]), firstSiteUrl);
    assert.equal(addressOf(panes[0].activeTab), editorSiteUrl);
    assert.equal(addressOf(panes[1].activeTab), editorSiteUrl);
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('#address').value"), editorSiteUrl);
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('#address-2').value"), editorSiteUrl);

    // Verify side-by-side WebContentsView geometry (y = 114, 5 px divider)
    const winWidth = window.getContentBounds().width;
    const leftBounds = panes[0].attachedView.getBounds();
    const rightBounds = panes[1].attachedView.getBounds();
    assert.equal(leftBounds.x, 0);
    assert.equal(leftBounds.y, SPLIT_TOP);
    assert.equal(rightBounds.y, SPLIT_TOP);
    assert.equal(rightBounds.x, leftBounds.width + SPLIT_DIVIDER);
    assert.equal(leftBounds.width + SPLIT_DIVIDER + rightBounds.width, winWidth);

    // Resize divider to 60/40 and verify bounds follow
    await window.webContents.executeJavaScript("window.browser.action('split:ratio', 0.6); true");
    await until(() => panes[0].attachedView.getBounds().width === Math.round((winWidth - SPLIT_DIVIDER) * 0.6), 'split ratio resize');

    // Navigate right pane independently via its own address bar (#address-2) & verify autocorrect in #address-2
    await window.webContents.executeJavaScript("(() => { const a = document.querySelector('#address-2'); a.value = ''; a.focus(); })()");
    for (const ch of 'teh ') await window.webContents.insertText(ch);
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('#address-2').value"), 'the ');
    await window.webContents.executeJavaScript(
      "window.browser.action('navigate', {pane:1, url:" + JSON.stringify(firstSiteUrl) + "}); true"
    );
    await until(() => addressOf(panes[1].activeTab) === firstSiteUrl, 'right pane independent navigation');
    assert.equal(addressOf(panes[0].activeTab), editorSiteUrl, 'left pane remained on its own page');

    // Add a new tab in the right pane (#new-tab-2), then exit split screen back to single pane (y = 86)
    await window.webContents.executeJavaScript("document.querySelector('#new-tab-2').click(); true");
    await until(() => panes[1].tabs.length === 3 && panes[1].activeTab.atHome, 'new tab in right pane');
    assert.equal(panes[0].tabs.length, 2);

    await window.webContents.executeJavaScript("document.querySelector('#split-toggle').click(); true");
    await until(() => !splitScreen, 'split screen to turn off');
    assert.equal(panes[0].attachedView.getBounds().y, SINGLE_TOP);
    assert.equal(panes[0].attachedView.getBounds().width, window.getContentBounds().width);
    closeTab(secondLeftTab);
    console.log('Split screen duplicated open tabs, rendered independent tab strips and address bars, resized, and exited cleanly.');
  }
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
