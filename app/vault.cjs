const {createCipheriv, createDecipheriv, createHash, randomBytes, scrypt} = require('node:crypto');
const {readFile, rename, mkdir, writeFile, rm} = require('node:fs/promises');
const {promisify} = require('node:util');
const path = require('node:path');

const derive = promisify(scrypt);
const limit = 4 * 1024 * 1024;
const base64 = /^[A-Za-z0-9+/]*={0,2}$/;
function isEnvelope(value) {
  return value?.version === 1 && ['salt','iv','tag','data'].every(key =>
    typeof value[key] === 'string' && value[key].length <= limit && base64.test(value[key]))
    && Buffer.from(value.salt,'base64').length === 16
    && Buffer.from(value.iv,'base64').length === 12
    && Buffer.from(value.tag,'base64').length === 16
    && value.data.length > 0;
}
function aad(profile) {
  return Buffer.from('Nour Browser password vault v1\n' + profile);
}
function getKey(passphrase,salt) {
  return derive(passphrase,salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024});
}
async function encrypt(profile,passphrase,records) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await getKey(passphrase,salt);
  try {
    const cipher = createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(aad(profile));
    const data = Buffer.concat([cipher.update(JSON.stringify(records),'utf8'),cipher.final()]);
    return {version:1,salt:salt.toString('base64'),iv:iv.toString('base64'),
      tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};
  } finally {
    key.fill(0);
  }
}
async function decrypt(profile,passphrase,envelope) {
  if (!isEnvelope(envelope)) throw new Error('The password vault format is invalid.');
  const key = await getKey(passphrase,Buffer.from(envelope.salt,'base64'));
  try {
    const decipher = createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.iv,'base64'));
    decipher.setAAD(aad(profile));
    decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
    const clear = Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]);
    try { return JSON.parse(clear.toString('utf8')); }
    finally { clear.fill(0); }
  } catch {
    throw new Error('The passphrase did not unlock this password vault.');
  } finally {
    key.fill(0);
  }
}
function vaultStore(root) {
  const directory = path.join(root,'password-vaults');
  const file = (profile,suffix = '.json') => path.join(directory,createHash('sha256').update(profile).digest('hex')+suffix);
  async function readAt(target) {
    try {
      const data = JSON.parse(await readFile(target,'utf8'));
      if (!isEnvelope(data)) throw new Error('The password vault format is invalid.');
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  async function writeAt(target,envelope) {
    if (!isEnvelope(envelope)) throw new Error('The encrypted vault is invalid or too large.');
    await mkdir(directory,{recursive:true,mode:0o700});
    const temporary = target + '.' + randomBytes(8).toString('hex');
    try {
      await writeFile(temporary,JSON.stringify(envelope),{mode:0o600,flag:'wx'});
      await rename(temporary,target);
    } finally {
      await rm(temporary,{force:true});
    }
  }
  return {
    read: profile => readAt(file(profile)),
    write: (profile,envelope) => writeAt(file(profile),envelope),
    readPending: profile => readAt(file(profile,'.cloud.json')),
    writePending: (profile,envelope) => writeAt(file(profile,'.cloud.json'),envelope),
    clearPending: profile => rm(file(profile,'.cloud.json'),{force:true}),
    // after its passwords moved to the new store, the old vault is kept, renamed, as a backup
    retire: async profile => {
      for (const suffix of ['.json','.cloud.json']) {
        await rename(file(profile,suffix),file(profile,suffix + '.moved')).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    }
  };
}
module.exports = {vaultStore,isEnvelope,encrypt,decrypt};
