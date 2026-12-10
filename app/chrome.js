window.browser.onTheme(colors => {
  for (const [role,color] of Object.entries(colors)) document.documentElement.style.setProperty('--' + role,color);
});
const downloadsToggle = document.querySelector('#downloads-toggle');
window.browser.onDownloads(({open,running}) => {
  downloadsToggle.setAttribute('aria-expanded',String(open));
  document.querySelector('#downloads-count').textContent = running || '';
});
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
let displayedTab;
let displayedAddress;
window.browser.onState(({tabs, active, url, back, forward, saved}) => {
  tabList.replaceChildren();
  for (const tab of tabs) {
    const group = document.createElement('div');
    group.className = 'tab';
    const select = document.createElement('button');
    select.textContent = tab.title;
    select.title = tab.title;
    select.setAttribute('aria-current', String(tab.id === active));
    select.onclick = () => window.browser.action('select', tab.id);
    const close = document.createElement('button');
    close.textContent = '×';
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
  if (document.activeElement !== address || displayedTab !== active || displayedAddress !== url) address.value = url;
  displayedTab = active;
  displayedAddress = url;
  document.querySelector('#back').disabled = !back;
  document.querySelector('#forward').disabled = !forward;
  bookmark.disabled = !url;
  bookmark.textContent = saved ? '★' : '☆';
  bookmark.setAttribute('aria-pressed', String(saved));
  bookmark.title = saved ? 'Saved to Favorites' : 'Add to Favorites (Ctrl+B)';
  bookmark.setAttribute('aria-label', bookmark.title);
});
// a new tab: the cursor waits in the address bar (any text in it is selected, so typing replaces it)
window.browser.onFocusAddress?.(() => {
  address.focus();
  address.select();
});
document.querySelector('#address-bar').onsubmit = event => {
  event.preventDefault();
  window.browser.action('navigate', address.value);
  address.blur();
};
for (const [id, action] of [['new-tab','new'],['back','back'],['forward','forward'],['home','home'],['bookmark','bookmark'],['quit-browser','quit']]) {
  document.getElementById(id).onclick = () => window.browser.action(action);
}
window.browser.action('ready');
