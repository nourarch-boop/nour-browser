const {existsSync} = require('node:fs');
const {spawn} = require('node:child_process');
const {mkdir,stat} = require('node:fs/promises');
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

function dateDirectory(documents, date = new Date()) {
  const two = n => String(n).padStart(2,'0');
  return path.join(documents,'MYVIDEOS',date.getFullYear() + '.' + two(date.getMonth()+1) + '.' + two(date.getDate()) + ' VIDEOS');
}

function run(executable, args, {signal, onLine, timeout} = {}) {
  return new Promise((resolve,reject) => {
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
      '--ignore-config','--no-playlist','--no-cache-dir','--socket-timeout','15',
      '--js-runtimes',windows && existsSync(node) ? 'node:' + node : 'node',
      ...options,...args
    ],{stdio:['ignore','pipe','pipe'],signal:windows ? undefined : cancellation,detached:!windows,windowsHide:true});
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
  const heights = [...new Set(formats.map(format => format.height))].sort((a,b) => b-a);
  if (!heights.length) throw new Error('YouTube did not offer a downloadable video format.');
  return {title:info.title || 'YouTube video',heights};
}

async function saveVideo(executable,url,height,directory,{signal,onProgress}) {
  if (!Number.isInteger(height) || height < 1 || height > 10000) throw new Error('Choose an available video resolution.');
  await mkdir(directory,{recursive:true});
  if (signal.aborted) throw signal.reason;
  let savedPath;
  await run(executable,[
    '--newline','--progress','--no-overwrites','--no-mtime','--windows-filenames',
    '--progress-template','download:nour-progress:%(progress.downloaded_bytes)s:%(progress.total_bytes,progress.total_bytes_estimate)s',
    '--print','after_move:nour-file:%(filepath)s','--no-simulate',
    '-f',`bv[height=${height}]+ba/b[height=${height}]`,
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

module.exports = {videoAddress,dateDirectory,inspectVideo,saveVideo};
