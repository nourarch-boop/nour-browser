// a Lucide line icon from the page's own set
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('class','n-ico');
  svg.setAttribute('aria-hidden','true');
  const use = document.createElementNS('http://www.w3.org/2000/svg','use');
  use.setAttribute('href','#i-' + name);
  svg.append(use);
  return svg;
}
for (const button of document.querySelectorAll('[data-menu]')) {
  button.onclick = () => {
    const {left,bottom} = button.getBoundingClientRect();
    window.browser.action('menu',{name:button.dataset.menu,x:Math.round(left),y:Math.round(bottom + 4)});
  };
}
const downloadsToggle = document.querySelector('#downloads-toggle');
window.browser.onDownloads(({open,running}) => {
  downloadsToggle.setAttribute('aria-expanded',String(open));
  document.querySelector('#downloads-count').textContent = running || '';
});
const torrentsButton = document.getElementById('torrents');
torrentsButton.onclick = () => window.browser.action('torrents');
downloadsToggle.onclick = () => window.browser.action('download:toggle');
document.getElementById('quit-browser').onclick = () => window.browser.action('quit');
const splitToggle = document.getElementById('split-toggle');
splitToggle.onclick = () => window.browser.action('split:toggle');

const downloadSpeed = document.querySelector('#download-speed');
const uploadSpeed = document.querySelector('#upload-speed');
window.browser.onNetworkSpeed(speed => {
  downloadSpeed.textContent = speed ? speed.download.toFixed(2) + ' MB/s' : '— MB/s';
  uploadSpeed.textContent = speed ? speed.upload.toFixed(2) + ' MB/s' : '— MB/s';
});

const singleTabsSlot = document.getElementById('single-tabs-slot');
const singleToolsSlot = document.getElementById('single-tools-slot');
const splitToolsSlot = document.getElementById('split-tools-slot');
const pane0Tabs = document.getElementById('pane-0-tabs');
const globalTools = document.getElementById('global-tools');
const panesChrome = document.getElementById('panes-chrome');
const splitDivider = document.getElementById('split-divider');

let isSplit = false;
let currentSplitRatio = 0.5;

function applySplitColumnWidth() {
  if (!isSplit) {
    panesChrome.style.removeProperty('--left-pane');
    return;
  }
  const usable = Math.max(0, window.innerWidth - 5);
  const leftWidth = Math.round(usable * currentSplitRatio);
  panesChrome.style.setProperty('--left-pane', leftWidth + 'px');
}

