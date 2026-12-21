(async () => {
  const status = document.querySelector('#status');
  const save = document.querySelector('#save');
  const form = document.querySelector('#video-form');
  const auto = document.querySelector('#auto-download');
  const playlistOption = document.querySelector('#playlist-option');
  const playlist = document.querySelector('#download-playlist');
  const stop = document.querySelector('#stop-auto');
  let timer;
  let starting = false;
  for (const id of ['cancel','close']) document.getElementById(id).onclick = () => window.videoDownload.request('close');
  window.addEventListener('keydown',event => {
    if (event.key === 'Escape') window.videoDownload.request('close');
  });
  function stopCountdown(message = '') {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    stop.hidden = true;
    status.textContent = message;
  }
  stop.onclick = () => stopCountdown('Automatic download cancelled for this video.');
  playlist.onchange = () => {
    stopCountdown();
    save.textContent = playlist.checked ? 'Download playlist' : 'Download';
  };
  auto.onchange = async () => {
    const enabled = auto.checked;
    if (!enabled) stopCountdown();
    auto.disabled = true;
    try {
      const result = await window.videoDownload.request('auto',enabled);
      if (!result.ok) throw new Error();
      status.textContent = enabled ? 'The next playlist videos will download in the background.' : '';
    } catch {
      auto.checked = !enabled;
      status.textContent = 'Could not save the auto-download setting.';
    } finally {
      if (!starting) auto.disabled = false;
    }
  };
  async function start() {
    if (starting) return;
    stopCountdown();
    starting = true;
    save.disabled = true;
    auto.disabled = true;
    playlist.disabled = true;
    if (playlist.checked) status.textContent = 'Loading playlist (up to 20 unique videos)…';
    try {
      const height = Number(new FormData(form).get('height'));
      const result = await window.videoDownload.request('start',{height,playlist:playlist.checked});
      if (result.ok) return;
      status.textContent = result.message;
    } catch {
      status.textContent = 'The download could not be started.';
    }
    starting = false;
    save.disabled = false;
    auto.disabled = false;
    playlist.disabled = false;
  }
  form.onsubmit = event => {event.preventDefault();void start();};
  document.querySelector('#resolution-picker').onchange = () => stopCountdown();

  const showPending = setTimeout(() => {status.textContent = 'Checking available resolutions…';},200);
  try {
    const result = await window.videoDownload.request('details');
    auto.checked = result.auto === true;
    auto.disabled = false;
    if (!result.ok) {
      status.textContent = result.message;
      return;
    }
    document.querySelector('#video-title').textContent = result.title;
    document.querySelector('#save-location').textContent = 'Save to ' + result.directory;
    const choices = document.querySelector('#choices');
    for (const [index,height] of result.heights.entries()) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'height';
      input.value = height;
      input.checked = index === 0;
      label.append(input,height + 'p');
      choices.append(label);
    }
    document.querySelector('#resolution-picker').hidden = false;
    if (result.hasPlaylist) playlistOption.hidden = false;
    status.textContent = result.note || '';
    save.disabled = false;
    if (auto.checked) {
      let remaining = 4;
      function showCountdown() {
        status.textContent = 'Downloading ' + result.heights[0] + 'p in ' + remaining + ' s…';
      }
      showCountdown();
      stop.hidden = false;
      timer = setInterval(() => {
        remaining--;
        if (remaining > 0) showCountdown();
        else void start();
      },1000);
    }
  } catch {
    status.textContent = 'The available resolutions could not be loaded.';
  } finally {
    clearTimeout(showPending);
  }
})();
