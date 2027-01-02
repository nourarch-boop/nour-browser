if (!window.profileCloud && window._androidCloud) {
  const pendingCloudCalls = new Map();
  let nextCloudCallId = 1;
  window.__androidCloudResolve = (id, json) => {
    const resolve = pendingCloudCalls.get(id);
    if (!resolve) return;
    pendingCloudCalls.delete(id);
    try { resolve(JSON.parse(json)); } catch { resolve({ok:false, message:'Invalid response from Android Google Drive bridge.'}); }
  };
  const invokeAndroidCloud = (action, payload) => new Promise(resolve => {
    const id = nextCloudCallId++;
    pendingCloudCalls.set(id, resolve);
    window._androidCloud.call(id, action, payload === undefined ? '' : JSON.stringify(payload));
  });
  window.profileCloud = {
    openPasswords: () => Promise.resolve({ok:false, message:'Saved passwords are available on desktop.'}),
    configStatus: () => invokeAndroidCloud('config-status'),
    selectConfig: () => invokeAndroidCloud('select-config'),
    connect: profile => invokeAndroidCloud('connect', profile),
    sync: snapshot => invokeAndroidCloud('sync', snapshot),
    backup: snapshot => invokeAndroidCloud('backup', snapshot),
    restore: profile => invokeAndroidCloud('restore', profile)
  };
}
// a Lucide line icon from the page's own set
function lineIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'n-ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
const search = document.querySelector('#search');
const query = document.querySelector('#query');
const add = document.querySelector('#add');
const form = document.querySelector('#favorite-form');
const title = document.querySelector('#title');
const address = document.querySelector('#address');
const status = document.querySelector('#status');
const folderForm = document.querySelector('#folder-form');
const folderName = document.querySelector('#folder-name');
const back = document.querySelector('#back');
const heading = document.querySelector('#favorites-title');
const items = document.querySelector('#items');
function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
// Saved lists are checked as they are read: a damaged value (half-written, edited by hand)
// keeps its good entries or falls back to the default, instead of leaving Home blank.
function readList(key, fallback, valid) {
  const value = read(key, fallback);
  return Array.isArray(value) ? value.filter(valid) : fallback;
}
// what drawing a favorite needs: a name and an address (folder and icon may be empty)
function validFavorite(item) {
  return Boolean(item) && typeof item === 'object' && typeof item.name === 'string' && typeof item.url === 'string';
}
const isText = value => typeof value === 'string';
let cloudConnected = false;
let cloudSyncTimer;
let suppressCloudSync = false;
let lastAutoSync = '';
function noteCloudSync() {
  lastAutoSync = new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
}
function buildCloudSnapshot(profile = activeProfile) {
  return {
    version:1,
    profile,
    favorites,
    folders,
    appearance,
    grid: read(profileKey('fieldnote-grid', profile), {cols:5, rows:3})
  };
}
function cloudSummary(list) {
  const icons = list.filter(item => isCustomIcon(item?.customIcon)).length;
  return list.length + ' favourite' + (list.length === 1 ? '' : 's')
    + ', ' + icons + ' custom logo' + (icons === 1 ? '' : 's');
}
function scheduleCloudSync() {
  if (!cloudConnected || suppressCloudSync || !activeProfile || !window.profileCloud?.sync) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    cloudSyncTimer = undefined;
    // pulls other PCs' changes first, so this upload doesn't overwrite them
    if (cloudConnected && activeProfile) void syncWithCloud();
  }, 1500);
}
function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (/(?:^|:)fieldnote-(?:favorites|folders|theme|grid)$/.test(key)) scheduleCloudSync();
    return true;
  } catch { return false; }
}
const profilesKey = 'nour-browser-profiles';
const activeProfileKey = 'nour-browser-active-profile';
let profiles = readList(profilesKey, [], name => isText(name) && name.trim() !== '');
let activeProfile = read(activeProfileKey, '');
if (!profiles.includes(activeProfile)) activeProfile = '';

function profileKey(key, profile = activeProfile) {
  return profile ? 'nour-browser-profile:' + encodeURIComponent(profile) + ':' + key : key;
}

