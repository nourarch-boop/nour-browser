(async () => {
  const mode = await window.vault.request('describe');
  if (!mode.ok) return;
  const form = document.querySelector('#vault-form');
  const password = document.querySelector('#passphrase');
  const confirmation = document.querySelector('#confirmation');
  const status = document.querySelector('#status');
  const submit = document.querySelector('#submit');
  const close = () => window.vault.request('close');
  document.querySelector('#cancel').onclick = close;
  document.querySelector('#close').onclick = close;
  document.querySelector('#title').textContent = mode.save ? 'Save this sign-in?' : 'Saved passwords';
  document.querySelector('#description').textContent = mode.save
    ? mode.origin + (mode.username ? ' · ' + mode.username : '')
    : 'Unlock the vault for ' + mode.profile + '.';
  if (mode.save && mode.connected) {
    const notice = document.createElement('p');
    notice.textContent = 'An encrypted copy will also be saved to your connected Google Drive.';
    form.before(notice);
  }
  if (mode.create) {
    const instructions = document.createElement('p');
    instructions.textContent = 'Create a separate vault passphrase of at least 12 characters. You’ll need it to open passwords restored from Google Drive.';
    form.before(instructions);
    document.querySelector('#confirmation-label').hidden = false;
    confirmation.required = true;
    password.minLength = 12;
  }
  submit.textContent = mode.save ? 'Save password' : 'Unlock';
  form.onsubmit = async event => {
    event.preventDefault();
    if (mode.create && confirmation.value !== password.value) {
      status.textContent = 'The passphrases must match.';
      return;
    }
    submit.disabled = true;
    try {
      const result = await window.vault.request('submit',password.value);
      if (!result.ok) {
        status.textContent = result.message;
        return;
      }
      if (mode.save) {
        if (result.notice) {
          status.textContent = result.notice;
          password.disabled = true;
          confirmation.disabled = true;
          document.querySelector('#cancel').textContent = 'Close';
          submit.hidden = true;
          return;
        }
        await close();
        return;
      }
      password.value = '';
      form.hidden = true;
      const list = document.querySelector('#password-list');
      for (const record of result.records) {
        const row = document.createElement('li');
        row.textContent = record.origin + (record.username ? ' · ' + record.username : '');
        const reveal = document.createElement('button');
        reveal.textContent = 'Show password';
        const secret = document.createElement('span');
        reveal.onclick = async () => {
          if (secret.textContent) {
            secret.textContent = '';
            reveal.textContent = 'Show password';
            return;
          }
          const answer = await window.vault.request('reveal',record.index);
          if (answer.ok) {
            secret.textContent = answer.password;
            reveal.textContent = 'Hide password';
          }
        };
        row.append(reveal,secret);
        list.append(row);
      }
      if (!result.records.length) list.textContent = 'No passwords saved.';
      document.querySelector('#results').hidden = false;
    } finally {
      password.value = '';
      confirmation.value = '';
      submit.disabled = false;
    }
  };
  window.addEventListener('keydown',event => {
    if (event.key === 'Escape') close();
  });
})();
