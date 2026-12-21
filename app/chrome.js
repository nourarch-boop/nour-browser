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
const downloadSpeed = document.querySelector('#download-speed');
const uploadSpeed = document.querySelector('#upload-speed');
window.browser.onNetworkSpeed(speed => {
  downloadSpeed.textContent = speed ? speed.download.toFixed(2) + ' MB/s' : '— MB/s';
  uploadSpeed.textContent = speed ? speed.upload.toFixed(2) + ' MB/s' : '— MB/s';
});
const tabList = document.querySelector('#tab-list');
const address = document.querySelector('#address');
const bookmark = document.querySelector('#bookmark');
const suggestions = document.querySelector('#address-suggestions');
let requestId = 0;
let matches = [];
let selected = -1;
let editingAddress = false;
function closeSuggestions() {
  const wasOpen = !suggestions.hidden;
  requestId++;
  matches = [];
  selected = -1;
  suggestions.hidden = true;
  suggestions.replaceChildren();
  address.setAttribute('aria-expanded','false');
  address.removeAttribute('aria-activedescendant');
  if (wasOpen) window.browser.action('address:height',0);
}
function chooseSuggestion(index) {
  const match = matches[index];
  if (!match) return;
  address.value = match.url;
  closeSuggestions();
  window.browser.action('navigate',match.url);
  address.blur();
}
function selectSuggestion(index) {
  selected = index;
  for (const [i,option] of [...suggestions.children].entries()) {
    option.setAttribute('aria-selected',String(i === selected));
  }
  if (selected < 0) address.removeAttribute('aria-activedescendant');
  else address.setAttribute('aria-activedescendant','address-option-' + selected);
}
window.browser.onSuggestions(({id,entries}) => {
  if (id !== requestId || document.activeElement !== address || !address.value.trim()) return;
  if (!entries.length) { closeSuggestions(); return; }
  matches = entries;
  suggestions.replaceChildren();
  for (const [index,match] of matches.entries()) {
    const option = document.createElement('div');
    option.id = 'address-option-' + index;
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
  window.browser.action('address:height',suggestions.offsetHeight);
});
address.addEventListener('input',() => {
  editingAddress = true;
  closeSuggestions();
  if (address.value.trim()) {
    window.browser.action('address:suggest',{id:requestId,query:address.value});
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
window.addEventListener('blur',closeSuggestions);
const showChosenTab = () => tabList.querySelector('[aria-current=true]')?.parentElement.scrollIntoView({block:'nearest',inline:'nearest'});
window.addEventListener('resize',showChosenTab);
let displayedTab;
let displayedAddress;
window.browser.onState(({tabs, active, url, back, forward, saved, version, torrentsAvailable}) => {
  document.querySelector('#version').textContent = 'V' + version;
  torrentsButton.hidden = !torrentsAvailable;
  tabList.replaceChildren();
  for (const tab of tabs) {
    const group = document.createElement('div');
    group.className = 'tab';
    const select = document.createElement('button');
    const title = document.createElement('span');
    title.textContent = tab.title;
    select.append(icon(tab.home ? 'home' : 'globe'),title);
    select.title = tab.title;
    select.setAttribute('aria-current', String(tab.id === active));
    select.onclick = () => window.browser.action('select', tab.id);
    const close = document.createElement('button');
    close.append(icon('x'));
    close.setAttribute('aria-label', 'Close ' + tab.title);
    close.onclick = () => window.browser.action('close', tab.id);
    group.addEventListener('auxclick', event => {
      if (event.button !== 1) return;
      event.preventDefault();
      window.browser.action('close', tab.id);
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
  document.querySelector('#back').disabled = !back;
  document.querySelector('#forward').disabled = !forward;
  bookmark.disabled = !url;
  bookmark.setAttribute('aria-pressed', String(saved));
  bookmark.title = saved ? 'Saved to favourites' : 'Add to favourites (Ctrl+B)';
  bookmark.setAttribute('aria-label', bookmark.title);
});
// a new tab: the cursor waits in the address bar (any text in it is selected, so typing replaces it)
window.browser.onFocusAddress?.(() => {
  closeSuggestions();
  address.focus();
  address.select();
});
document.querySelector('#address-bar').onsubmit = event => {
  event.preventDefault();
  closeSuggestions();
  window.browser.action('navigate', address.value);
  address.blur();
};
for (const [id, action] of [['new-tab','new'],['back','back'],['forward','forward'],['home','home'],['bookmark','bookmark'],['quit-browser','quit']]) {
  document.getElementById(id).onclick = () => window.browser.action(action);
}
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
