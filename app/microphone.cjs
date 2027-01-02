// The microphone: a website gets it only after you choose Allow, and the choice is kept for
// that site. Everything else about "media" (the camera, a screen) stays refused.
const {ipcMain,WebContentsView} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const page = path.join(__dirname,'microphone.html');
const local = new Set(['localhost','127.0.0.1','[::1]']);

// the site's origin, or '' for anything that may not ask (http, file, sandboxed frames…)
function secureOrigin(address) {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' || (url.protocol === 'http:' && local.has(url.hostname)) ? url.origin : '';
  } catch {
    return '';
  }
}
// A frame from another site is a choice of its own: allowing it on one page doesn't allow it on others.
const siteKey = (top,asking) => top === asking ? asking : top + ' ' + asking;
const onlyMicrophone = types => Array.isArray(types) && types.length === 1 && types[0] === 'audio';

function choiceStore(folder) {
  const file = path.join(folder,'microphone.json');
  let choices = {};
  try {
    const saved = JSON.parse(fs.readFileSync(file,'utf8'));
    for (const [key,value] of Object.entries(saved)) if (value === 'allow' || value === 'block') choices[key] = value;
  } catch {
    // nothing saved yet, or a damaged file: every site is asked about again
  }
  return {
    get:key => Object.hasOwn(choices,key) ? choices[key] : undefined,
    set(key,value) {
      const next = {...choices};
      if (value) next[key] = value; else delete next[key];
      choices = next;
      fs.writeFileSync(file + '.new',JSON.stringify(next,null,1),{mode:0o600});
      fs.renameSync(file + '.new',file);
    }
  };
}

function installMicrophone({folder,owner,activeContents,preferences,cardOffset}) {
  const store = choiceStore(folder);
  let card;

  function place() {
    const window = owner();
    if (!card || !window || window.isDestroyed()) return;
    const {width} = window.getContentBounds();
    const offset = cardOffset?.(card.contents) || {x:12,y:92,maxWidth:width - 24};
    const cardWidth = Math.min(400,Math.max(240,offset.maxWidth));
    card.view.setBounds({x:offset.x,y:offset.y,width:cardWidth,height:220});
  }
  // Every way the card goes away ends here, so the page always gets its answer.
  function finish(choice) {
    const done = card;
    if (!done) return;
    card = undefined;
    clearTimeout(done.timer);
    done.contents.off('did-start-navigation',done.left);
    done.contents.off('destroyed',done.gone);
    const window = owner();
    if (window && !window.isDestroyed()) window.contentView.removeChildView(done.view);
    if (!done.view.webContents.isDestroyed()) done.view.webContents.close();
    if (choice) {
      try { store.set(done.key,choice); } catch (error) { console.error(error); }
    }
    for (const reply of done.replies) reply(choice === 'allow');
  }
  function ask(contents,top,asking,reply) {
    const key = siteKey(top,asking);
    if (card && card.contents === contents && card.key === key) return void card.replies.push(reply);
    // only a visible pane in front may ask, one question at a time
    const shown = activeContents();
    const inFront = Array.isArray(shown) ? shown.includes(contents) : contents === shown;
    if (card || !inFront) return reply(false);
    const view = new WebContentsView({webPreferences:{...preferences,preload:path.join(__dirname,'microphone-preload.cjs')}});
    view.setBackgroundColor('#00000000');
    view.webContents.on('will-navigate',event => event.preventDefault());
    view.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    const opened = {
      view,contents,key,top,asking,replies:[reply],
      left:(_event,_url,sameDocument,mainFrame) => { if (mainFrame && !sameDocument) finish(); },
      gone:() => finish()
    };
    card = opened;
    contents.on('did-start-navigation',opened.left);
    contents.once('destroyed',opened.gone);
    // left alone, it goes away after a minute and the site is refused this once
    opened.timer = setTimeout(() => { if (card === opened) finish(); },60_000);
    owner().contentView.addChildView(view);
    place();
    view.webContents.loadFile(page).catch(() => { if (card === opened) finish(); });
  }
  ipcMain.handle('microphone:card',(event,action) => {
    if (!card || event.sender !== card.view.webContents || event.senderFrame?.url !== pathToFileURL(page).href) return null;
    if (action === 'describe') {
      return {site:new URL(card.asking).host,inside:card.top === card.asking ? '' : new URL(card.top).host};
    }
    if (['allow','block','dismiss'].includes(action)) setImmediate(() => finish(action === 'dismiss' ? undefined : action));
    return null;
  });

  return {
    place,
    dismiss:() => finish(),
    asking:() => card,
    // the page wants to listen now
    request(contents,details,reply) {
      const asking = secureOrigin(details?.securityOrigin || details?.requestingUrl), top = secureOrigin(contents?.getURL());
      if (!asking || !top || !onlyMicrophone(details?.mediaTypes)) return reply(false);
      const choice = store.get(siteKey(top,asking));
      if (choice) return reply(choice === 'allow');
      ask(contents,top,asking,reply);
    },
    // Two questions arrive here. "May I ask?" comes with the page it is embedded in: a site not
    // chosen for yet must hear yes, or it never asks; listening still goes through request().
    // Listing the devices comes without it, and their names stay hidden until you allow the site.
    check(contents,origin,details) {
      if (details?.mediaType !== 'audio') return false;
      const asking = secureOrigin(details.securityOrigin || origin), top = secureOrigin(contents?.getURL());
      if (!asking || !top) return false;
      const choice = store.get(siteKey(top,asking));
      return choice ? choice === 'allow' : Boolean(details.embeddingOrigin) && !details.securityOrigin;
    },
    // right-click on the page: see or change this site's choice
    menu(contents) {
      const site = secureOrigin(contents.getURL());
      if (!site) return [];
      const now = store.get(site);
      const option = (label,value) => ({label,type:'radio',checked:now === value,click:() => {
        store.set(site,value);
        // a page that is listening stops at once when its permission is taken back
        if (now === 'allow' && value !== 'allow' && !contents.isDestroyed()) contents.reload();
      }});
      return [{id:'microphone',label:'Microphone for ' + new URL(site).host,submenu:[
        option('Ask',undefined),option('Allow','allow'),option('Block','block')
      ]}];
    }
  };
}
module.exports = {installMicrophone,choiceStore,secureOrigin,siteKey,onlyMicrophone};