const colorRoles = {
  ink:'Text', paper:'Page background', soft:'Buttons and surfaces',
  'control-text':'Control text', 'primary-bg':'Main button',
  'primary-text':'Main button text', line:'Borders', accent:'Folders',
  muted:'Quiet text'
};
const presets = {
  horizon:['Horizon','#16283d','#f5f8fc','#e5effa','#16283d','#1e92ff','#ffffff','#b8dcfe','#ef8a6c','#5c6d82'],
  sorbet:['Sorbet','#3a1c2e','#fdf6f8','#f6e6ee','#3a1c2e','#ea587f','#ffffff','#e6bfd0','#957ef3','#7c586b'],
  aurora:['Aurora','#22183d','#f6fbf9','#e8f5ef','#22183d','#8558d7','#ffffff','#c9bce8','#59d07f','#5b5275'],
  blossom:['Blossom','#3f2233','#fffaf6','#fdeee6','#3f2233','#d87398','#ffffff','#f2cfc5','#d898ca','#825e6d'],
  opal:['Opal','#252041','#f8f7fd','#eceaf9','#252041','#8c7ae6','#ffffff','#d3ccf2','#f6b26b','#656084'],
  synthwave:['Synthwave','#f6f2ff','#1a1430','#271f47','#f6f2ff','#ff3ea8','#1a1430','#5b468c','#df0fff','#b9a8e6'],
  afterglow:['Afterglow','#13294d','#f4f7fc','#e4ecf9','#13294d','#1653b8','#ffffff','#b5c6e8','#e26c29','#4f648a'],
  ember:['Ember','#2b1d3d','#fdf7f2','#f7e8dc','#2b1d3d','#d64406','#ffffff','#e7b99b','#34317b','#7a5850'],
  supernova:['Supernova','#f5f3ff','#000b21','#101d3b','#f5f3ff','#f90021','#ffffff','#2d3f6b','#8381ff','#b7b4d9'],
  riviera:['Riviera','#0c164f','#fffdf7','#eef5ff','#0c164f','#0008ed','#ffffff','#b8d4ff','#00b8c4','#4e5b8c'],
  pine:['Pine & Paper','#153a33','#f6f2e9','#e1e9da','#153a33','#153a33','#f6f2e9','#bac5b4','#427665','#596962'],
  blue:['Navy & Mist','#17355a','#f3f7fd','#e2ecfa','#17355a','#17355a','#f3f7fd','#b6c8df','#4877a6','#53657c'],
  latte:['Catppuccin Latte','#4c4f69','#eff1f5','#e6e9ef','#4c4f69','#4c4f69','#eff1f5','#bcc0cc','#1e66f5','#6c6f85'],
  mocha:['Catppuccin Mocha','#cdd6f4','#1e1e2e','#313244','#cdd6f4','#cba6f7','#1e1e2e','#585b70','#89b4fa','#a6adc8'],
  nord:['Nord','#eceff4','#2e3440','#3b4252','#eceff4','#88c0d0','#2e3440','#4c566a','#88c0d0','#d8dee9'],
  dawn:['Rosé Pine Dawn','#575279','#faf4ed','#fffaf3','#575279','#907aa9','#faf4ed','#dfdad9','#907aa9','#797593'],
  dracula:['Dracula','#f8f8f2','#282a36','#343746','#f8f8f2','#bd93f9','#282a36','#6272a4','#bd93f9','#bdc3db']
};
const presetHalos = {
  horizon:['#ef8a6c','#1e92ff','#b8dcfe','#d9d9d9','#163a6b'],
  sorbet:['#ea587f','#f6b86f','#957ef3','#cf7c95','#4b244a'],
  aurora:['#8558d7','#59d07f','#eb84f8','#a5fad6','#24194d'],
  blossom:['#ff9b9a','#fef597','#d898ca','#ffdecc','#6b3c58'],
  opal:['#b88deb','#f6c46b','#8cb2f8','#ff9b9a','#3a2e66'],
  synthwave:['#df0fff','#ff3ea8','#9a9aff','#ebf88c','#1a1430'],
  afterglow:['#e26c29','#1653b8','#7289c6','#4a70c1','#0e2759'],
  ember:['#d64406','#fd9950','#34317b','#e79a6b','#24184a'],
  supernova:['#f90021','#8381ff','#ffca7c','#000b21','#000b21'],
  riviera:['#0008ed','#3efff9','#fbff81','#fff2df','#001a8a']
};
const haloPalettes = Object.values(presetHalos);
let haloReady = false;
// The look: Nour's own (Auto is light or dark as Windows is set), or 'theme', a colour theme.
// It is kept on this PC, apart from the profile, so choosing one here never changes the
// colour theme that the profile carries to other PCs.
const lookKey = 'nour-browser-look';
const looks = {auto:'Nour · Auto', light:'Nour · Light', dark:'Nour · Dark'};
let look = read(lookKey, 'auto');
if (look !== 'theme' && !Object.hasOwn(looks, look)) look = 'auto';
const lookButtons = document.querySelectorAll('[data-look-to]');
// nour.css has its own --accent and --muted, so these two colours of a theme go by other names
const roleNames = {accent:'focus', muted:'hint'};
function schemeOf(colors) {
  const [red, green, blue] = [1, 3, 5].map(at => parseInt(colors.paper.slice(at, at + 2), 16));
  return red * .299 + green * .587 + blue * .114 < 128 ? 'dark' : 'light';
}
const folderStyles = {layered:'Layered paper', outline:'Fine outline', label:'Colour label', classic:'Classic folder'};
const fonts = {
  system:['Inter','"Inter","Segoe UI Variable Text","Segoe UI","Noto Sans Arabic",system-ui,sans-serif'],
  notoSans:['Noto Sans','"Noto Sans","Noto Sans Arabic",system-ui,sans-serif'],
  notoSerif:['Noto Serif','"Noto Serif","Noto Naskh Arabic",Georgia,serif'],
  adwaitaSans:['Adwaita Sans','"Adwaita Sans","Inter",system-ui,sans-serif'],
  cantarell:['Cantarell','Cantarell,"Segoe UI",system-ui,sans-serif'],
  segoe:['Segoe UI','"Segoe UI","Noto Sans",system-ui,sans-serif'],
  arial:['Arial','Arial,sans-serif'],
  verdana:['Verdana','Verdana,sans-serif'],
  trebuchet:['Trebuchet MS','"Trebuchet MS","Noto Sans",sans-serif'],
  dejavuSans:['DejaVu Sans','"DejaVu Sans",sans-serif'],
  liberationSans:['Liberation Sans','"Liberation Sans",Arial,sans-serif'],
  georgia:['Georgia','Georgia,serif'],
  palatino:['Palatino','"Palatino Linotype","Book Antiqua",Palatino,"Noto Serif",serif'],
  dejavuSerif:['DejaVu Serif','"DejaVu Serif",Georgia,serif'],
  liberationSerif:['Liberation Serif','"Liberation Serif","Times New Roman",serif'],
  times:['Times New Roman','"Times New Roman",serif'],
  mono:['Monospace','ui-monospace,monospace'],
  hack:['Hack Mono','Hack,"Adwaita Mono","DejaVu Sans Mono",ui-monospace,monospace'],
  notoArabic:['Noto Sans Arabic · العربية','"Noto Sans Arabic","Noto Sans Arabic UI","Segoe UI",Tahoma,sans-serif'],
  notoNaskh:['Noto Naskh Arabic · نسخ','"Noto Naskh Arabic","Noto Naskh Arabic UI","Traditional Arabic","Amiri",serif'],
  notoKufi:['Noto Kufi Arabic · كوفي','"Noto Kufi Arabic","Cairo","Segoe UI",sans-serif'],
  notoNastaliq:['Noto Nastaliq · نستعليق','"Noto Nastaliq Urdu","Noto Naskh Arabic",serif'],
  cairo:['Cairo · كايرو','"Cairo","Noto Kufi Arabic","Noto Sans Arabic",sans-serif'],
  amiri:['Amiri · أميري','"Amiri","Noto Naskh Arabic",Georgia,serif'],
  tajawal:['Tajawal · تجوال','"Tajawal","Noto Sans Arabic","Segoe UI",sans-serif'],
  tahoma:['Tahoma · Arabic & Latin','Tahoma,"Noto Sans Arabic",sans-serif']
};
const groupFonts = {
  outfit:['Outfit · Rounded sans','Outfit,system-ui,sans-serif','400','.025em'],
  caprasimo:['Caprasimo · Soft retro serif','Caprasimo,Georgia,serif','400','0'],
  interface:['Same as interface','var(--type-body)','400','normal']
};
const websiteBodyFonts = {
  ...fonts,
  system:['System Sans','system-ui,sans-serif'],
  outfit:groupFonts.outfit.slice(0,2),
  caprasimo:groupFonts.caprasimo.slice(0,2)
};
const websiteWeights = {default:'Website default','400':'Regular','600':'Semibold','700':'Bold'};
function presetAppearance(id) {
  const palette = Object.hasOwn(presets, id) ? id : 'pine';
  const colors = Object.fromEntries(Object.keys(colorRoles).map((role, i) => [role, presets[palette][i + 1]]));
  return {palette, colors, font:'system', heading:'georgia', size:16, folderStyle:'layered'};
}
function readAppearance() {
  const saved = read(profileKey('fieldnote-theme'), 'pine');
  if (typeof saved === 'string') return presetAppearance(saved);
  // a damaged theme is mended field by field (what's still good is kept), not thrown away
  if (!saved || typeof saved !== 'object') return presetAppearance('pine');
  const base = presetAppearance(saved.palette);
  const colors = {...base.colors};
  for (const role of Object.keys(colorRoles)) {
    if (/^#[0-9a-f]{6}$/i.test(saved.colors?.[role])) colors[role] = saved.colors[role];
  }
  return {...saved, colors,
    palette:[...Object.keys(presets), 'custom'].includes(saved.palette) ? saved.palette : base.palette,
    font:Object.hasOwn(fonts, saved.font) ? saved.font : base.font,
    heading:Object.hasOwn(fonts, saved.heading) ? saved.heading : base.heading,
    size:Number.isFinite(saved.size) ? Math.min(24, Math.max(12, Math.round(saved.size))) : base.size};
}
function paintAppearance(element, settings, look) {
  const themed = look === 'theme';
  element.dataset.folderStyle = themed ? settings.folderStyle || 'layered' : 'line';
  element.style.colorScheme = themed ? schemeOf(settings.colors) : look === 'auto' ? 'light dark' : look;
  for (const role of Object.keys(colorRoles)) {
    const name = '--' + (roleNames[role] || role);
    if (themed) element.style.setProperty(name, settings.colors[role]);
    else element.style.removeProperty(name);
  }
  element.style.setProperty('--type-body', fonts[settings.font][1]);
  element.style.setProperty('--type-heading', fonts[settings.heading][1]);
  // Nour's own text is 13 px; 16 stays the normal value in the settings, as saved until now
  element.style.setProperty('--type-size', Math.round(settings.size * 13 / 16) + 'px');
  const [,groupFont,groupWeight,groupTracking] = groupFonts[settings.groupFont] || groupFonts.interface;
  element.style.setProperty('--group-font',groupFont);
  element.style.setProperty('--group-weight',groupWeight);
  element.style.setProperty('--group-tracking',groupTracking);
  element.style.setProperty('--website-font', websiteBodyFonts[settings.websiteFont]?.[1] || 'system-ui,sans-serif');
  element.style.setProperty('--website-weight', settings.websiteWeight === 'default' ? '400' : (settings.websiteWeight || '400'));
}
function addOption(select, value, label) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  select.append(option);
}
function applyAppearance(settings) {
  appearance = settings;
  paintAppearance(document.documentElement, settings, look);
  document.documentElement.dataset.look = look;
  for (const button of lookButtons) button.setAttribute('aria-pressed', String(button.dataset.lookTo === look));
  window.webTypography?.set(settings.websiteFont || 'default',settings.websiteWeight || 'default',
    Object.fromEntries(Object.keys(colorRoles).map(role => [roleNames[role] || role, settings.colors[role]])),
    look === 'theme' ? 'theme-' + schemeOf(settings.colors) : look);
  if (haloReady) syncHaloToPreset();
}
// Saves a look, with the colour theme and fonts when they change too.
function saveLook(next, settings = appearance) {
  const previous = look;
  look = next;
  if (write(lookKey, next) && (settings === appearance || write(profileKey('fieldnote-theme'), settings))) {
    applyAppearance(settings);
    return true;
  }
  look = previous;
  write(lookKey, previous);
  return false;
}
let appearance = readAppearance();
applyAppearance(appearance);
for (const button of lookButtons) {
  button.addEventListener('click', () => {
    if (!saveLook(button.dataset.lookTo)) status.textContent = 'This browser could not remember your look.';
  });
}

