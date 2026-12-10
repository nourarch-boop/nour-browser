const {safeStorage} = require('electron');
const {createHash, randomBytes} = require('node:crypto');
const {readFile, rename, mkdir, writeFile, rm} = require('node:fs/promises');
const path = require('node:path');

// Saved sign-ins, kept the way Chrome and Edge keep them: no passphrase to type.
// - On this PC: one file per Nour profile, sealed by Windows for this user account
//   (DPAPI, through Electron's safeStorage), so another Windows account can't read it.
// - On Google Drive: the same list goes into the profile's backup, in Nour Browser's own
//   hidden app folder, so connecting Drive on another PC brings the passwords along.
//   Removals travel too (as dated "removed" marks), so a deleted password stays deleted.

const keepRemovalMarks = 180 * 24 * 60 * 60 * 1000;
const maxRecords = 5000;

function loopback(url) {
  return url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
}
// sites whose sign-ins can be saved and filled: https, or a server on this PC
function passwordOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || loopback(url) ? url.origin : '';
  } catch {
    return '';
  }
}
const validOrigin = value => typeof value === 'string' && passwordOrigin(value) === value;
const validTime = value => Number.isFinite(value) && value > 0;

function validRecord(item) {
  return Boolean(item) && typeof item === 'object' && validOrigin(item.origin)
    && typeof item.username === 'string' && item.username.length <= 1024
    && typeof item.password === 'string' && item.password.length > 0 && item.password.length <= 4096;
}
function cleanRecord(item) {
  return {origin:item.origin, username:item.username, password:item.password,
    saved:validTime(item.saved) ? item.saved : 1};
}
function cleanRemoval(item) {
  return Boolean(item) && typeof item === 'object' && validOrigin(item.origin)
    && typeof item.username === 'string' && item.username.length <= 1024 && validTime(item.at)
    ? {origin:item.origin, username:item.username, at:item.at} : null;
}
function cleanList(value) {
  return {
    records:Array.isArray(value?.records) ? value.records.filter(validRecord).map(cleanRecord).slice(0,maxRecords) : [],
    removed:Array.isArray(value?.removed) ? value.removed.map(cleanRemoval).filter(Boolean).slice(0,maxRecords) : []
  };
}
const keyOf = item => item.origin + '\n' + item.username;

// For each site and username the newest change wins: a newer save over an older one,
// a newer removal over an older save, and the other way round.
function merge(first, second) {
  const latest = new Map();
  const consider = (key, entry) => {
    const current = latest.get(key);
    if (!current || entry.at > current.at) latest.set(key, entry);
  };
  for (const list of [first, second]) {
    for (const record of list.records) consider(keyOf(record), {at:record.saved, record});
    for (const removal of list.removed) consider(keyOf(removal), {at:removal.at, removal});
  }
  const cutoff = Date.now() - keepRemovalMarks;
  const entries = [...latest.values()];
  return {
    records:entries.filter(entry => entry.record).map(entry => entry.record),
    removed:entries.filter(entry => entry.removal && entry.at > cutoff).map(entry => entry.removal)
  };
}
function sameList(first, second) {
  const text = list => JSON.stringify([
    [...list.records].sort((a,b) => keyOf(a).localeCompare(keyOf(b))),
    [...list.removed].sort((a,b) => keyOf(a).localeCompare(keyOf(b)))
  ]);
  return text(first) === text(second);
}

