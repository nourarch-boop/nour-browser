const {existsSync} = require('node:fs');
const {spawn} = require('node:child_process');
const {mkdir,readdir,stat} = require('node:fs/promises');
const path = require('node:path');

function videoAddress(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return '';
    let id;
    if (url.hostname === 'youtu.be') id = url.pathname.split('/')[1];
    if (['www.youtube.com','youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(url.hostname)) {
      if (url.pathname === '/watch') id = url.searchParams.get('v');
      else if (/^\/(shorts|live|embed)\//.test(url.pathname)) id = url.pathname.split('/')[2];
    }
    return /^[\w-]{11}$/.test(id || '') ? 'https://www.youtube.com/watch?v=' + id : '';
  } catch {
    return '';
  }
}

function playlistAddress(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return '';
    if (!['www.youtube.com','youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(url.hostname)) return '';
    const list = url.searchParams.get('list') || '';
    if (!/^[A-Za-z0-9_-]{2,128}$/.test(list)) return '';
    const video = videoAddress(value);
    if (video) return video + '&list=' + encodeURIComponent(list);
    if (url.pathname === '/playlist') return 'https://www.youtube.com/playlist?list=' + encodeURIComponent(list);
    return '';
  } catch {
    return '';
  }
}

function videoIdFromAddress(value) {
  const normalized = videoAddress(value);
  return normalized ? normalized.slice(-11) : '';
}

async function existingVideoIds(rootDirectory) {
  const ids = new Set();
  async function scan(dir) {
    let entries;
    try { entries = await readdir(dir, {withFileTypes: true}); }
    catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await scan(full);
      } else if (entry.isFile() && !/\.(?:part|ytdl|temp)$/i.test(entry.name)) {
        const match = /\[([\w-]{11})\](?:\.[^.]+)+$/.exec(entry.name);
        if (match) ids.add(match[1]);
      }
    }
  }
  await scan(rootDirectory);
  return ids;
}

function dateDirectory(documents, date = new Date()) {
  const two = n => String(n).padStart(2,'0');
  return path.join(documents,'MYVIDEOS',date.getFullYear() + '.' + two(date.getMonth()+1) + '.' + two(date.getDate()) + ' VIDEOS');
}

// FFmpeg joins YouTube's separate picture and sound streams. yt-dlp finds it beside itself
// (tools\ffmpeg.exe, passed with --ffmpeg-location below) or on PATH.
function canMerge(executable) {
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (existsSync(path.join(path.dirname(executable),name))) return true;
  return (process.env.PATH || '').split(path.delimiter)
    .some(dir => dir.trim() && existsSync(path.join(dir.trim().replace(/^"|"$/g,''),name)));
}

// Which proxy yt-dlp must use, set by main.cjs: '' for the normal connection, an address when
// the VPN is on. It throws while web tabs are blocked, so nothing goes out then.
let currentProxy = () => '';
function useProxy(source) { currentProxy = source; }
// Passed in the environment, not on the command line, which other programs can list.
function environment() {
  const proxy = currentProxy();
  if (!proxy) return process.env;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:https?|all|no)_proxy$/i.test(name)));
  return {...env,HTTP_PROXY:proxy,HTTPS_PROXY:proxy,ALL_PROXY:proxy};
}

function run(executable, args, {signal, onLine, timeout, allowPlaylist = false} = {}) {
  return new Promise((resolve,reject) => {
    const env = environment();
    const timer = timeout ? AbortSignal.timeout(timeout) : undefined;
    const cancellation = signal && timer ? AbortSignal.any([signal,timer]) : signal || timer;
    const windows = process.platform === 'win32';
    const tools = path.dirname(executable);
    const node = path.join(tools,'node.exe');
    const ffmpeg = path.join(tools,'ffmpeg.exe');
    const options = [];
    if (windows && existsSync(ffmpeg)) options.push('--ffmpeg-location',tools);
    if (cancellation?.aborted) {reject(cancellation.reason);return;}
    const child = spawn(executable,[
      '--ignore-config',allowPlaylist ? '--yes-playlist' : '--no-playlist','--no-cache-dir','--socket-timeout','15',
      '--js-runtimes',windows && existsSync(node) ? 'node:' + node : 'node',
      ...options,...args
    ],{env,stdio:['ignore','pipe','pipe'],signal:windows ? undefined : cancellation,detached:!windows,windowsHide:true});
    const stopGroup = () => {
      if (!child.pid) return;
      if (windows) {
        const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows','System32','taskkill.exe');
        const kill = spawn(taskkill,['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});
        kill.on('error',() => child.kill());
        kill.on('exit',code => { if (code !== 0) child.kill(); });
      } else {
        try { process.kill(-child.pid,'SIGTERM'); } catch {}
      }
    };
    cancellation?.addEventListener('abort',stopGroup,{once:true});
    let buffered = '';
    let output = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data',chunk => {
      if (!onLine) { output += chunk; return; }
      const lines = (buffered + chunk).split(/\r?\n/);
      buffered = lines.pop();
      for (const line of lines) onLine(line);
    });
    child.stderr.setEncoding('utf8').on('data',chunk => { errors = (errors + chunk).slice(-8000); });
    child.on('error',reject);
    child.on('close',code => {
      cancellation?.removeEventListener('abort',stopGroup);
      if (cancellation?.aborted) {reject(cancellation.reason);return;}
      if (code === 0) {
        if (buffered) onLine?.(buffered);
        resolve(output);
      } else {
        const line = errors.split('\n').findLast(text => text.startsWith('ERROR:'));
        reject(new Error(line?.replace(/^ERROR:\s*(?:\[youtube\]\s*[\w-]+:\s*)?/,'') || 'The video downloader could not complete this request.'));
      }
    });
  });
}