function website(value) {
  const raw = value.trim();
  if (!raw || /\s/.test(raw) || (!raw.includes('.') && !/^https?:\/\//i.test(raw))) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url;
  } catch { return null; }
}
search.addEventListener('submit', event => {
  const value = query.value.trim();
  if (!value) { event.preventDefault(); return; }
  const direct = website(value);
  if (direct) {
    recordHistory(direct.hostname, direct.href);
    event.preventDefault();
    window.open(direct.href, '_blank', 'noopener,noreferrer');
  } else {
    const results = new URL(search.action);
    results.searchParams.set('q', value);
    recordHistory(value, results.href);
  }
});
document.querySelector('#image-search').addEventListener('click', () => {
  const value = query.value.trim();
  const target = value
    ? new URL('https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(value))
    : new URL('https://images.google.com/');
  recordHistory(value ? value + ' (Images)' : 'Google Images', target.href);
  window.open(target.href, '_blank', 'noopener,noreferrer');
});
const starterFavorites = [
  {name:'Are.na', url:'https://www.are.na/'},
  {name:'Project Gutenberg', url:'https://www.gutenberg.org/'},
  {name:'OpenStreetMap', url:'https://www.openstreetmap.org/'}
];
let favorites = readList(profileKey('fieldnote-favorites'), [...starterFavorites], validFavorite);
function isCustomIcon(value) {
  return typeof value === 'string' && value.length <= 150_000
    && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
function favoriteIcon(url, name, customIcon) {
  const icon = document.createElement('span');
  icon.className = 'favorite-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = Array.from(name.trim())[0]?.toUpperCase() || '★';
  const image = document.createElement('img');
  image.alt = '';
  image.draggable = false;
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('load', () => icon.append(image), {once: true});
  if (isCustomIcon(customIcon)) {
    image.src = customIcon;
    return icon;
  }
  const isGoogle = /^(www[.])?google[.]com$/.test(url.hostname);
  image.src = isGoogle ? 'data:image/x-icon;base64,AAABAAIAEBAAAAEAIABoBAAAJgAAACAgAAABACAAqBAAAI4EAAAoAAAAEAAAACAAAAABACAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///zD9/f2W/f392P39/fn9/f35/f391/39/ZT+/v4uAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/v7+Cf39/Zn///////////////////////////////////////////39/ZX///8IAAAAAAAAAAAAAAAA/v7+Cf39/cH/////+v35/7TZp/92ul3/WKs6/1iqOv9yuFn/rNWd//j79v///////f39v////wgAAAAAAAAAAP39/Zn/////7PXp/3G3WP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP+Or1j//vDo///////9/f2VAAAAAP///zD/////+vz5/3G3V/9TqDT/WKo6/6LQkf/U6cz/1urO/6rUm/+Zo0r/8IZB//adZ////v7///////7+/i79/f2Y/////4nWzf9Lqkj/Vqo4/9Xqzv///////////////////////ebY//SHRv/0hUL//NjD///////9/f2U/f392v////8sxPH/Ebzt/43RsP/////////////////////////////////4roL/9IVC//i1jf///////f391/39/fr/////Cr37/wW8+/+16/7/////////////////9IVC//SFQv/0hUL/9IVC//SFQv/3pnX///////39/fn9/f36/////wu++/8FvPv/tuz+//////////////////SFQv/0hUL/9IVC//SFQv/0hUL/96p7///////9/f35/f392/////81yfz/CrL5/2uk9v///////////////////////////////////////////////////////f392P39/Zn/////ks/7/zdS7P84Rur/0NT6///////////////////////9/f////////////////////////39/Zb+/v4y//////n5/v9WYu3/NUPq/ztJ6/+VnPT/z9L6/9HU+v+WnfT/Ul7t/+Hj/P////////////////////8wAAAAAP39/Z3/////6Or9/1hj7v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v9sdvD////////////9/f2YAAAAAAAAAAD///8K/f39w//////5+f7/paz2/11p7v88Suv/Okfq/1pm7v+iqfX/+fn+///////9/f3B/v7+CQAAAAAAAAAAAAAAAP///wr9/f2d///////////////////////////////////////////9/f2Z/v7+CQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/jL9/f2Z/f392/39/fr9/f36/f392v39/Zj///8wAAAAAAAAAAAAAAAAAAAAAPAPAADAAwAAgAEAAIABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIABAACAAQAAwAMAAPAPAAAoAAAAIAAAAEAAAAABACAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/g3+/v5X/f39mf39/cj9/f3q/f39+f39/fn9/f3q/f39yP39/Zn+/v5W////DAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/iT9/f2c/f399f/////////////////////////////////////////////////////9/f31/f39mv7+/iMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/gn9/f2K/f39+////////////////////////////////////////////////////////////////////////////f39+v39/Yf///8IAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD+/v4k/f390v////////////////////////////////////////////////////////////////////////////////////////////////39/dD///8iAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////MP39/er//////////////////////////+r05v+v16H/gsBs/2WxSf9Wqjj/Vqk3/2OwRv99vWX/pdKV/97u2P////////////////////////////39/ej+/v4vAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/iT9/f3q/////////////////////+v15/+Pxnv/VKk2/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/36+Z//d7tf///////////////////////39/ej///8iAAAAAAAAAAAAAAAAAAAAAAAAAAD///8K/f390//////////////////////E4bn/XKw+/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1apN/+x0pv///////////////////////39/dD///8IAAAAAAAAAAAAAAAAAAAAAP39/Yv/////////////////////sdij/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9TqDT/YKU1/8qOPv/5wZ////////////////////////39/YcAAAAAAAAAAAAAAAD+/v4l/f39+////////////////8Lgt/9TqDT/U6g0/1OoNP9TqDT/U6g0/1OoNP9utlT/n86N/7faqv+426v/pdKV/3u8ZP9UqDX/U6g0/3egN//jiUH/9IVC//SFQv/82MP//////////////////f39+v7+/iMAAAAAAAAAAP39/Z3////////////////q9Ob/W6w+/1OoNP9TqDT/U6g0/1OoNP9nskz/zOXC/////////////////////////////////+Dv2v+osWP/8YVC//SFQv/0hUL/9IVC//WQVP/++fb//////////////////f39mgAAAAD+/v4O/f399v///////////////4LHj/9TqDT/U6g0/1OoNP9TqDT/dblc//L58P/////////////////////////////////////////////8+v/3p3f/9IVC//SFQv/0hUL/9IVC//rIqf/////////////////9/f31////DP7+/ln////////////////f9v7/Cbz2/zOwhv9TqDT/U6g0/2KwRv/v9+z///////////////////////////////////////////////////////738//1kFT/9IVC//SFQv/0hUL/9plg///////////////////////+/v5W/f39nP///////////////4jf/f8FvPv/Bbz7/yG1s/9QqDz/vN2w//////////////////////////////////////////////////////////////////rHqP/0hUL/9IVC//SFQv/0hUL//vDn//////////////////39/Zn9/f3L////////////////R878/wW8+/8FvPv/Bbz7/y7C5P/7/fr//////////////////////////////////////////////////////////////////ere//SFQv/0hUL/9IVC//SFQv/718H//////////////////f39yP39/ez///////////////8cwvv/Bbz7/wW8+/8FvPv/WNL8///////////////////////////////////////0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//rIqv/////////////////9/f3q/f39+v///////////////we9+/8FvPv/Bbz7/wW8+/993P3///////////////////////////////////////SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/+cGf//////////////////39/fn9/f36////////////////B737/wW8+/8FvPv/Bbz7/33c/f//////////////////////////////////////9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/6xaX//////////////////f39+f39/e3///////////////8cwvv/Bbz7/wW8+/8FvPv/WdP8///////////////////////////////////////0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//SFQv/0hUL/9IVC//vVv//////////////////9/f3q/f39y////////////////0bN/P8FvPv/Bbz7/wW8+/8hrvn/+/v///////////////////////////////////////////////////////////////////////////////////////////////////////////////////39/cj9/f2c////////////////ht/9/wW8+/8FvPv/FZP1/zRJ6/+zuPf//////////////////////////////////////////////////////////////////////////////////////////////////////////////////f39mf7+/lr////////////////d9v7/B7n7/yB38f81Q+r/NUPq/0hV7P/u8P3////////////////////////////////////////////////////////////////////////////////////////////////////////////+/v5X////D/39/ff///////////////9tkPT/NUPq/zVD6v81Q+r/NUPq/2Fs7//y8v7////////////////////////////////////////////09f7//////////////////////////////////////////////////f399f7+/g0AAAAA/f39n////////////////+Tm/P89Suv/NUPq/zVD6v81Q+r/NUPq/1Bc7f/IzPn/////////////////////////////////x8v5/0xY7P+MlPP////////////////////////////////////////////9/f2cAAAAAAAAAAD+/v4n/f39/P///////////////7W69/81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v9ZZe7/k5v0/6609/+vtff/lJv0/1pm7v81Q+r/NUPq/zVD6v+GjvL//v7//////////////////////////////f39+/7+/iQAAAAAAAAAAAAAAAD9/f2N/////////////////////6Cn9f81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v+BivL////////////////////////////9/f2KAAAAAAAAAAAAAAAAAAAAAP7+/gv9/f3V/////////////////////7W69/8+S+v/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/P0zr/7q/+P///////////////////////f390v7+/gkAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/ib9/f3r/////////////////////+Xn/P94gfH/NkTq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NUPq/zVD6v81Q+r/NkTq/3Z/8f/l5/z///////////////////////39/er+/v4kAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/jL9/f3r///////////////////////////k5vz/nqX1/2p08P9IVez/OEbq/zdF6v9GU+z/aHLv/5qh9f/i5Pz////////////////////////////9/f3q////MAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7+/ib9/f3V/////////////////////////////////////////////////////////////////////////////////////////////////f390v7+/iQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP///wr9/f2N/f39/P///////////////////////////////////////////////////////////////////////////f39+/39/Yv+/v4JAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD+/v4n/f39n/39/ff//////////////////////////////////////////////////////f399v39/Z3+/v4lAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/v7+Dv7+/lr9/f2c/f39y/39/e39/f36/f39+v39/ez9/f3L/f39nP7+/ln+/v4OAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/AA///AAD//AAAP/gAAB/wAAAP4AAAB8AAAAPAAAADgAAAAYAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAABgAAAAcAAAAPAAAAD4AAAB/AAAA/4AAAf/AAAP/8AAP//wAP/'
    : new URL('/favicon.ico', url.origin).href;
  return icon;
}
let folders = readList(profileKey('fieldnote-folders'), [], isText);
let activeFolder = '';
function showFavoriteForm(show) {
  form.hidden = !show;
  add.setAttribute('aria-expanded', String(show));
  if (show) {
    folderForm.hidden = true;
    address.focus();
  }
}
function openFolder(name) {
  activeFolder = name;
  showFavoriteForm(false);
  folderForm.hidden = true;
  status.textContent = '';
  render();
  (name ? back : add).focus();
}
function tile(label, symbol, action, shortcut = false) {
  const row = document.createElement('li');
  if (shortcut) row.className = 'action-tile';
  const button = document.createElement('button');
  button.className = 'tile-button';
  const art = document.createElement('span');
  art.className = 'tile-art';
  art.setAttribute('aria-hidden', 'true');
  art.append(lineIcon(symbol));
  const name = document.createElement('span');
  name.textContent = label;
  if (symbol === 'folder') {
    row.classList.add('folder-tile');
    name.className = 'group-name';
    const folder = document.createElement('span');
    folder.className = 'folder-art';
    const mark = document.createElement('span');
    mark.className = 'folder-mark';
    folder.append(mark);
    art.append(folder);
  }
  button.append(art,name);
  button.addEventListener('click', action);
  row.append(button);
  items.append(row);
}
let suppressFavoriteClickUntil = 0;
function enableFavoriteDrag(row, favorite) {
  row.classList.add('favorite-card');
  row._favorite = favorite;
  row.addEventListener('dragstart', event => event.preventDefault());
  row.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    if (event.pointerType === 'touch' && !event.target.closest('.favorite-drag-handle')) return;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    let ghost;
    let offsetX = 0;
    let offsetY = 0;

    function onMove(moveEvent) {
      if (moveEvent.pointerId !== pointerId) return;
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) return;
        active = true;
        const rect = row.getBoundingClientRect();
        offsetX = startX - rect.left;
        offsetY = startY - rect.top;
        ghost = row.cloneNode(true);
        ghost.classList.add('drag-ghost');
        ghost.style.width = rect.width + 'px';
        ghost.style.height = rect.height + 'px';
        ghost.style.left = rect.left + 'px';
        ghost.style.top = rect.top + 'px';
        document.body.append(ghost);
        row.classList.add('dragging');
        document.body.classList.add('reordering');
      }
      ghost.style.left = (moveEvent.clientX - offsetX) + 'px';
      ghost.style.top = (moveEvent.clientY - offsetY) + 'px';
      const target = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest('.favorite-card');
      if (!target || target === row || target.parentElement !== items) return;
      const cards = [...items.querySelectorAll('.favorite-card')];
      const fromIndex = cards.indexOf(row);
      const toIndex = cards.indexOf(target);
      if (fromIndex < toIndex) target.after(row);
      else target.before(row);
    }

    function onEnd(endEvent) {
      if (endEvent.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (!active) return;
      suppressFavoriteClickUntil = Date.now() + 250;
      ghost?.remove();
      row.classList.remove('dragging');
      document.body.classList.remove('reordering');
      const orderedVisible = [...items.querySelectorAll('.favorite-card')].map(el => el._favorite);
      let cursor = 0;
      // only the favorites that were drawn take new places (one with a broken address isn't
      // drawn, and must not turn into an empty slot that breaks Home on the next start)
      const next = favorites.map(item => (item.folder || '') === activeFolder && website(item.url)
        ? orderedVisible[cursor++] ?? item : item);
      if (next.some((item, index) => item !== favorites[index])) {
        favorites = next;
        const saved = write(profileKey('fieldnote-favorites'), favorites);
        status.textContent = saved ? 'Favourites reordered.' : 'Order changed for this session.';
      }
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  });
}

function render() {
  items.replaceChildren();
  heading.textContent = activeFolder || 'Favourites';
  heading.classList.toggle('group-name',Boolean(activeFolder));
  back.hidden = !activeFolder;
  for (const favorite of favorites) {
    if ((favorite.folder || '') !== activeFolder) continue;
    const {name, url} = favorite;
    const parsed = website(url);
    if (!parsed) continue;
    const row = document.createElement('li');
    enableFavoriteDrag(row, favorite);
    const link = document.createElement('a');
    link.draggable = false;
    link.href = parsed.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.addEventListener('click', event => {
      if (Date.now() < suppressFavoriteClickUntil) {
        event.preventDefault();
        return;
      }
      recordHistory(name, parsed.href);
    });
    link.className = 'favorite-link';
    const details = document.createElement('span');
    details.textContent = name;
    link.append(favoriteIcon(parsed, name, favorite.customIcon), details);
    const editIcon = document.createElement('button');
    editIcon.className = 'edit-favorite-icon n-round';
    editIcon.append(lineIcon('pencil'));
    editIcon.title = 'Edit favourite…';
    editIcon.setAttribute('aria-label', 'Edit ' + name);
    editIcon.addEventListener('click', () => openIconEditor(favorite, parsed));
    const remove = document.createElement('button');
    remove.className = 'remove-favorite n-round';
    remove.append(lineIcon('x'));
    remove.title = 'Remove favourite';
    remove.setAttribute('aria-label', 'Remove ' + name);
    remove.addEventListener('click', () => {
      favorites = favorites.filter(item => item !== favorite);
      const saved = write(profileKey('fieldnote-favorites'), favorites);
      render();
      add.focus();
      status.textContent = saved ? 'Removed ' + name + '.' : 'Removed for this session.';
    });
    const dragHandle = document.createElement('span');
    dragHandle.className = 'favorite-drag-handle';
    dragHandle.textContent = '⠿';
    dragHandle.title = 'Drag to reorder ' + name;
    row.append(link, editIcon, remove, dragHandle);
    items.append(row);
  }
  if (!activeFolder) {
    for (const name of folders) tile(name, 'folder', () => openFolder(name));
  }
  const shortcuts = activeFolder ? 1 : 3;
  for (let index = 0; index < shortcuts; index++) {
    tile('Add', 'plus', () => showFavoriteForm(true), true);
  }
  if (!activeFolder) tile('New folder', 'new-folder', () => {
    showFavoriteForm(false);
    folderForm.hidden = false;
    folderName.focus();
  }, true);
}
add.addEventListener('click', () => showFavoriteForm(form.hidden));
back.addEventListener('click', () => openFolder(''));
document.querySelector('#cancel-folder').addEventListener('click', () => {
  folderForm.hidden = true;
  items.lastElementChild.querySelector('button').focus();
});
folderForm.addEventListener('submit', event => {
  event.preventDefault();
  const name = folderName.value.trim();
  if (!name || folders.some(folder => folder.toLowerCase() === name.toLowerCase())) {
    status.textContent = 'Enter a unique folder name.';
    folderName.focus();
    return;
  }
  folders.push(name);
  const saved = write(profileKey('fieldnote-folders'), folders);
  folderForm.reset();
  openFolder(name);
  showFavoriteForm(true);
  status.textContent = saved ? 'Folder created. Add your first favourite.' : 'Folder created for this session.';
});
form.addEventListener('submit', event => {
  event.preventDefault();
  const url = website(address.value);
  if (!url) { status.textContent = 'Enter a website such as example.com.'; address.focus(); return; }
  if (favorites.some(favorite => favorite.url === url.href && (favorite.folder || '') === activeFolder)) {
    status.textContent = 'This website is already saved here.';
    return;
  }
  const name = title.value.trim() || url.hostname;
  favorites.push({name, url:url.href, folder:activeFolder});
  const saved = write(profileKey('fieldnote-favorites'), favorites);
  render();
  form.reset();
  showFavoriteForm(false);
  add.focus();
  status.textContent = saved ? 'Saved ' + name + ' to ' + (activeFolder || 'Favourites') + '.' : 'Saved for this session.';
});
const historyKey = 'nour-browser-history';
const week = 7 * 24 * 60 * 60 * 1000;
const historyPanel = document.querySelector('#history');
const historyList = document.querySelector('#history-list');
const historyStatus = document.querySelector('#history-status');

const accountDialog = document.querySelector('#account-dialog');
const profileSelect = document.querySelector('#profile-select');
const profileForm = document.querySelector('#profile-form');
const profileName = document.querySelector('#profile-name');
const accountStatus = document.querySelector('#account-status');

function showProfiles() {
  profileSelect.replaceChildren();
  for (const name of ['', ...profiles]) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name || 'Guest';
    profileSelect.append(option);
  }
  profileSelect.value = activeProfile;
}

