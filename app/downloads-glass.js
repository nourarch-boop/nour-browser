const downloadsList = document.querySelector('#downloads-list');
const pin = document.querySelector('#downloads-pin');
function prettySize(bytes) {
  if (bytes >= 1_000_000) return (bytes / 1_000_000).toFixed(1) + ' MB';
  if (bytes >= 1000) return (bytes / 1000).toFixed(1) + ' KB';
  return bytes + ' B';
}
function downloadButton(entry, id, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'n-btn';
  button.textContent = label;
  button.dataset.download = entry.id;
  button.dataset.downloadAction = id;
  button.onclick = () => window.browser.action('download:' + id,entry.id);
  return button;
}
window.browser.onDownloads(({open,pinned,entries}) => {
  const focus = document.activeElement?.dataset.download;
  const action = document.activeElement?.dataset.downloadAction;
  pin.setAttribute('aria-pressed',String(pinned));
  pin.title = pinned ? 'Unpin and hide Downloads' : 'Pin Downloads';
  document.querySelector('#downloads-empty').hidden = entries.length > 0;
  document.querySelector('#downloads-clear').hidden = !entries.some(entry => !['progressing','paused'].includes(entry.state) && !entry.resumable);
  const fragment = document.createDocumentFragment();
  let restoreFocus;
  for (const entry of entries) {
    const listItem = document.createElement('li');
    listItem.className = 'download-entry';
    const type = document.createElement('span');
    type.className = 'file-type n-tiny';
    type.setAttribute('aria-hidden','true');
    const extension = entry.name.split('.').at(-1);
    type.textContent = entry.torrent ? 'BT' : /^[a-z0-9]{1,4}$/i.test(extension) && entry.name.includes('.') ? extension.toUpperCase() : 'FILE';
    listItem.append(type);
    const detail = document.createElement('div');
    detail.className = 'download-detail';
    listItem.append(detail);
    const name = document.createElement('strong');
    name.textContent = entry.name;
    detail.append(name);
    const ongoing = ['progressing','paused'].includes(entry.state) || entry.resumable;
    if (ongoing) {
      const progress = document.createElement('progress');
      progress.className = 'n-bar';
      progress.setAttribute('aria-label','Progress for ' + entry.name);
      if (entry.total > 0) {
        progress.max = entry.total;
        progress.value = entry.received;
      }
      detail.append(progress);
    }
    const message = document.createElement('p');
    message.textContent = entry.notice || ({
      progressing:prettySize(entry.received) + (entry.total > 0 ? ' of ' + prettySize(entry.total) : ''),
      completed:'Complete · ' + prettySize(entry.received),
      paused:'Paused', cancelled:'Cancelled', interrupted:'Interrupted'
    })[entry.state];
    detail.append(message);
    const actions = document.createElement('div');
    actions.className = 'download-actions';
    const buttons = entry.state === 'completed' ? [['open','Open'],['folder','Show in folder']]
      : ongoing ? [
        ...(entry.torrent ? [['details','Details']] : []),
        ...(entry.state === 'progressing' && entry.pausable !== false ? [['pause','Pause']] : entry.resumable ? [['resume','Resume']] : []),
        ['cancel','Cancel']
      ] : [];
    for (const [key,label] of buttons) {
      const button = downloadButton(entry,key,label);
      if (entry.id === focus && key === action) restoreFocus = button;
      actions.append(button);
    }
    listItem.append(actions);
    fragment.append(listItem);
  }
  downloadsList.replaceChildren(fragment);
  if (open) restoreFocus?.focus();
});
document.querySelector('#downloads-close').onclick = () => window.browser.action('download:hide');
document.querySelector('#downloads-clear').onclick = () => window.browser.action('download:clear');
pin.onclick = () => window.browser.action('download:pin');
window.addEventListener('keydown',event => {
  if (event.key === 'Escape') window.browser.action('download:hide');
});
const handle = document.querySelector('#downloads-handle');
let lastPoint;
handle.addEventListener('pointerdown',event => {
  if (event.button !== 0 || event.target.closest('button')) return;
  lastPoint = {x:event.screenX,y:event.screenY};
  handle.setPointerCapture(event.pointerId);
});
handle.addEventListener('pointermove',event => {
  if (!lastPoint) return;
  const next = {x:event.screenX,y:event.screenY};
  window.browser.action('download:move',{x:next.x-lastPoint.x,y:next.y-lastPoint.y});
  lastPoint = next;
});
for (const event of ['pointerup','pointercancel','lostpointercapture']) {
  handle.addEventListener(event,() => { lastPoint = undefined; });
}
window.browser.action('download:ready');
