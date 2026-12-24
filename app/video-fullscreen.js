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
const {ipcRenderer, webFrame} = require('electron');

window.addEventListener('wheel', event => {
  if (!event.isTrusted || !event.ctrlKey || !event.deltaY || !event.cancelable) return;
  event.preventDefault();
  webFrame.setZoomLevel(webFrame.getZoomLevel() + (event.deltaY < 0 ? 1 : -1));
}, {capture:true, passive:false});
const leaveVideo = installVideoFullscreen(enabled => ipcRenderer.send('video-fullscreen',enabled));
ipcRenderer.on('leave-video-fullscreen', leaveVideo);

// Saved passwords: sites on https (or a server on this PC) only, the same rule main uses
const passwordSite = location.protocol === 'https:'
  || (location.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(location.hostname));
const editedPasswords = new WeakSet();
window.addEventListener('input', event => {
  if (event.isTrusted && event.target instanceof HTMLInputElement && event.target.type === 'password') {
    editedPasswords.add(event.target);
  }
},true);
window.addEventListener('submit', event => {
  if (!event.isTrusted || !navigator.userActivation.isActive || !passwordSite) return;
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

// Filling in saved passwords on a sign-in page. With one saved sign-in for the site, the
// form is filled as soon as it appears. With several, clicking the username or password
// field shows them in a small list to choose from. Only visible fields are filled, and a
// field you've already typed into is left alone.
function installPasswordFill() {
  const filled = new WeakSet();
  let saved;
  const signIns = (fresh = false) => {
    if (fresh || !saved) saved = ipcRenderer.invoke('passwords:for-page').catch(() => []);
    return saved;
  };
  const shown = field => field.isConnected && !field.disabled && !field.readOnly
    && field.getClientRects().length > 0 && getComputedStyle(field).visibility !== 'hidden';
  const passwordFields = () => [...document.querySelectorAll('input[type=password]')]
    .filter(field => shown(field) && !field.autocomplete.includes('new-password'));
  function usernameFor(password) {
    const scope = password.form ? [...password.form.elements] : [...document.querySelectorAll('input')];
    const fields = scope.filter(field => field instanceof HTMLInputElement && shown(field));
    return fields.find(field => field.autocomplete.split(/\s+/).includes('username'))
      || fields.find(field => field.type === 'email')
      || fields.slice(0,fields.indexOf(password)).reverse().find(field => ['text','email','tel'].includes(field.type));
  }
  // set the way typing would, so the site's own scripts (React and others) notice it
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
  function put(field, value) {
    valueSetter.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function fill(password, signIn) {
    const username = usernameFor(password);
    if (username && signIn.username && username.value !== signIn.username) put(username,signIn.username);
    put(password,signIn.password);
    filled.add(password);
  }

  let scheduled;
  async function fillPage() {
    scheduled = undefined;
    const empty = passwordFields().filter(field => !field.value && !filled.has(field) && !editedPasswords.has(field));
    if (!empty.length) return;
    const logins = await signIns();
    for (const password of empty) {
      if (password.value || filled.has(password) || editedPasswords.has(password)) continue;
      const typed = usernameFor(password)?.value;
      const choice = typed ? logins.find(login => login.username === typed)
        : logins.length === 1 ? logins[0] : undefined;
      if (choice) fill(password,choice);
    }
  }
  const schedule = () => { scheduled ??= setTimeout(fillPage,400); };

  // the small list of saved sign-ins under the field you clicked
  let chooser;
  function closeChooser() {
    chooser?.host.remove();
    chooser = undefined;
  }
  function passwordForField(field) {
    if (field.type === 'password') return field;
    return passwordFields().find(password => usernameFor(password) === field);
  }
  async function offerChoices(field) {
    const password = passwordForField(field);
    if (!password) return;
    const logins = await signIns(true);
    if (!logins.length || document.activeElement !== field) return;
    closeChooser();
    const host = document.createElement('nour-password-choices');
    const shadow = host.attachShadow({mode:'closed'});
    const styles = new CSSStyleSheet();
    styles.replaceSync(`
      :host{all:initial;position:fixed;z-index:2147483647}
      div{color-scheme:light dark;display:grid;min-width:220px;max-width:360px;padding:6px;border-radius:12px;background:light-dark(#fff,#323232);
        border:1px solid light-dark(#d3d8dd,#474747);box-shadow:0 3px 20px light-dark(rgba(0,0,0,.1),rgba(0,0,0,.4));
        font:13px Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:light-dark(#2a2f35,#e1e1e1)}
      p{margin:6px 12px;font-size:11px;letter-spacing:1.9px;text-transform:uppercase;color:light-dark(#6b727a,#a0a0a0)}
      button{all:unset;cursor:pointer;padding:6px 12px;border-radius:7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      button:hover,button:focus-visible{background:light-dark(#e8ebee,#3d3d3d)}
    `);
    shadow.adoptedStyleSheets = [styles];
    const box = document.createElement('div');
    const label = document.createElement('p');
    label.textContent = 'Saved passwords';
    box.append(label);
    for (const login of logins) {
      const choice = document.createElement('button');
      choice.textContent = login.username || '(no username)';
      // keeps the focus in the field while choosing
      choice.addEventListener('pointerdown',event => event.preventDefault());
      choice.addEventListener('click',event => {
        if (!event.isTrusted) return;
        fill(password,login);
        closeChooser();
      });
      box.append(choice);
    }
    shadow.append(box);
    const place = field.getBoundingClientRect();
    host.style.setProperty('left',Math.max(4,Math.min(place.left,innerWidth - 230)) + 'px','important');
    host.style.setProperty('top',Math.min(place.bottom + 4,innerHeight - 40) + 'px','important');
    document.documentElement.append(host);
    chooser = {host,field};
  }

  window.addEventListener('focusin',event => {
    const field = event.target;
    if (!event.isTrusted || !(field instanceof HTMLInputElement)) return;
    if (chooser && chooser.field !== field) closeChooser();
    if (!chooser && (field.type === 'password' || ['text','email','tel'].includes(field.type))) void offerChoices(field);
  },true);
  window.addEventListener('focusout',event => {
    if (chooser && event.target === chooser.field) setTimeout(() => { if (document.activeElement !== chooser?.field) closeChooser(); },150);
  },true);
  window.addEventListener('input',event => { if (event.isTrusted && chooser) closeChooser(); },true);
  window.addEventListener('keydown',event => { if (event.key === 'Escape' && chooser) closeChooser(); },true);
  window.addEventListener('scroll',() => closeChooser(),true);
  window.addEventListener('resize',() => closeChooser());

  const observe = () => {
    new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true,attributes:true,
      attributeFilter:['type','style','class','hidden']});
    schedule();
  };
  if (document.documentElement) observe();
  else document.addEventListener('DOMContentLoaded',observe,{once:true});
  window.addEventListener('load',schedule);
}
if (passwordSite) installPasswordFill();

function installYouTubeDownloadButton(onDownload,isVideoPage,onPlaying,onEnded) {
  const host = document.createElement('nour-player-download');
  const shadow = host.attachShadow({mode:'closed'});
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host{all:initial;position:absolute;right:16px;top:16px;z-index:1000}
    button{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:5px 12px 5px 6px;
      border:0;border-radius:999px;cursor:pointer;white-space:nowrap;
      background:rgba(42,42,42,.95);color:#fff;box-shadow:0 3px 20px rgba(0,0,0,.4);
      font:13px Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;transition:background .15s}
    button:hover{background:#474747}
    button:focus-visible{outline:2px solid #378ef0;outline-offset:3px}
    .mark{display:grid;place-items:center;width:27px;height:27px;border-radius:50%;
      background:#fff;color:#2a2a2a}
    .mark svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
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
  const arrow = document.createElementNS('http://www.w3.org/2000/svg','svg');
  arrow.setAttribute('viewBox','0 0 24 24');
  const line = document.createElementNS('http://www.w3.org/2000/svg','path');
  line.setAttribute('d','M12 3v12m-5-5 5 5 5-5M4 20h16');
  arrow.append(line);
  mark.append(arrow);
  button.append(mark,'Download video…');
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

window.addEventListener('click', event => {
  if (!event.isTrusted || event.button !== 0) return;
  const link = event.composedPath().find(node => node instanceof HTMLAnchorElement);
  if (link && /^magnet:\?/i.test(link.href)) {
    event.preventDefault();
    ipcRenderer.send('torrent:magnet-link',link.href);
  }
},true);