function activateProfile(name) {
  if (!write(activeProfileKey, name)) {
    accountStatus.textContent = 'This browser could not save your profile selection.';
    showProfiles();
    return false;
  }
  activeProfile = name;
  favorites = readList(profileKey('fieldnote-favorites'), [...starterFavorites], validFavorite);
  folders = readList(profileKey('fieldnote-folders'), [], isText);
  applyAppearance(readAppearance());
  loadGridLayout();
  activeFolder = '';
  showFavoriteForm(false);
  folderForm.hidden = true;
  status.textContent = '';
  render();
  showProfiles();
  return true;
}

document.querySelector('#open-account').addEventListener('click', () => {
  accountStatus.textContent = '';
  showProfiles();
  accountDialog.showModal();
});
document.querySelector('#close-account').addEventListener('click', () => accountDialog.close());
accountDialog.addEventListener('close', () => document.querySelector('#open-account').focus());
profileSelect.addEventListener('change', () => {
  if (activateProfile(profileSelect.value)) {
    accountStatus.textContent = 'Switched to ' + (activeProfile || 'Guest') + '.';
  }
});
profileForm.addEventListener('submit', event => {
  event.preventDefault();
  const name = profileName.value.trim();
  if (!name || ['guest', ...profiles.map(profile => profile.toLowerCase())].includes(name.toLowerCase())) {
    accountStatus.textContent = 'Enter a unique profile name.';
    profileName.focus();
    return;
  }
  const first = profiles.length === 0;
  const saved = write(profileKey('fieldnote-favorites', name), first ? favorites : [])
    && write(profileKey('fieldnote-folders', name), first ? folders : [])
    && write(profileKey('fieldnote-theme', name), appearance)
    && write(profilesKey, [...profiles, name]);
  if (!saved) {
    accountStatus.textContent = 'This browser could not save the new profile.';
    return;
  }
  profiles = [...profiles, name];
  showProfiles();
  profileForm.reset();
  if (activateProfile(name)) {
    accountStatus.textContent = first
      ? 'Profile created with your existing favourites, folders and theme.'
      : 'Profile created.';
  }
});