function passwordStore(root) {
  const directory = path.join(root,'passwords');
  const file = profile => path.join(directory,createHash('sha256').update(profile).digest('hex') + '.bin');
  const loaded = new Map();
  let queue = Promise.resolve();
  // one change at a time, so two saves close together can't undo each other
  function serial(task) {
    const run = queue.then(task,task);
    queue = run.catch(() => {});
    return run;
  }
  async function load(profile) {
    if (loaded.has(profile)) return loaded.get(profile);
    let data = {records:[], removed:[], never:[]};
    try {
      const parsed = JSON.parse(safeStorage.decryptString(await readFile(file(profile))));
      data = {...cleanList(parsed), never:Array.isArray(parsed?.never) ? parsed.never.filter(validOrigin) : []};
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('The saved passwords for this profile could not be read.');
    }
    loaded.set(profile,data);
    return data;
  }
  async function persist(profile, data) {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows password protection is not available, so nothing was saved.');
    }
    await mkdir(directory,{recursive:true});
    const target = file(profile);
    const temporary = target + '.' + randomBytes(8).toString('hex');
    try {
      await writeFile(temporary,safeStorage.encryptString(JSON.stringify({version:1,...data})),{flag:'wx'});
      await rename(temporary,target);
    } finally {
      await rm(temporary,{force:true});
    }
    loaded.set(profile,data);
  }
  const copy = records => records.map(item => ({...item}));

  return {
    list:async profile => copy((await load(profile)).records),
    forSite:async (profile, origin) => copy((await load(profile)).records.filter(item => item.origin === origin)),
    isNever:async (profile, origin) => (await load(profile)).never.includes(origin),
    neverList:async profile => [...(await load(profile)).never],
    // 'added', 'updated' or 'same'
    save:(profile, record) => serial(async () => {
      if (!validRecord(record)) throw new Error('This sign-in can not be saved.');
      const data = await load(profile);
      const existing = data.records.find(item => keyOf(item) === keyOf(record));
      if (existing?.password === record.password) return 'same';
      if (!existing && data.records.length >= maxRecords) throw new Error('There are too many saved passwords.');
      const item = {origin:record.origin, username:record.username, password:record.password, saved:Date.now()};
      await persist(profile,{
        records:existing ? data.records.map(other => other === existing ? item : other) : [...data.records,item],
        removed:data.removed.filter(other => keyOf(other) !== keyOf(item)),
        never:data.never.filter(origin => origin !== item.origin)
      });
      return existing ? 'updated' : 'added';
    }),
    remove:(profile, origin, username) => serial(async () => {
      const data = await load(profile);
      const key = keyOf({origin,username});
      if (!data.records.some(item => keyOf(item) === key)) return false;
      await persist(profile,{...data,
        records:data.records.filter(item => keyOf(item) !== key),
        removed:[...data.removed.filter(item => keyOf(item) !== key),{origin,username,at:Date.now()}]});
      return true;
    }),
    never:(profile, origin) => serial(async () => {
      const data = await load(profile);
      if (validOrigin(origin) && !data.never.includes(origin)) await persist(profile,{...data,never:[...data.never,origin]});
    }),
    allow:(profile, origin) => serial(async () => {
      const data = await load(profile);
      if (data.never.includes(origin)) await persist(profile,{...data,never:data.never.filter(item => item !== origin)});
    }),
    // sign-ins brought over from the old passphrase vault: kept where nothing newer exists
    addMany:(profile, records) => serial(async () => {
      const data = await load(profile);
      const known = new Set(data.records.map(keyOf));
      const fresh = (Array.isArray(records) ? records : []).filter(validRecord)
        .filter(item => !known.has(keyOf(item)) && known.add(keyOf(item)))
        .map(item => ({origin:item.origin, username:item.username, password:item.password, saved:Date.now()}));
      if (fresh.length) await persist(profile,{...data,records:[...data.records,...fresh].slice(0,maxRecords),
        removed:data.removed.filter(item => !fresh.some(other => keyOf(other) === keyOf(item)))});
      return fresh.length;
    }),
    // Joins this PC's list with the one from Google Drive. Returns what Drive should hold
    // and whether it has to be uploaded.
    mergeCloud:(profile, cloud) => serial(async () => {
      const data = await load(profile);
      const remote = cloud?.version === 1 ? cleanList(cloud) : {records:[], removed:[]};
      const merged = merge({records:data.records, removed:data.removed}, remote);
      if (!sameList(merged,data)) await persist(profile,{...merged,never:data.never});
      return {cloud:{version:1,...merged}, upload:!cloud || !sameList(merged,remote), count:merged.records.length};
    })
  };
}

module.exports = {passwordStore, passwordOrigin};
