const {randomBytes, createHash} = require('node:crypto');
const {createServer} = require('node:http');
const {mkdir, readFile, rm, writeFile} = require('node:fs/promises');
const path = require('node:path');
const {app, safeStorage, shell} = require('electron');

const scope = 'https://www.googleapis.com/auth/drive.appdata';
const drive = 'https://www.googleapis.com/drive/v3';
const uploads = 'https://www.googleapis.com/upload/drive/v3';
let credential;
let connecting;

function configPath() {
  return path.join(app.getPath('userData'), 'google-drive-client.json');
}

function tokenPath() {
  return path.join(app.getPath('userData'), 'google-drive-token.json');
}

async function readSavedToken() {
  try {
    const stored = JSON.parse(await readFile(tokenPath(), 'utf8'));
    if (stored?.encrypted) {
      if (!safeStorage?.isEncryptionAvailable?.()) return null;
      return JSON.parse(safeStorage.decryptString(Buffer.from(stored.data, 'base64')));
    }
    return stored && typeof stored === 'object' ? stored : null;
  } catch {
    return null;
  }
}

async function writeSavedToken(tokenData) {
  const destination = tokenPath();
  await mkdir(path.dirname(destination), {recursive: true});
  const payload = safeStorage?.isEncryptionAvailable?.()
    ? {encrypted: true, data: safeStorage.encryptString(JSON.stringify(tokenData)).toString('base64')}
    : {encrypted: false, ...tokenData};
  await writeFile(destination, JSON.stringify(payload), {encoding: 'utf8', mode: 0o600});
}

async function clearSavedToken() {
  credential = undefined;
  await rm(tokenPath(), {force: true}).catch(() => {});
}

async function canAutoSync() {
  if (credential?.expires > Date.now() || credential?.refreshToken) return true;
  const saved = await readSavedToken();
  return Boolean(saved?.refreshToken || (saved?.token && saved?.expires > Date.now()));
}

function parseClientConfig(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }
  const client = parsed?.installed;
  if (typeof client?.client_secret !== 'string' || !client.client_secret.trim()
      || typeof client?.client_id !== 'string' || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(client.client_id)) {
    throw new Error('Select a Google Desktop OAuth client JSON file.');
  }
  return client;
}

async function hasConfig() {
  try {
    parseClientConfig(await readFile(configPath(), 'utf8'));
    return true;
  } catch {
    return false;
  }
}

async function importConfig(sourcePath) {
  const raw = await readFile(sourcePath, 'utf8');
  parseClientConfig(raw);
  const destination = configPath();
  await mkdir(path.dirname(destination), {recursive: true});
  await writeFile(destination, raw, {encoding: 'utf8', mode: 0o600});
  await clearSavedToken();
}

async function refreshToken(refreshTokenValue) {
  const client = parseClientConfig(await readFile(configPath(), 'utf8'));
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      refresh_token: refreshTokenValue,
      grant_type: 'refresh_token'
    }),
    signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) {
    if (response.status === 400 || response.status === 401) await clearSavedToken();
    throw new Error('Google Drive session expired. Click Connect Google Drive to sign in again.');
  }
  const result = await response.json();
  credential = {
    token: result.access_token,
    expires: Date.now() + (result.expires_in - 30) * 1000,
    refreshToken: result.refresh_token || refreshTokenValue
  };
  await writeSavedToken(credential).catch(() => {});
  return credential.token;
}

async function authorize({interactive = true} = {}) {
  if (credential?.expires > Date.now()) return credential.token;
  if (!credential) {
    const saved = await readSavedToken();
    if (saved) credential = saved;
    if (credential?.expires > Date.now()) return credential.token;
  }
  if (credential?.refreshToken) {
    if (connecting) return connecting;
    connecting = refreshToken(credential.refreshToken).catch(error => {
      if (!interactive) throw error;
      return signIn();
    }).finally(() => { connecting = null; });
    return connecting;
  }
  if (!interactive) throw new Error('Google Drive is not connected.');
  if (connecting) return connecting;
  connecting = signIn().finally(() => { connecting = null; });
  return connecting;
}

async function signIn() {
  let client;
  try {
    client = parseClientConfig(await readFile(configPath(), 'utf8'));
  } catch {
    throw new Error('Nour Browser needs a Google desktop OAuth JSON file. Click "Select OAuth JSON" to choose it.');
  }
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const server = createServer();
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Google sign-in timed out. Try connecting again.')), 180_000);
      server.once('close', () => clearTimeout(timer));
      server.once('error', reject);
      server.on('request', (request, response) => {
        const callback = new URL(request.url, 'http://127.0.0.1');
        if (callback.pathname !== '/oauth' || callback.searchParams.get('state') !== state) {
          response.writeHead(404).end();
          return;
        }
        const authorizationCode = callback.searchParams.get('code');
        response.writeHead(200, {'Content-Type':'text/plain; charset=utf-8'}).end(
          authorizationCode ? 'Google responded. Return to Nour Browser to finish connecting.' : 'Google Drive access was declined.'
        );
        if (authorizationCode) resolve(authorizationCode);
        else reject(new Error('Google Drive access was declined.'));
      });
      server.listen(0,'127.0.0.1', () => {
        const redirect = 'http://127.0.0.1:' + server.address().port + '/oauth';
        const params = new URLSearchParams({
          client_id:client.client_id, redirect_uri:redirect, response_type:'code', scope,
          state, code_challenge:challenge, code_challenge_method:'S256',
          access_type:'offline', prompt:'consent select_account'
        });
        shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + params).catch(reject);
      });
    });
    const redirect = 'http://127.0.0.1:' + server.address().port + '/oauth';
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method:'POST',
      body:new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,
        redirect_uri:redirect,code,code_verifier:verifier,grant_type:'authorization_code'}),
      signal:AbortSignal.timeout(20_000)
    });
    if (!response.ok) throw new Error('Google could not complete sign-in. Try connecting again.');
    const result = await response.json();
    const existingRefresh = credential?.refreshToken;
    credential = {
      token:result.access_token,
      expires:Date.now()+(result.expires_in-30)*1000,
      refreshToken:result.refresh_token || existingRefresh
    };
    await writeSavedToken(credential).catch(() => {});
    return credential.token;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