if (window.profileCloud) {
  const cloudAccount = document.querySelector('#cloud-account');
  const cloudStatus = document.querySelector('#cloud-status');
  const selectDriveConfig = document.querySelector('#select-drive-config');
  cloudAccount.hidden = false;
  async function refreshDriveConfigStatus(showHint = false) {
    try {
      const result = await window.profileCloud.configStatus();
      if (result?.ok) {
        selectDriveConfig.textContent = result.configured ? 'Change OAuth JSON…' : 'Choose OAuth JSON…';
        cloudConnected = Boolean(result.connected);
        if (showHint && cloudConnected && !cloudStatus.textContent) {
          cloudStatus.textContent = 'Auto-backup is active (every minute).' + (lastAutoSync ? ' Last synced ' + lastAutoSync + '.' : '');
        }
      }
    } catch {}
  }
  // Every minute, and once shortly after start: other PCs' changes to favorites, groups,
  // theme and passwords come down, and this PC's go up.
  const runPeriodicBackup = () => { void syncWithCloud(); };
  setInterval(runPeriodicBackup, 60 * 1000);
  setTimeout(runPeriodicBackup, 5000);
  document.querySelector('#open-account').addEventListener('click', () => {
    cloudStatus.textContent = '';
    refreshDriveConfigStatus(true);
  });
  refreshDriveConfigStatus(false);
  document.querySelector('#open-password-vault').addEventListener('click', async () => {
    const result = await window.profileCloud.openPasswords();
    if (!result.ok) cloudStatus.textContent = result.message;
  });
  selectDriveConfig.addEventListener('click', async () => {
    cloudAccount.disabled = true;
    profileSelect.disabled = true;
    profileName.disabled = true;
    profileForm.querySelector('button').disabled = true;
    try {
      const result = await window.profileCloud.selectConfig();
      if (!result.ok) throw new Error(result.message);
      if (!result.canceled) {
        selectDriveConfig.textContent = 'Change OAuth JSON…';
        cloudStatus.textContent = 'Google Drive OAuth JSON saved. Click Connect Google Drive to sign in and download your favourites.';
      }
    } catch (error) {
      cloudStatus.textContent = error.message;
    } finally {
      cloudAccount.disabled = false;
      profileSelect.disabled = false;
      profileName.disabled = false;
      profileForm.querySelector('button').disabled = false;
    }
  });
  function ensureProfile(name) {
    if (!name) return false;
    const creating = !profiles.includes(name);
    if (creating) {
      const carryFavorites = [...favorites];
      const carryFolders = [...folders];
      const carryAppearance = appearance;
      suppressCloudSync = true;
      const saved = write(profileKey('fieldnote-favorites', name), carryFavorites)
        && write(profileKey('fieldnote-folders', name), carryFolders)
        && write(profileKey('fieldnote-theme', name), carryAppearance)
        && write(profilesKey, [...profiles, name]);
      suppressCloudSync = false;
      if (!saved) return false;
      profiles = [...profiles, name];
    }
    return activeProfile === name ? true : activateProfile(name);
  }
  // saved passwords travel with the profile's Drive backup
  function passwordNote(count) {
    if (!Number.isInteger(count) || count < 1) return '';
    return ' ' + (count === 1 ? '1 saved password' : count + ' saved passwords') + ' included.';
  }
  async function cloudAction(action) {
    if (action !== 'connect' && !activeProfile) {
      cloudStatus.textContent = 'Create or select a named profile first.';
      return;
    }
    const profile = activeProfile;
    cloudAccount.disabled = true;
    profileSelect.disabled = true;
    profileName.disabled = true;
    profileForm.querySelector('button').disabled = true;
    cloudStatus.textContent = 'Working with Google Drive…';
    try {
      let snapshot;
      if (action === 'backup') {
        // other PCs' changes come in first, so backing up doesn't overwrite them
        const pulled = window.profileCloud.pull ? await window.profileCloud.pull(profile).catch(() => null) : null;
        if (pulled?.ok && pulled.snapshot) mergeFromCloud(pulled.snapshot, profile);
        snapshot = buildCloudSnapshot(profile);
      }
      const result = await window.profileCloud[action](action === 'backup' ? snapshot : profile);
      if (!result.ok) throw new Error(result.message);
      cloudConnected = true;
      if (action === 'restore' || action === 'connect') {
        const targetProfile = result.profile || profile;
        let merged = false;
        if (targetProfile) {
          if (action === 'connect' && !ensureProfile(targetProfile)) {
            throw new Error('Connected to Google Drive, but this browser could not save the profile.');
          }
          if (result.snapshot) {
            mergeCloudProfile(result.snapshot, targetProfile);
            merged = true;
          }
          const syncedSnapshot = buildCloudSnapshot(targetProfile);
          const synced = await window.profileCloud.sync(syncedSnapshot);
          if (!synced.ok && !synced.skipped) throw new Error('Merged locally, but could not sync back to Google Drive: ' + synced.message);
          // from here on, the every-minute sync compares both sides with this agreed state
          if (!synced.skipped) write(cloudBaseKey(targetProfile), cloudBaseOf(syncedSnapshot));
          noteCloudSync();
          const summary = ' (' + cloudSummary(favorites) + ').' + passwordNote(result.passwords);
          if (action === 'connect') {
            cloudStatus.textContent = merged
              ? 'Connected and synced ' + targetProfile + summary
              : 'Connected and backed up ' + targetProfile + summary;
          } else {
            cloudStatus.textContent = merged
              ? 'Merged cloud data with ' + targetProfile + ' and synced' + summary
              : 'Synced ' + targetProfile + summary;
          }
        } else {
          cloudStatus.textContent = 'Connected to Google Drive. Create a profile to sync your favourites.';
        }
      } else {
        noteCloudSync();
        write(cloudBaseKey(profile), cloudBaseOf(snapshot));
        cloudStatus.textContent = 'Backed up ' + profile + ' to Google Drive (' + cloudSummary(favorites) + ').'
          + passwordNote(result.passwords);
      }
    } catch (error) {
      cloudStatus.textContent = error.message;
    } finally {
      cloudAccount.disabled = false;
      profileSelect.disabled = false;
      profileName.disabled = false;
      profileForm.querySelector('button').disabled = false;
    }
  }
  for (const [id, action] of [['connect-drive','connect'],['backup-drive','backup'],['restore-drive','restore']]) {
    document.querySelector('#' + id).addEventListener('click', () => cloudAction(action));
  }
}

// Checks a profile backup from Google Drive. Returns its theme and grid when this version
// can use them (null otherwise); throws when the backup itself can't be used.
function checkCloudSnapshot(snapshot, profile) {
  // never another profile's backup: its favorites would be mixed into this one
  if (snapshot?.profile !== profile) throw new Error('This Google Drive backup belongs to another profile.');
  const settings = snapshot?.appearance;
  // The backed-up theme comes back too. One this version can't show (a newer font, say)
  // is skipped instead of refusing the whole backup.
  const cloudAppearance = settings && typeof settings === 'object'
      && Object.hasOwn(fonts, settings.font) && Object.hasOwn(fonts, settings.heading)
      && [...Object.keys(presets), 'custom'].includes(settings.palette)
      && (settings.groupFont === undefined || Object.hasOwn(groupFonts,settings.groupFont))
      && (settings.websiteFont === undefined || settings.websiteFont === 'default' || Object.hasOwn(websiteBodyFonts, settings.websiteFont))
      && (settings.websiteWeight === undefined || Object.hasOwn(websiteWeights, settings.websiteWeight))
      && Number.isInteger(settings.size) && settings.size >= 12 && settings.size <= 24
      && Object.keys(colorRoles).every(role => /^#[0-9a-f]{6}$/i.test(settings.colors?.[role]))
    ? settings : null;
  const grid = snapshot?.grid;
  const cloudGrid = Number.isFinite(grid?.cols) && Number.isFinite(grid?.rows)
    ? {cols:Math.max(2, Math.min(10, Math.round(grid.cols))), rows:Math.max(1, Math.min(8, Math.round(grid.rows)))}
    : null;
  if (snapshot?.version !== 1 || typeof snapshot.profile !== 'string' || !snapshot.profile.trim()
      || !Array.isArray(snapshot.folders) || !snapshot.folders.every(folder => typeof folder === 'string')
      || !Array.isArray(snapshot.favorites) || !snapshot.favorites.every(item => typeof item?.name === 'string'
           && typeof item.url === 'string' && website(item.url)
           && (!item.folder || snapshot.folders.includes(item.folder))
           && (item.customIcon === undefined || isCustomIcon(item.customIcon)))) {
    throw new Error('This Google Drive backup is invalid or incompatible.');
  }
  return {appearance:cloudAppearance, grid:cloudGrid};
}

// First connect or Restore: everything from Drive is added to what this PC has.
function mergeCloudProfile(snapshot, profile) {
  const {appearance:cloudAppearance, grid:cloudGrid} = checkCloudSnapshot(snapshot, profile);
  const mergedFolders = [...folders];
  for (const folder of snapshot.folders) {
    if (!mergedFolders.includes(folder)) mergedFolders.push(folder);
  }
  const mergedFavorites = favorites.map(item => ({...item}));
  const existingByUrl = new Map(mergedFavorites.map(item => [item.url, item]));
  for (const item of snapshot.favorites) {
    const existing = existingByUrl.get(item.url);
    if (!existing) {
      const copy = {...item};
      mergedFavorites.push(copy);
      existingByUrl.set(copy.url, copy);
    } else if (!existing.customIcon && isCustomIcon(item.customIcon)) {
      existing.customIcon = item.customIcon;
    }
  }
  const previous = [['fieldnote-favorites', favorites], ['fieldnote-folders', folders]];
  const restored = [mergedFavorites, mergedFolders];
  if (cloudAppearance) {
    previous.push(['fieldnote-theme', read(profileKey('fieldnote-theme', profile), 'pine')]);
    restored.push(cloudAppearance);
  }
  if (cloudGrid) {
    previous.push(['fieldnote-grid', read(profileKey('fieldnote-grid', profile), {cols:5, rows:3})]);
    restored.push(cloudGrid);
  }
  suppressCloudSync = true;
  try {
    for (const [index, [key]] of previous.entries()) {
      if (write(profileKey(key, profile), restored[index])) continue;
      for (const [oldKey, oldValue] of previous.slice(0,index)) write(profileKey(oldKey, profile), oldValue);
      throw new Error('Nour Browser could not save the merged profile.');
    }
  } finally {
    suppressCloudSync = false;
  }
  favorites = mergedFavorites;
  folders = mergedFolders;
  render();
  if (profile === activeProfile) {
    if (cloudAppearance) applyAppearance(cloudAppearance);
    if (cloudGrid) applyGridLayout(cloudGrid.cols, cloudGrid.rows);
  }
}

// ---- Two-way sync with Google Drive: every minute, and soon after each change here ----
// Each PC remembers what it and Drive last agreed on: a fingerprint of every favorite, the
// group names, and fingerprints of the theme and grid. Comparing both sides with that tells
// a change made on another PC (added, edited, removed, reordered) from one made here, so a
// removal travels too instead of coming back.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined)
      .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}
