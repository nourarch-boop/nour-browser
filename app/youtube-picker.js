(async () => {
  const status = document.querySelector('#status');
  const save = document.querySelector('#save');
  const form = document.querySelector('#video-form');
  document.querySelector('#cancel').onclick = () => window.videoDownload.request('close');
  window.addEventListener('keydown',event => {
    if (event.key === 'Escape') window.videoDownload.request('close');
  });
  const showPending = setTimeout(() => {status.textContent = 'Checking available resolutions…';},200);
  try {
    const result = await window.videoDownload.request('details');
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
    status.textContent = '';
    save.disabled = false;
  } catch {
    status.textContent = 'The available resolutions could not be loaded.';
  } finally {
    clearTimeout(showPending);
  }
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const height = Number(new FormData(form).get('height'));
      const result = await window.videoDownload.request('start',height);
      if (result.ok) return;
      status.textContent = result.message;
    } catch {
      status.textContent = 'The download could not be started.';
    }
    save.disabled = false;
  };
})();
