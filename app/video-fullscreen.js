function installVideoFullscreen(setDesktopFullscreen) {
  let expanded;
  // nour-player-download: Nour's own Download button on YouTube (its closed shadow root
  // hides the inner <button> from composedPath, so the host element stands for it)
  const controls = 'button,[role="button"],[role="slider"],a,input,select,textarea,[contenteditable],nour-player-download';

  function showsPicture(video) {
    const box = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    const visible = typeof video.checkVisibility === 'function'
      ? video.checkVisibility({opacityProperty:true, visibilityProperty:true})
      : style.visibility !== 'hidden';
    return visible && box.width >= 160 && box.height >= 90 && Number(style.opacity) >= 0.5;
  }

  function leaveVideo() {
    if (!expanded) return;
    expanded.restore();
    expanded = undefined;
    setDesktopFullscreen(false);
  }

  function expandVideo(video) {
    const style = video.getAttribute('style');
    const popover = video.getAttribute('popover');
    const usePopover = popover === null && typeof video.showPopover === 'function';
    if (usePopover) {
      video.setAttribute('popover','manual');
      try { video.showPopover(); } catch {}
    }
    for (const [property,value] of Object.entries({
      position:'fixed',inset:'0',width:'100vw',height:'100vh','max-width':'none','max-height':'none',
      margin:'0',padding:'0',border:'0',background:'black','object-fit':'contain','z-index':'2147483647'
    })) video.style.setProperty(property,value,'important');
    video.setAttribute('data-nour-expanded','');
    expanded = {video, restore() {
      if (usePopover) {
        try { video.hidePopover(); } catch {}
        video.removeAttribute('popover');
      }
      if (style === null) video.removeAttribute('style');
      else video.setAttribute('style',style);
      video.removeAttribute('data-nour-expanded');
    }};
    setDesktopFullscreen(true);
  }

  window.addEventListener('dblclick', event => {
    if (!event.isTrusted || event.button !== 0) return;
    const elements = event.composedPath().filter(node => node instanceof Element);
    const directVideo = elements.find(node => node instanceof HTMLVideoElement);
    if (!directVideo && elements.some(node => node.matches(controls))) return;
    const video = directVideo || document.elementsFromPoint(event.clientX,event.clientY)
      .find(node => node instanceof HTMLVideoElement);
    if (!video) return;
    if (expanded?.video === video) {
      event.stopImmediatePropagation();
      leaveVideo();
      return;
    }
    // only a video you can see: a hidden or tiny one could otherwise be used by a page to
    // take the whole screen and draw a fake browser over it
    if (!showsPicture(video)) return;
    const before = document.fullscreenElement;
    if (setDesktopFullscreen && !before) {
      setTimeout(() => {
        if (!video.isConnected || document.fullscreenElement || expanded) return;
        expandVideo(video);
      }, 100);
      return;
    }
    setTimeout(() => {
      if (event.defaultPrevented || !video.isConnected || document.fullscreenElement !== before) return;
      if (before && (before === video || before.contains(video))) document.exitFullscreen().catch(() => {});
      else if (!before && document.fullscreenEnabled) video.requestFullscreen().catch(() => {});
    }, 0);
  }, {capture:true});
  if (setDesktopFullscreen) {
    window.addEventListener('keydown', event => {
      if (event.isTrusted && event.key === 'Escape' && expanded) {
        event.preventDefault();
        leaveVideo();
      }
    }, {capture:true});
  }
  return leaveVideo;
}

// Electron preload entry point
const {ipcRenderer} = require('electron');
const leaveVideo = installVideoFullscreen(enabled => ipcRenderer.send('video-fullscreen',enabled));
ipcRenderer.on('leave-video-fullscreen', leaveVideo);

const editedPasswords = new WeakSet();
window.addEventListener('input', event => {
  if (event.isTrusted && event.target instanceof HTMLInputElement && event.target.type === 'password') {
    editedPasswords.add(event.target);
  }
},true);
window.addEventListener('submit', event => {
  if (!event.isTrusted || !navigator.userActivation.isActive || location.protocol !== 'https:') return;
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const action = event.submitter?.getAttribute('formaction') || form.action;
  if (new URL(action,location.href).origin !== location.origin) return;
  const fields = Array.from(form.elements).filter(field => field instanceof HTMLInputElement && !field.disabled);
  const passwords = fields.filter(field => field.type === 'password' && field.value);
  if (passwords.length !== 1) return;
  const [password] = passwords;
  if (!editedPasswords.has(password) || password.autocomplete.includes('new-password')) return;
  const username = fields.find(field => field.autocomplete.split(/\s+/).includes('username') && field.value)
    || fields.find(field => field.type === 'email' && field.value)
    || fields.slice(0,fields.indexOf(password)).reverse().find(field => field.type === 'text' && field.value);
  ipcRenderer.send('password-submitted',{origin:location.origin,username:username?.value || '',password:password.value});
},true);