function fingerprint(value) {
  const text = canonical(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return text.length.toString(36) + '.' + hash.toString(36);
}
function uniqueBy(list, keyOf) {
  const seen = new Set();
  return list.filter(item => !seen.has(keyOf(item)) && seen.add(keyOf(item)));
}
const favoriteKey = item => item.url;
const cloudBaseKey = profile => profileKey('fieldnote-cloud-base', profile);
function cloudBaseOf(snapshot) {
  return {version:1,
    favorites:uniqueBy(snapshot.favorites, favoriteKey).map(item => [favoriteKey(item), fingerprint(item)]),
    folders:[...new Set(snapshot.folders)],
    appearance:fingerprint(snapshot.appearance), grid:fingerprint(snapshot.grid)};
}
function readCloudBase(profile) {
  const base = read(cloudBaseKey(profile), null);
  if (base?.version !== 1 || !Array.isArray(base.favorites) || !Array.isArray(base.folders)) return null;
  return {...base,
    favorites:base.favorites.filter(entry => Array.isArray(entry) && isText(entry[0]) && isText(entry[1])),
    folders:base.folders.filter(isText)};
}
// For each item: on both sides → the side that changed it since the agreed state wins (this
// PC when both did); on one side only → kept if it's new or was changed there, dropped if
// the other side removed it. Order: the other PC's, unless the order was changed here.
function mergeThreeWay(agreedEntries, here, there, keyOf, printOf) {
  const agreed = new Map(agreedEntries);
  const hereByKey = new Map(here.map(item => [keyOf(item), item]));
  const thereByKey = new Map(there.map(item => [keyOf(item), item]));
  const kept = new Map();
  for (const key of new Set([...hereByKey.keys(), ...thereByKey.keys()])) {
    const mine = hereByKey.get(key);
    const theirs = thereByKey.get(key);
    const before = agreed.get(key);
    if (mine !== undefined && theirs !== undefined) {
      kept.set(key, before !== undefined && printOf(mine) === before ? theirs : mine);
    } else if (mine !== undefined) {
      if (before === undefined || printOf(mine) !== before) kept.set(key, mine);
    } else if (before === undefined || printOf(theirs) !== before) {
      kept.set(key, theirs);
    }
  }
  const agreedOrder = agreedEntries.map(([key]) => key);
  const hereOrder = here.map(keyOf);
  const thereOrder = there.map(keyOf);
  const common = (list, other) => {
    const others = new Set(other);
    return list.filter(key => others.has(key)).join('\n');
  };
  const reorderedHere = common(hereOrder, agreedOrder) !== common(agreedOrder, hereOrder);
  const order = reorderedHere ? [...hereOrder, ...thereOrder] : [...thereOrder, ...hereOrder];
  return [...new Set(order)].filter(key => kept.has(key)).map(key => kept.get(key));
}
// Joins the profile's backup from Drive into this PC's favorites, groups, theme and grid.
// Returns false when the backup can't be used (this PC's copy then replaces it).
function mergeFromCloud(snapshot, profile) {
  let cloud;
  try {
    cloud = checkCloudSnapshot(snapshot, profile);
  } catch {
    return false;
  }
  if (profile !== activeProfile) return false;
  const base = readCloudBase(profile) || {favorites:[], folders:[], appearance:'', grid:''};
  const local = buildCloudSnapshot(profile);
  const mergedFavorites = mergeThreeWay(base.favorites, uniqueBy(local.favorites, favoriteKey),
    uniqueBy(snapshot.favorites, favoriteKey), favoriteKey, fingerprint);
  const mergedFolders = mergeThreeWay(base.folders.map(name => [name, name]), [...new Set(local.folders)],
    [...new Set(snapshot.folders)], name => name, name => name);
  // a group removed on one side stays while the other side still has favorites in it
  for (const item of mergedFavorites) {
    if (item.folder && !mergedFolders.includes(item.folder)) mergedFolders.push(item.folder);
  }
  // theme and grid: the other PC's, unless they were changed here too
  const takeCloud = (mine, theirs, before) => before === fingerprint(mine) && fingerprint(theirs) !== before;
  const newAppearance = cloud.appearance && takeCloud(local.appearance, snapshot.appearance, base.appearance)
    ? cloud.appearance : null;
  const newGrid = cloud.grid && takeCloud(local.grid, snapshot.grid, base.grid) ? cloud.grid : null;
  const changes = [];
  if (fingerprint(mergedFavorites) !== fingerprint(local.favorites)) changes.push(['fieldnote-favorites', favorites, mergedFavorites]);
  if (fingerprint(mergedFolders) !== fingerprint(local.folders)) changes.push(['fieldnote-folders', folders, mergedFolders]);
  if (newAppearance) changes.push(['fieldnote-theme', read(profileKey('fieldnote-theme', profile), 'pine'), newAppearance]);
  if (newGrid) changes.push(['fieldnote-grid', read(profileKey('fieldnote-grid', profile), {cols:5, rows:3}), newGrid]);
  if (!changes.length) return true;
  suppressCloudSync = true;
  try {
    for (const [index, [key, , value]] of changes.entries()) {
      if (write(profileKey(key, profile), value)) continue;
      for (const [oldKey, oldValue] of changes.slice(0, index)) write(profileKey(oldKey, profile), oldValue);
      throw new Error('Nour Browser could not save the synced profile.');
    }
  } finally {
    suppressCloudSync = false;
  }
  favorites = mergedFavorites;
  folders = mergedFolders;
  if (activeFolder && !folders.includes(activeFolder)) activeFolder = '';
  render();
  if (newAppearance) applyAppearance(newAppearance);
  if (newGrid) applyGridLayout(newGrid.cols, newGrid.rows);
  return true;
}
// Pull what other PCs changed, merge it, then upload the result (and sync passwords).
// One run at a time; a change made during a run gets another run right after.
let cloudSyncRun = null;
let cloudSyncAgain = false;
function syncWithCloud() {
  if (cloudSyncRun) {
    cloudSyncAgain = true;
    return cloudSyncRun;
  }
  cloudSyncRun = (async () => {
    for (let round = 0; round < 3; round++) {
      cloudSyncAgain = false;
      const stale = await syncWithCloudOnce();
      if (!stale && !cloudSyncAgain) break;
    }
  })().finally(() => { cloudSyncRun = null; });
  return cloudSyncRun;
}
async function syncWithCloudOnce() {
  const profile = activeProfile;
  if (!cloudConnected || !profile || !window.profileCloud?.sync) return false;
  try {
    if (window.profileCloud.pull) {
      const pulled = await window.profileCloud.pull(profile);
      // offline, or Drive busy: the next minute tries again; mid-drag: same
      if (!pulled?.ok || profile !== activeProfile || document.body.classList.contains('reordering')) return false;
      if (pulled.snapshot) mergeFromCloud(pulled.snapshot, profile);
    }
    const snapshot = buildCloudSnapshot(profile);
    const result = await window.profileCloud.sync(snapshot);
    if (result?.stale) return true;
    if (result?.ok && !result.skipped) {
      noteCloudSync();
      write(cloudBaseKey(profile), cloudBaseOf(snapshot));
    }
  } catch {}
  return false;
}

const appearanceDialog = document.querySelector('#appearance-dialog');
const appearancePreset = document.querySelector('#appearance-preset');
const appearanceFolderStyle = document.querySelector('#appearance-folder-style');
const appearanceGroupFont = document.querySelector('#appearance-group-font');
const appearanceFont = document.querySelector('#appearance-font');
const websiteBodyFont = document.querySelector('#website-body-font');
const websiteBodyWeight = document.querySelector('#website-body-weight');
const appearanceHeading = document.querySelector('#appearance-heading');
const appearanceSize = document.querySelector('#appearance-size');
const appearancePreview = document.querySelector('#appearance-preview');
const appearanceStatus = document.querySelector('#appearance-status');
const colorFields = {};
const themeOnly = document.querySelector('#theme-only');
let draftAppearance;
let draftLook;
const paintPreview = () => paintAppearance(appearancePreview, draftAppearance, draftLook);

for (const [id, name] of Object.entries(looks)) addOption(appearancePreset, id, name);
appearancePreset.append(document.createElement('hr'));
for (const [id, [name]] of Object.entries(presets)) addOption(appearancePreset, id, name);
addOption(appearancePreset, 'custom', 'Custom colours');
for (const [id, name] of Object.entries(folderStyles)) addOption(appearanceFolderStyle, id, name);
for (const [id, [name]] of Object.entries(groupFonts)) addOption(appearanceGroupFont,id,name);
addOption(websiteBodyFont, 'default', 'Website default');
for (const [id,[name]] of Object.entries(websiteBodyFonts)) addOption(websiteBodyFont,id,name);
for (const id of ['default','400','600','700']) addOption(websiteBodyWeight,id,websiteWeights[id]);
for (const [id, [name]] of Object.entries(fonts)) {
  addOption(appearanceFont, id, name);
  addOption(appearanceHeading, id, name);
}
for (const [role, name] of Object.entries(colorRoles)) {
  const label = document.createElement('label');
  label.className = 'color-field';
  const input = document.createElement('input');
  input.type = 'color';
  input.addEventListener('input', () => {
    draftAppearance.colors[role] = input.value;
    draftAppearance.palette = 'custom';
    appearancePreset.value = 'custom';
    paintPreview();
  });
  colorFields[role] = input;
  label.append(name, input);
  document.querySelector('#appearance-colors').append(label);
}

function updateAppearanceEditor() {
  appearancePreset.value = draftLook === 'theme' ? draftAppearance.palette : draftLook;
  themeOnly.hidden = draftLook !== 'theme';
  appearanceFolderStyle.value = draftAppearance.folderStyle || 'layered';
  appearanceGroupFont.value = draftAppearance.groupFont || 'interface';
  appearanceFont.value = draftAppearance.font;
  websiteBodyFont.value = draftAppearance.websiteFont || 'default';
  websiteBodyWeight.value = draftAppearance.websiteWeight || 'default';
  appearanceHeading.value = draftAppearance.heading;
  appearanceSize.value = draftAppearance.size;
  for (const [role, field] of Object.entries(colorFields)) field.value = draftAppearance.colors[role];
  paintPreview();
}
function openAppearance() {
  draftAppearance = {...appearance, colors:{...appearance.colors}};
  draftLook = look;
  appearanceStatus.textContent = '';
  updateAppearanceEditor();
  appearanceDialog.showModal();
}
document.querySelector('#open-appearance').addEventListener('click', openAppearance);
document.querySelector('#cancel-appearance').addEventListener('click', () => appearanceDialog.close());
appearanceDialog.addEventListener('close', () => document.querySelector('#open-appearance').focus());
appearancePreset.addEventListener('change', () => {
  const chosen = appearancePreset.value;
  draftLook = Object.hasOwn(looks, chosen) ? chosen : 'theme';
  if (draftLook === 'theme') {
    if (chosen !== 'custom') draftAppearance.colors = presetAppearance(chosen).colors;
    draftAppearance.palette = chosen;
  }
  updateAppearanceEditor();
});
appearanceFolderStyle.addEventListener('change', () => {
  draftAppearance.folderStyle = appearanceFolderStyle.value;
  paintPreview();
});
for (const [control,setting] of [[appearanceGroupFont,'groupFont'],[websiteBodyFont,'websiteFont'],[websiteBodyWeight,'websiteWeight']]) {
  control.addEventListener('change', () => {
    draftAppearance[setting] = control.value;
    paintPreview();
  });
}
appearanceFont.addEventListener('change', () => {
  draftAppearance.font = appearanceFont.value;
  paintPreview();
});
appearanceHeading.addEventListener('change', () => {
  draftAppearance.heading = appearanceHeading.value;
  paintPreview();
});
appearanceSize.addEventListener('input', () => {
  if (!appearanceSize.checkValidity()) return;
  draftAppearance.size = appearanceSize.valueAsNumber;
  paintPreview();
});
document.querySelector('#save-appearance').addEventListener('click', () => {
  if (!appearanceSize.reportValidity()) return;
  if (saveLook(draftLook, draftAppearance)) appearanceDialog.close();
  else appearanceStatus.textContent = 'This browser could not save your appearance.';
});

function recentHistory(now = Date.now()) {
  const stored = readList(historyKey, [], entry => Boolean(entry) && typeof entry === 'object'
    && Number.isFinite(entry.at) && isText(entry.url));
  return stored.filter(entry => entry.at > now - week && entry.at <= now && website(entry.url));
}

function renderHistory(entries = recentHistory()) {
  historyList.replaceChildren();
  historyStatus.textContent = entries.length ? '' : 'No history in the last 7 days.';
  for (const entry of entries) {
    const row = document.createElement('li');
    const link = document.createElement('a');
    link.href = entry.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = entry.label;
    link.addEventListener('click', () => recordHistory(entry.label, entry.url));
    const time = document.createElement('time');
    const date = new Date(entry.at);
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString([], {weekday:'long', hour:'numeric', minute:'2-digit'});
    time.title = date.toLocaleString();
    row.append(link, time);
    historyList.append(row);
  }
}

function refreshHistory() {
  const entries = recentHistory();
  const stored = read(historyKey, []);
  if (!Array.isArray(stored) || entries.length !== stored.length) write(historyKey, entries);
  renderHistory(entries);
}

function recordHistory(label, url) {
  const at = Date.now();
  const entries = [{label, url, at}, ...recentHistory(at)];
  if (write(historyKey, entries)) renderHistory(entries);
}

// Desktop records committed top-level page visits as well as links opened from Home.
function desktopRecordHistory(label, url) {
  const parsed = website(url);
  if (!parsed) return;
  const at = Date.now();
  const previous = recentHistory(at).filter(entry =>
    !(website(entry.url)?.href === parsed.href && at - entry.at < 30000));
  const entries = [{label: typeof label === 'string' && label.trim() ? label.trim() : parsed.hostname,
    url:parsed.href,at}, ...previous];
  if (write(historyKey, entries)) renderHistory(entries);
}

function desktopAddressSuggestions(value) {
  const normalize = text => text.trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'');
  const query = normalize(value);
  if (!query) return [];
  const matches = [];
  const seen = new Set();
  for (const entry of recentHistory().sort((a,b) => b.at - a.at)) {
    const parsed = website(entry.url);
    if (!parsed || seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    const url = normalize(parsed.href);
    const title = typeof entry.label === 'string' ? entry.label.trim() : '';
    const label = title.toLowerCase();
    if (!url.includes(query) && !label.includes(query)) continue;
    matches.push({url:parsed.href,title:title || parsed.hostname,
      rank:url.startsWith(query) ? 0 : label.startsWith(query) ? 1 : 2});
  }
  return matches.sort((a,b) => a.rank - b.rank).slice(0,6)
    .map(({url,title}) => ({url,title}));
}

historyPanel.addEventListener('toggle', refreshHistory);
window.addEventListener('focus', refreshHistory);
window.addEventListener('storage', event => {
  if (event.key === historyKey) refreshHistory();
  if (event.key === profilesKey || event.key === activeProfileKey) {
    profiles = readList(profilesKey, [], name => isText(name) && name.trim() !== '');
    const nextProfile = read(activeProfileKey, '');
    activeProfile = profiles.includes(nextProfile) ? nextProfile : '';
    favorites = readList(profileKey('fieldnote-favorites'), [...starterFavorites], validFavorite);
    folders = readList(profileKey('fieldnote-folders'), [], isText);
    if (activeFolder && !folders.includes(activeFolder)) activeFolder = '';
    applyAppearance(readAppearance());
    loadGridLayout();
    render();
    showProfiles();
    return;
  }
  if (event.key === profileKey('fieldnote-favorites')) {
    favorites = readList(profileKey('fieldnote-favorites'), [...starterFavorites], validFavorite);
    render();
  }
  if (event.key === profileKey('fieldnote-folders')) {
    folders = readList(profileKey('fieldnote-folders'), [], isText);
    if (activeFolder && !folders.includes(activeFolder)) activeFolder = '';
    render();
  }
  if (event.key === profileKey('fieldnote-grid')) loadGridLayout();
  // another Home tab changed the look or the theme
  if (event.key === lookKey || event.key === profileKey('fieldnote-theme')) {
    look = read(lookKey, 'auto');
    if (look !== 'theme' && !Object.hasOwn(looks, look)) look = 'auto';
    appearance = readAppearance();
    applyAppearance(appearance);
  }
});
window.setInterval(refreshHistory, 60_000);
document.querySelector('#clear-history').addEventListener('click', () => {
  if (!window.confirm('Clear all Nour Browser history?')) return;
  const cleared = write(historyKey, []);
  historyPanel.open = true;
  renderHistory();
  if (!cleared) status.textContent = 'History could not be cleared.';
});

refreshHistory();
const heroHaloA = document.querySelector('#hero-halo-a');
const heroHaloB = document.querySelector('#hero-halo-b');
const liveTime = document.querySelector('#live-time');
const liveWeekday = document.querySelector('#live-weekday');
const liveDate = document.querySelector('#live-date');
const gridColsInput = document.querySelector('#grid-cols');
const gridRowsInput = document.querySelector('#grid-rows');
const gridColsValue = document.querySelector('#grid-cols-value');
const gridRowsValue = document.querySelector('#grid-rows-value');

function updateClockAndDate() {
  const now = new Date();
  if (liveTime) {
    liveTime.textContent = now.toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
    liveTime.dateTime = now.toISOString();
  }
  if (liveWeekday) liveWeekday.textContent = now.toLocaleDateString('en-GB', {weekday:'long'});
  if (liveDate) liveDate.textContent = now.toLocaleDateString('en-GB', {day:'numeric', month:'long', year:'numeric'});
}
updateClockAndDate();
setInterval(updateClockAndDate, 1000);

function applyGridLayout(cols, rows) {
  const c = Math.max(2, Math.min(10, Math.round(Number(cols) || 5)));
  const r = Math.max(1, Math.min(8, Math.round(Number(rows) || 3)));
  const iconSize = c <= 5 ? 112 : c === 6 ? 94 : c === 7 ? 82 : c === 8 ? 72 : c === 9 ? 64 : 58;
  const rowHeight = iconSize + 56;
  items.style.setProperty('--fav-cols', String(c));
  items.style.setProperty('--fav-rows', String(r));
  items.style.setProperty('--fav-icon', iconSize + 'px');
  items.style.setProperty('--fav-icon-font', Math.round(iconSize * 0.5) + 'px');
  items.style.setProperty('--fav-row-h', rowHeight + 'px');
  if (gridColsInput) gridColsInput.value = String(c);
  if (gridRowsInput) gridRowsInput.value = String(r);
  if (gridColsValue) gridColsValue.textContent = String(c);
  if (gridRowsValue) gridRowsValue.textContent = String(r);
  return {cols: c, rows: r};
}
function loadGridLayout() {
  const saved = read(profileKey('fieldnote-grid'), {cols:5, rows:3});
  applyGridLayout(saved?.cols, saved?.rows);
}
function onGridSliderInput() {
  const next = applyGridLayout(gridColsInput.value, gridRowsInput.value);
  write(profileKey('fieldnote-grid'), next);
}
gridColsInput?.addEventListener('input', onGridSliderInput);
gridRowsInput?.addEventListener('input', onGridSliderInput);
loadGridLayout();

let lastHaloPalette = -1;
let haloFront = 0;
function buildHaloFromPalette(palette) {
  const [core, glow, mist, mid, deep] = palette;
  const rand = (min, max) => Math.round(min + Math.random() * (max - min));
  const angle = rand(100, 260);
  return [
    `radial-gradient(${rand(44,64)}% ${rand(56,78)}% at ${rand(38,68)}% ${rand(34,66)}%, ${core} 0%, transparent 72%)`,
    `radial-gradient(${rand(36,56)}% ${rand(48,70)}% at ${rand(18,52)}% ${rand(12,44)}%, ${glow} 0%, transparent 70%)`,
    `radial-gradient(${rand(38,58)}% ${rand(52,74)}% at ${rand(66,94)}% ${rand(20,62)}%, ${mist} 0%, transparent 72%)`,
    `radial-gradient(${rand(36,54)}% ${rand(48,68)}% at ${rand(8,36)}% ${rand(46,84)}%, ${mid} 0%, transparent 72%)`,
    `linear-gradient(${angle}deg, ${deep} 0%, ${mid} 48%, ${mist} 100%)`
  ].join(', ');
}
function createRandomHalo() {
  const activePresetHalo = presetHalos[appearance?.palette];
  if (activePresetHalo) return buildHaloFromPalette(activePresetHalo);
  let index = Math.floor(Math.random() * haloPalettes.length);
  if (haloPalettes.length > 1 && index === lastHaloPalette) {
    index = (index + 1 + Math.floor(Math.random() * (haloPalettes.length - 1))) % haloPalettes.length;
  }
  lastHaloPalette = index;
  return buildHaloFromPalette(haloPalettes[index]);
}
function syncHaloToPreset() {
  if (!haloReady) return;
  const next = createRandomHalo();
  if (typeof homeSearchTab !== 'undefined' && homeSearchTab !== undefined) homeTabHalos.set(homeSearchTab, next);
  applyHeroHalo(next);
}
function applyHeroHalo(background, immediate = false) {
  if (!heroHaloA || !heroHaloB) return;
  if (immediate) {
    heroHaloA.style.background = background;
    heroHaloA.classList.add('is-visible');
    heroHaloB.classList.remove('is-visible');
    haloFront = 0;
    return;
  }
  const incoming = haloFront === 0 ? heroHaloB : heroHaloA;
  const outgoing = haloFront === 0 ? heroHaloA : heroHaloB;
  incoming.style.background = background;
  incoming.classList.add('is-visible');
  outgoing.classList.remove('is-visible');
  haloFront = haloFront === 0 ? 1 : 0;
}
haloReady = true;
applyHeroHalo(createRandomHalo(), true);
setInterval(() => {
  const next = createRandomHalo();
  if (homeSearchTab !== undefined) homeTabHalos.set(homeSearchTab, next);
  applyHeroHalo(next);
}, 6000);

const homeSearchDrafts = new Map();
const homeTabHalos = new Map();
let homeSearchTab;
function desktopActivateHomeTab(id) {
  if (homeSearchTab === id) return;
  if (homeSearchTab !== undefined) homeSearchDrafts.set(homeSearchTab,query.value);
  homeSearchTab = id;
  query.value = homeSearchDrafts.get(id) || '';
  if (!homeTabHalos.has(id)) homeTabHalos.set(id, createRandomHalo());
  applyHeroHalo(homeTabHalos.get(id));
}
function desktopForgetHomeTab(id) {
  if (homeSearchTab === id) homeSearchTab = undefined;
  homeSearchDrafts.delete(id);
  homeTabHalos.delete(id);
}

function desktopThemeMenu() {
  return {
    active:look === 'theme' ? appearance.palette : look,
    options:[...Object.entries(looks).map(([id,label]) => ({id,label})),
      ...Object.entries(presets).map(([id,[label]]) => ({id,label}))]
  };
}
function desktopChangeTheme(id) {
  if (Object.hasOwn(looks,id)) return saveLook(id);
  if (!Object.hasOwn(presets,id)) return false;
  return saveLook('theme',{...appearance,palette:id,colors:presetAppearance(id).colors});
}

function desktopFavorite(url, name) {
  const parsed = website(url);
  if (!parsed) return false;
  if (favorites.some(favorite => favorite.url === parsed.href)) return true;
  const next = [...favorites, {name: name.trim() || parsed.hostname, url: parsed.href, folder:''}];
  if (!write(profileKey('fieldnote-favorites'), next)) return false;
  favorites = next;
  render();
  return true;
}

function desktopIsFavorite(url) {
  return favorites.some(favorite => favorite.url === url);
}

const iconDialog = document.querySelector('#favorite-icon-dialog');
const pasteArea = document.querySelector('#icon-paste');
const iconPreview = document.querySelector('#icon-preview');
const iconName = document.querySelector('#icon-edit-name');
const iconStatus = document.querySelector('#icon-edit-status');
const saveIcon = document.querySelector('#save-favorite-icon');
const trimBackground = document.querySelector('#trim-icon-background');
let iconEdit;

function showIconDraft() {
  const {favorite,url,draft} = iconEdit;
  iconPreview.replaceChildren(favoriteIcon(url,iconName.value.trim() || favorite.name,draft));
}

function trimWhiteBorder(source) {
  const {width,height} = source;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.drawImage(source,0,0);
  const pixels = context.getImageData(0,0,width,height);
  const data = pixels.data;
  const visited = new Uint8Array(width * height);
  const queue = new Uint32Array(width * height);
  let head = 0;
  let tail = 0;
  function visit(x,y) {
    const index = y * width + x;
    if (visited[index]) return;
    visited[index] = 1;
    const offset = index * 4;
    const red = data[offset];
    const green = data[offset+1];
    const blue = data[offset+2];
    const darkest = Math.min(red,green,blue);
    const lightest = Math.max(red,green,blue);
    if (data[offset+3] <= 8 || (darkest >= 241 && lightest - darkest <= 12)) {
      data[offset+3] = 0;
      queue[tail++] = index;
    }
  }
  for (let x = 0; x < width; x++) {
    visit(x,0);
    visit(x,height-1);
  }
  for (let y = 0; y < height; y++) {
    visit(0,y);
    visit(width-1,y);
  }
  while (head < tail) {
    const index = queue[head++];
    const x = index % width;
    const y = Math.floor(index / width);
    if (x > 0) visit(x-1,y);
    if (x+1 < width) visit(x+1,y);
    if (y > 0) visit(x,y-1);
    if (y+1 < height) visit(x,y+1);
  }
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y*width+x)*4+3] <= 8) continue;
      left = Math.min(left,x);
      right = Math.max(right,x);
      top = Math.min(top,y);
      bottom = Math.max(bottom,y);
    }
  }
  if (right < left) return {canvas:source,x:0,y:0,width,height,trimmed:false};
  context.putImageData(pixels,0,0);
  return {canvas,x:left,y:top,width:right-left+1,height:bottom-top+1,trimmed:tail > 0};
}