function createPaneController(paneIndex, {
  root, tabList, newTabButton, form, address, bookmark, backButton, forwardButton, homeButton, suggestions
}) {
  let requestId = 0;
  let matches = [];
  let selected = -1;
  let editingAddress = false;
  let displayedTab;
  let displayedAddress;
  const optionPrefix = paneIndex === 0 ? 'address-option-' : 'address-2-option-';

  function closeSuggestions() {
    const wasOpen = !suggestions.hidden;
    requestId++;
    matches = [];
    selected = -1;
    suggestions.hidden = true;
    suggestions.replaceChildren();
    address.setAttribute('aria-expanded','false');
    address.removeAttribute('aria-activedescendant');
    if (wasOpen) window.browser.action('address:height',{pane:paneIndex,height:0});
  }
  function chooseSuggestion(index) {
    const match = matches[index];
    if (!match) return;
    address.value = match.url;
    closeSuggestions();
    window.browser.action('navigate',{pane:paneIndex,url:match.url});
    address.blur();
  }
  function selectSuggestion(index) {
    selected = index;
    for (const [i,option] of [...suggestions.children].entries()) {
      option.setAttribute('aria-selected',String(i === selected));
    }
    if (selected < 0) address.removeAttribute('aria-activedescendant');
    else address.setAttribute('aria-activedescendant',optionPrefix + selected);
  }
  function onSuggestions({id,entries}) {
    if (id !== requestId || document.activeElement !== address || !address.value.trim()) return;
    if (!entries.length) { closeSuggestions(); return; }
    matches = entries;
    suggestions.replaceChildren();
    for (const [index,match] of matches.entries()) {
      const option = document.createElement('div');
      option.id = optionPrefix + index;
      option.setAttribute('role','option');
      const title = document.createElement('span');
      title.className = 'suggestion-title';
      title.textContent = match.title;
      const url = document.createElement('span');
      url.className = 'suggestion-url';
      url.textContent = match.url;
      option.append(title,url);
      option.addEventListener('pointerdown',event => event.preventDefault());
      option.addEventListener('click',() => chooseSuggestion(index));
      suggestions.append(option);
    }
    suggestions.hidden = false;
    address.setAttribute('aria-expanded','true');
    selectSuggestion(-1);
    window.browser.action('address:height',{pane:paneIndex,height:suggestions.offsetHeight});
  }

  root.addEventListener('pointerdown', () => {
    if (isSplit) window.browser.action('pane:focus', paneIndex);
  }, true);
  address.addEventListener('focus', () => {
    if (isSplit) window.browser.action('pane:focus', paneIndex);
  });
  address.addEventListener('input',() => {
    editingAddress = true;
    closeSuggestions();
    if (address.value.trim()) {
      window.browser.action('address:suggest',{pane:paneIndex,id:requestId,query:address.value});
    }
  });
  address.addEventListener('keydown',event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      closeSuggestions();
      return;
    }
    if (!matches.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? selected + 1 : selected < 0 ? matches.length - 1 : selected - 1;
      selectSuggestion(next >= matches.length ? -1 : next);
    } else if (event.key === 'Enter' && selected >= 0) {
      event.preventDefault();
      chooseSuggestion(selected);
    }
  });
  address.addEventListener('blur',() => {
    editingAddress = false;
    closeSuggestions();
  });

  const showChosenTab = () => tabList.querySelector('[aria-current=true]')?.parentElement.scrollIntoView({block:'nearest',inline:'nearest'});

  form.onsubmit = event => {
    event.preventDefault();
    closeSuggestions();
    window.browser.action('navigate',{pane:paneIndex,url:address.value});
    address.blur();
  };
  newTabButton.onclick = () => window.browser.action('new',{pane:paneIndex});
  backButton.onclick = () => window.browser.action('back',{pane:paneIndex});
  forwardButton.onclick = () => window.browser.action('forward',{pane:paneIndex});
  homeButton.onclick = () => window.browser.action('home',{pane:paneIndex});
  bookmark.onclick = () => window.browser.action('bookmark',{pane:paneIndex});

  function render({tabs, active, url, back, forward, saved}, isActivePane) {
    root.dataset.active = String(Boolean(isActivePane));
    tabList.replaceChildren();
    for (const tab of tabs) {
      const group = document.createElement('div');
      group.className = 'tab';
      const select = document.createElement('button');
      select.type = 'button';
      const title = document.createElement('span');
      title.textContent = tab.title;
      select.append(icon(tab.home ? 'home' : 'globe'),title);
      select.title = tab.title;
      select.setAttribute('aria-current', String(tab.id === active));
      select.onclick = () => window.browser.action('select', tab.id);
      const close = document.createElement('button');
      close.type = 'button';
      close.append(icon('x'));
      close.setAttribute('aria-label', 'Close ' + tab.title);
      close.onclick = () => window.browser.action('close', tab.id);
      group.addEventListener('auxclick', event => {
        if (event.button !== 1) return;
        event.preventDefault();
        window.browser.action('close', tab.id);
      });
      group.addEventListener('contextmenu', event => {
        event.preventDefault();
        window.browser.action('tab:menu', {id:tab.id, x:Math.round(event.clientX), y:Math.round(event.clientY)});
      });
      group.append(select, close);
      tabList.append(group);
    }
    showChosenTab();
    if (displayedTab !== active || document.activeElement !== address) {
      closeSuggestions();
      address.value = url;
      editingAddress = false;
    } else if (displayedAddress !== url && !editingAddress) {
      address.value = url;
    }
    displayedTab = active;
    displayedAddress = url;
    backButton.disabled = !back;
    forwardButton.disabled = !forward;
    bookmark.disabled = !url;
    bookmark.setAttribute('aria-pressed', String(saved));
    bookmark.title = saved ? 'Saved to favourites' : 'Add to favourites (Ctrl+B)';
    bookmark.setAttribute('aria-label', bookmark.title);
  }

  function focusAddress() {
    closeSuggestions();
    address.focus();
    address.select();
  }

  return {render, onSuggestions, closeSuggestions, focusAddress, showChosenTab, tabList, newTabButton};
}

const paneControllers = [
  createPaneController(0, {
    root:document.getElementById('pane-0'),
    tabList:document.getElementById('tab-list'),
    newTabButton:document.getElementById('new-tab'),
    form:document.getElementById('address-bar'),
    address:document.getElementById('address'),
    bookmark:document.getElementById('bookmark'),
    backButton:document.getElementById('back'),
    forwardButton:document.getElementById('forward'),
    homeButton:document.getElementById('home'),
    suggestions:document.getElementById('address-suggestions')
  }),
  createPaneController(1, {
    root:document.getElementById('pane-1'),
    tabList:document.getElementById('tab-list-2'),
    newTabButton:document.getElementById('new-tab-2'),
    form:document.getElementById('address-bar-2'),
    address:document.getElementById('address-2'),
    bookmark:document.getElementById('bookmark-2'),
    backButton:document.getElementById('back-2'),
    forwardButton:document.getElementById('forward-2'),
    homeButton:document.getElementById('home-2'),
    suggestions:document.getElementById('address-suggestions-2')
  })
];