async function inspectVideo(executable,url,{signal} = {}) {
  const info = JSON.parse(await run(executable,['--dump-single-json','--skip-download','--',url],{timeout:45_000,signal}));
  if (info.is_live) throw new Error('Choose a recorded video. This downloader does not record live streams.');
  const formats = (info.formats || []).filter(f => !f.has_drm && f.vcodec && f.vcodec !== 'none' && Number.isInteger(f.height));
  if (!formats.length) throw new Error('YouTube did not offer a downloadable video format.');
  return {title:info.title || 'YouTube video',...downloadableHeights(formats,canMerge(executable))};
}

// The resolutions that can really be saved: without FFmpeg only the files that already
// hold picture and sound together (usually just 360p), with a note on what FFmpeg adds.
function downloadableHeights(formats,merge) {
  const usable = merge ? formats : formats.filter(f => f.acodec && f.acodec !== 'none');
  const heights = [...new Set(usable.map(format => format.height))].sort((a,b) => b-a);
  const best = Math.max(...formats.map(format => format.height));
  if (!heights.length) {
    throw new Error('This video needs FFmpeg to download: put ffmpeg.exe in the tools folder beside yt-dlp.exe.');
  }
  const note = !merge && best > heights[0]
    ? 'Up to ' + best + 'p is available with FFmpeg (ffmpeg.exe in the tools folder beside yt-dlp.exe).'
    : '';
  return {heights,note};
}

async function listPlaylistVideos(executable, url, {maxItems = 20, signal} = {}) {
  const limit = Math.max(1, Math.min(20, Number(maxItems) || 20));
  const output = await run(executable, [
    '--flat-playlist', '--playlist-end', String(limit),
    '--print', '%(id)s\t%(title)s', '--skip-download', '--', url
  ], {timeout: 45_000, signal, allowPlaylist: true});
  const seen = new Set();
  const items = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [id, ...titleParts] = line.split('\t');
    if (!/^[\w-]{11}$/.test(id || '') || seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      url: 'https://www.youtube.com/watch?v=' + id,
      title: titleParts.join('\t').trim() || 'YouTube video'
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function saveVideo(executable,url,height,directory,{signal,onProgress,allowLowerHeight = false}) {
  if (!Number.isInteger(height) || height < 1 || height > 10000) throw new Error('Choose an available video resolution.');
  await mkdir(directory,{recursive:true});
  if (signal.aborted) throw signal.reason;
  let savedPath;
  // without FFmpeg yt-dlp stops with an error on any picture+sound pair, so only a single
  // ready-made file ("b") is asked for
  const formatSelector = !canMerge(executable)
    ? (allowLowerHeight ? `b[height<=${height}]/b` : `b[height=${height}]`)
    : allowLowerHeight
      ? `bv[height<=${height}]+ba/b[height<=${height}]/bv+ba/b`
      : `bv[height=${height}]+ba/b[height=${height}]`;
  await run(executable,[
    '--newline','--progress','--no-overwrites','--no-mtime','--windows-filenames',
    '--progress-template','download:nour-progress:%(progress.downloaded_bytes)s:%(progress.total_bytes,progress.total_bytes_estimate)s',
    '--print','after_move:nour-file:%(filepath)s','--no-simulate',
    '-f',formatSelector,
    '-P',directory,'-o','%(title).140B [%(id)s].%(ext)s','--',url
  ],{signal,onLine(line) {
    const progress = /^nour-progress:(\d+):(\d+|NA)$/.exec(line);
    if (progress) onProgress(Number(progress[1]),Number(progress[2]) || 0);
    if (line.startsWith('nour-file:')) savedPath = line.slice('nour-file:'.length);
  }});
  if (!savedPath || path.dirname(path.resolve(savedPath)) !== path.resolve(directory)) {
    throw new Error('The downloaded video could not be found.');
  }
  const file = await stat(savedPath);
  if (!file.isFile()) throw new Error('The downloaded video could not be found.');
  return {path:savedPath,total:file.size};
}

module.exports = {useProxy,videoAddress,playlistAddress,videoIdFromAddress,existingVideoIds,dateDirectory,inspectVideo,listPlaylistVideos,saveVideo,downloadableHeights,canMerge};