function renderPastedIcon(session) {
  const source = session.source;
  const region = trimBackground.checked ? trimWhiteBorder(source)
    : {canvas:source,x:0,y:0,width:source.width,height:source.height,trimmed:false};
  const canvas = document.createElement('canvas');
  canvas.height = canvas.width = 160;
  const available = region.trimmed ? 144 : 160;
  const scale = Math.min(available / region.width,available / region.height);
  const width = region.width * scale;
  const height = region.height * scale;
  canvas.getContext('2d').drawImage(region.canvas,region.x,region.y,region.width,region.height,
    (160-width)/2,(160-height)/2,width,height);
  const icon = canvas.toDataURL('image/png');
  if (!isCustomIcon(icon)) throw new Error('The image could not be converted.');
  session.draft = icon;
  showIconDraft();
  iconStatus.textContent = region.trimmed
    ? 'Background trimmed. Save icon to apply it.'
    : 'Image pasted. Save icon to apply it.';
}

function openIconEditor(favorite, url) {
  iconEdit = {
    favorite,url,profile:activeProfile,draft:favorite.customIcon,
    pending:false,source:null
  };
  iconName.value = favorite.name;
  iconStatus.textContent = '';
  saveIcon.disabled = false;
  trimBackground.checked = true;
  trimBackground.disabled = true;
  showIconDraft();
  iconDialog.showModal();
  iconName.focus();
  iconName.select();
}