function installYouTubeDownloadButton(onDownload,isVideoPage,onPlaying,onEnded) {
  const host = document.createElement('nour-player-download');
  const shadow = host.attachShadow({mode:'closed'});
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host{all:initial;position:absolute;right:16px;top:16px;z-index:1000}
    button{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:5px 12px 5px 6px;
      border:1px solid #cfe7ff99;border-radius:999px;cursor:pointer;white-space:nowrap;
      background:linear-gradient(145deg,#172d52f5,#204c8beb);color:#f5faff;
      box-shadow:0 4px 16px #07152a7a,inset 0 1px #ffffff33;
      font:650 13px system-ui,sans-serif;transition:background .15s,box-shadow .15s}
    button:hover{background:linear-gradient(145deg,#244a82,#326ab1);box-shadow:0 6px 19px #07152aa6}
    button:focus-visible{outline:2px solid #bfdeff;outline-offset:3px}
    .mark{display:grid;place-items:center;width:27px;height:27px;border-radius:50%;
      background:linear-gradient(145deg,#e0f4ff,#9ec6fd);color:#112d52;font:750 18px/1 system-ui,sans-serif}
    @media(max-width:460px){:host{right:8px;top:8px}button{min-height:36px;padding-right:8px;font-size:11px}}
  `);
  shadow.adoptedStyleSheets = [styles];
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label','Download this YouTube video');
  button.title = 'Choose a resolution to download this video';
  const mark = document.createElement('span');
  mark.className = 'mark';
  mark.setAttribute('aria-hidden','true');
  mark.textContent = '↓';
  button.append(mark,'Download video');
  button.addEventListener('click',event => {
    if (!event.isTrusted) return;
    event.stopPropagation();
    onDownload();
  });
  button.addEventListener('dblclick',event => event.stopPropagation());
  shadow.append(button);

  let pending = false;
  let requestedPage;
  function update() {
    pending = false;
    if (!isVideoPage()) {
      host.remove();
      return;
    }
    const video = document.querySelector('ytd-reel-video-renderer[is-active] .html5-video-player video')
      || document.querySelector('#movie_player.html5-video-player video');
    const player = video?.closest('.html5-video-player');
    if (player && host.parentNode !== player) player.append(host);
    if (!player) host.remove();
    if (onPlaying && player && !player.classList.contains('ad-showing')
        && !video.paused && video.readyState >= 2 && requestedPage !== location.href) {
      requestedPage = location.href;
      onPlaying();
    }
  }
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(update);
  }
  const observe = () => {
    new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true});
    schedule();
  };
  if (document.documentElement) observe();
  else document.addEventListener('DOMContentLoaded',observe,{once:true});
  document.addEventListener('playing',update,true);
  document.addEventListener('ended',event => {
    const video = event.target;
    if (!onEnded || !event.isTrusted || !isVideoPage() || !(video instanceof HTMLVideoElement)) return;
    const player = video.closest('.html5-video-player');
    if (player && !player.classList.contains('ad-showing')) onEnded(location.href);
  },true);
  window.addEventListener('yt-navigate-finish',schedule);
  window.addEventListener('popstate',schedule);
}

function installYouTubeShortcuts(leaveExpanded) {
  function isTypingTarget(event) {
    return event.composedPath().some(node =>
      node instanceof Element && (
        node.matches('input,textarea,select,[contenteditable=""],[contenteditable="true"],[role="textbox"]')
        || node.isContentEditable
      )
    );
  }
  window.addEventListener('keydown', event => {
    if (!event.isTrusted || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event)) return;
    const key = event.code === 'KeyF' || event.key.toLowerCase() === 'f' ? 'f'
      : event.code === 'KeyN' || event.key.toLowerCase() === 'n' ? 'n'
      : event.code === 'KeyP' || event.key.toLowerCase() === 'p' ? 'p'
      : '';
    if (!key) return;
    const player = document.querySelector('ytd-reel-video-renderer[is-active] .html5-video-player')
      || document.querySelector('#movie_player.html5-video-player');
    if (!player) return;

    if (key === 'f') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (document.querySelector('video[data-nour-expanded]')) {
        leaveExpanded();
        return;
      }
      const fsBtn = player.querySelector('.ytp-fullscreen-button');
      if (fsBtn && fsBtn.offsetParent !== null) {
        fsBtn.click();
      } else if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        (player.querySelector('video') || player).requestFullscreen?.().catch(() => {});
      }
    } else if (key === 'n') {
      const nextBtn = player.querySelector('.ytp-next-button')
        || document.querySelector('#navigation-button-down button');
      if (nextBtn) {
        event.preventDefault();
        event.stopImmediatePropagation();
        nextBtn.click();
      }
    } else if (key === 'p') {
      const prevBtn = player.querySelector('.ytp-prev-button')
        || document.querySelector('#navigation-button-up button');
      event.preventDefault();
      event.stopImmediatePropagation();
      if (prevBtn && prevBtn.offsetParent !== null && prevBtn.getAttribute('aria-disabled') !== 'true') {
        prevBtn.click();
      } else {
        history.back();
      }
    }
  }, {capture:true});
}

if (location.protocol === 'https:' && ['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(location.hostname)) {
  installYouTubeShortcuts(leaveVideo);
  installYouTubeDownloadButton(() => ipcRenderer.send('youtube:open-picker'),() =>
    (location.pathname === '/watch' && /^[\w-]{11}$/.test(new URLSearchParams(location.search).get('v') || ''))
    || /^\/(shorts|live|embed)\/[\w-]{11}\/?$/.test(location.pathname),
  () => ipcRenderer.send('youtube:video-playing'),
  address => ipcRenderer.send('youtube:video-ended',address));
}