function syncSplitLayout(nextSplit) {
  if (isSplit === nextSplit) return;
  isSplit = nextSplit;
  document.body.dataset.split = String(isSplit);
  pane0Tabs.hidden = !isSplit;
  splitDivider.hidden = !isSplit;
  document.getElementById('pane-1').hidden = !isSplit;
  if (isSplit) {
    pane0Tabs.append(paneControllers[0].tabList, paneControllers[0].newTabButton);
    splitToolsSlot.append(globalTools);
  } else {
    paneControllers[1].closeSuggestions();
    singleTabsSlot.append(paneControllers[0].tabList, paneControllers[0].newTabButton);
    singleToolsSlot.append(globalTools);
  }
}

splitDivider.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !isSplit) return;
  event.preventDefault();
  const pointerId = event.pointerId;
  splitDivider.setPointerCapture(pointerId);
  splitDivider.classList.add('dragging');
  function onMove(moveEvent) {
    if (moveEvent.pointerId !== pointerId) return;
    const ratio = Math.max(0.25, Math.min(0.75, moveEvent.clientX / Math.max(1, window.innerWidth)));
    currentSplitRatio = ratio;
    applySplitColumnWidth();
    window.browser.action('split:ratio', ratio);
  }
  function onEnd(endEvent) {
    if (endEvent.pointerId !== pointerId) return;
    splitDivider.classList.remove('dragging');
    splitDivider.removeEventListener('pointermove', onMove);
    splitDivider.removeEventListener('pointerup', onEnd);
    splitDivider.removeEventListener('pointercancel', onEnd);
  }
  splitDivider.addEventListener('pointermove', onMove);
  splitDivider.addEventListener('pointerup', onEnd);
  splitDivider.addEventListener('pointercancel', onEnd);
});
splitDivider.addEventListener('dblclick', () => {
  if (!isSplit) return;
  currentSplitRatio = 0.5;
  applySplitColumnWidth();
  window.browser.action('split:ratio', 0.5);
});

window.addEventListener('blur', () => {
  for (const controller of paneControllers) controller.closeSuggestions();
});
window.addEventListener('resize', () => {
  applySplitColumnWidth();
  for (const controller of paneControllers) controller.showChosenTab();
});

window.browser.onSuggestions(data => {
  const pane = data?.pane === 1 ? 1 : 0;
  paneControllers[pane].onSuggestions(data);
});

window.browser.onState(state => {
  const {version, torrentsAvailable, split = false, splitRatio = 0.5, activePane = 0, panes} = state;
  document.querySelector('#version').textContent = 'V' + version;
  torrentsButton.hidden = !torrentsAvailable;
  currentSplitRatio = splitRatio;
  syncSplitLayout(Boolean(split));
  applySplitColumnWidth();
  splitToggle.setAttribute('aria-pressed', String(Boolean(split)));
  splitToggle.title = split ? 'Exit split screen (Ctrl+Shift+S)' : 'Split screen and duplicate tabs (Ctrl+Shift+S)';
  splitToggle.setAttribute('aria-label', splitToggle.title);
  const paneStates = Array.isArray(panes) && panes.length ? panes : [state];
  paneControllers[0].render(paneStates[0], !split || activePane === 0);
  if (split && paneStates[1]) {
    paneControllers[1].render(paneStates[1], activePane === 1);
  }
});

// a new tab: the cursor waits in the address bar (any text in it is selected, so typing replaces it)
window.browser.onFocusAddress?.((pane = 0) => {
  const target = pane === 1 && isSplit ? 1 : 0;
  paneControllers[target].focusAddress();
});

const shield=document.getElementById('vpn');
shield.onclick=()=>window.browser.action('vpn:quick');
shield.oncontextmenu=event=>{event.preventDefault();window.browser.action('vpn');};
window.browser.onVPN(({phase,exit,quick,setup})=>{
  shield.hidden=false;
  shield.dataset.state=phase;
  shield.querySelector('b').textContent=phase==='connected'?exit:phase==='blocked'?'Blocked':phase==='connecting'?'…':'Off';
  const action=setup?'Return to Proton setup':phase==='off'&&quick?'Connect to '+quick:
    phase==='connected'?'Connected to '+exit:phase==='blocked'?'Web tabs blocked':phase==='connecting'?'Connecting':'Set up browser VPN';
  shield.title=action+' · Right-click or press Ctrl+Shift+U for VPN settings';
  shield.setAttribute('aria-label',shield.title);
});

window.browser.action('ready');