async function request(url, options = {}) {
  const {interactive = true, ...fetchOptions} = options;
  const token = await authorize({interactive});
  const response = await fetch(url, {...fetchOptions,
    headers:{...fetchOptions.headers, Authorization:'Bearer ' + token},
    signal:AbortSignal.timeout(25_000)
  });
  if (response.status === 401 && credential) credential = {...credential, expires: 0};
  if (response.status === 403) throw new Error('Google Drive denied access. Check that the Drive API is enabled in your Google Cloud project and that your account can use the app.');
  if (!response.ok) throw new Error('Google Drive request failed (' + response.status + ').');
  return response.json();
}

function filename(profile) {
  return 'nour-browser-' + createHash('sha256').update(profile).digest('hex') + '.json';
}

async function findBackup(profile, options = {}) {
  const name = filename(profile);
  const params = new URLSearchParams({spaces:'appDataFolder',q:"name = '" + name + "' and trashed = false",
    fields:'files(id,modifiedTime)',orderBy:'modifiedTime desc',pageSize:'1'});
  return (await request(drive + '/files?' + params, options)).files[0];
}

// returns the file's id and its new modifiedTime on Drive
async function backup(snapshot, options = {}) {
  const existing = await findBackup(snapshot.profile, options);
  if (existing) {
    return request(uploads + '/files/' + encodeURIComponent(existing.id) + '?uploadType=media&fields=id,modifiedTime', {
      ...options,
      method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot)
    });
  }
  const boundary = randomBytes(20).toString('hex');
  const part = value => '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(value) + '\r\n';
  const body = part({name:filename(snapshot.profile),parents:['appDataFolder'],mimeType:'application/json'})
    + part(snapshot) + '--' + boundary + '--\r\n';
  return request(uploads + '/files?uploadType=multipart&fields=id,modifiedTime', {
    ...options,
    method:'POST',headers:{'Content-Type':'multipart/related; boundary=' + boundary},body
  });
}

async function restore(profile, optional = false, options = {}) {
  const file = await findBackup(profile, options);
  if (!file && optional) return null;
  if (!file) throw new Error('No Google Drive backup was found for this profile name.');
  return request(drive + '/files/' + encodeURIComponent(file.id) + '?alt=media', options);
}

// For the every-minute sync: the backup's last change time, and its contents only when
// that time differs from the one already seen (so an unchanged backup isn't downloaded).
async function pullIfChanged(profile, knownTime, options = {}) {
  const file = await findBackup(profile, options);
  if (!file) return {exists:false};
  if (file.modifiedTime === knownTime) return {exists:true, modifiedTime:file.modifiedTime};
  const snapshot = await request(drive + '/files/' + encodeURIComponent(file.id) + '?alt=media', options);
  return {exists:true, modifiedTime:file.modifiedTime, snapshot};
}

async function restoreLatest() {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: "name contains 'nour-browser-' and trashed = false",
    fields: 'files(id,name,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '20'
  });
  const list = (await request(drive + '/files?' + params)).files || [];
  for (const file of list) {
    try {
      const data = await request(drive + '/files/' + encodeURIComponent(file.id) + '?alt=media');
      if (data?.version === 1 && typeof data.profile === 'string' && data.profile.trim()
          && data.profile.trim().toLowerCase() !== 'guest'
          && !data.profile.startsWith('password-vault\n') && !data.profile.startsWith('passwords\n')
          && Array.isArray(data.favorites)) {
        return data;
      }
    } catch {}
  }
  return null;
}

module.exports = {
  authorize,backup,restore,restoreLatest,pullIfChanged,hasConfig,importConfig,parseClientConfig,canAutoSync,
  backupTime:async (profile,options = {}) => (await findBackup(profile,options))?.modifiedTime ?? null,
  isConnected:() => credential?.expires > Date.now() || Boolean(credential?.refreshToken),
  // A profile's saved passwords: their own file beside the profile's backup, in the same
  // hidden app folder that only Nour Browser (your own OAuth client) can open.
  backupPasswords:(profile,list,options) => backup({...list,profile:'passwords\n'+profile},options),
  restorePasswords:async (profile,options = {}) => {
    const file = await findBackup('passwords\n'+profile,options);
    return file ? request(drive + '/files/' + encodeURIComponent(file.id) + '?alt=media',options) : null;
  }
};