iconName.addEventListener('input', () => {
  if (iconEdit) showIconDraft();
});
iconName.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    saveIcon.click();
  }
});

iconDialog.addEventListener('paste', async event => {
  const clipboard = event.clipboardData;
  const file = Array.from(clipboard?.files || [])
    .find(item => /^image\/(png|jpe?g|webp|bmp|gif)$/i.test(item.type));
  if (event.target === iconName && !file) return;
  event.preventDefault();
  const session = iconEdit;
  if (!session || session.pending) return;
  if (!file || file.size > 32 * 1024 * 1024) {
    iconStatus.textContent = 'Copy a screenshot or image up to 32 MB, then paste it here.';
    return;
  }
  session.pending = true;
  saveIcon.disabled = true;
  trimBackground.disabled = true;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      if (iconEdit !== session || !iconDialog.open) return;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1,512 / Math.max(bitmap.width,bitmap.height));
      canvas.width = Math.max(1,Math.round(bitmap.width * scale));
      canvas.height = Math.max(1,Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      session.source = canvas;
      renderPastedIcon(session);
    } finally {
      bitmap.close();
    }
  } catch {
    if (iconEdit === session && iconDialog.open) iconStatus.textContent = 'That image could not be opened. Try copying it again.';
  } finally {
    if (iconEdit === session) {
      session.pending = false;
      saveIcon.disabled = false;
      trimBackground.disabled = !session.source;
    }
  }
});
trimBackground.addEventListener('change', () => {
  if (!iconEdit.source || iconEdit.pending) return;
  try {
    renderPastedIcon(iconEdit);
  } catch {
    iconStatus.textContent = 'The image could not be converted.';
  }
});
document.querySelector('#reset-favorite-icon').addEventListener('click', () => {
  if (iconEdit.pending) return;
  iconEdit.draft = undefined;
  iconEdit.source = null;
  trimBackground.disabled = true;
  showIconDraft();
  iconStatus.textContent = 'Save icon to restore the website icon.';
});
iconDialog.addEventListener('close', () => { if (!iconDialog.open) iconEdit = undefined; });
document.querySelector('#cancel-favorite-icon').addEventListener('click', () => iconDialog.close());
saveIcon.addEventListener('click', () => {
  const {favorite,draft,profile,pending} = iconEdit;
  if (pending || profile !== activeProfile || !favorites.includes(favorite)) return;
  const nextName = iconName.value.trim();
  if (!nextName) {
    iconStatus.textContent = 'Enter a website name.';
    iconName.focus();
    return;
  }
  const updated = {...favorite,name:nextName,customIcon:draft};
  const next = favorites.map(item => item === favorite ? updated : item);
  if (!write(profileKey('fieldnote-favorites'),next)) {
    iconStatus.textContent = 'The favourite could not be saved. Your profile storage may be full.';
    return;
  }
  favorites = next;
  iconDialog.close();
  render();
  add.focus();
  status.textContent = 'Updated ' + nextName + '.';
});

render();
