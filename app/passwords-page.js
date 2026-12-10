(async () => {
  const request = (action,value) => window.passwords.request(action,value);
  const first = await request('describe');
  if (!first.ok) return;
  if (first.mode === 'save') showSaveCard(first);
  else showManager(first);
  document.body.dataset.ready = 'true';

  function button(label, onClick, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    if (className) element.className = className;
    element.addEventListener('click', onClick);
    return element;
  }

  // the card under the toolbar after you sign in
  function showSaveCard(state) {
    document.body.className = 'save';
    document.querySelector('#save-card').hidden = false;
    document.querySelector('#title').textContent = state.update ? 'Update password?' : 'Save password?';
    const site = document.createElement('strong');
    site.textContent = state.site;
    document.querySelector('#detail').append(site,state.username ? ' · ' + state.username : '');
    document.querySelector('#save-note').textContent = state.cloud
      ? 'Kept with your profile and backed up to Google Drive.'
      : 'Kept with your profile on this PC.';
    document.querySelector('#save').textContent = state.update ? 'Update' : 'Save';
    document.querySelector('#never').hidden = state.update;
    const status = document.querySelector('#save-status');
    const buttons = [...document.querySelectorAll('#save-card button')];
    for (const action of ['save','never','dismiss']) {
      document.getElementById(action).addEventListener('click', async () => {
        for (const item of buttons) item.disabled = true;
        const result = await request(action);
        if (result.ok) return;
        status.textContent = result.message || 'Something went wrong. Try again.';
        for (const item of buttons) item.disabled = false;
      });
    }
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') request('dismiss');
    });
  }

  // Account → Saved passwords
  function showManager(state) {
    document.body.className = 'list';
    document.querySelector('#manager').hidden = false;
    const status = document.querySelector('#status');
    const list = document.querySelector('#password-list');
    const neverList = document.querySelector('#never-list');
    function render(current) {
      document.querySelector('#where').textContent = (current.profile ? 'Profile: ' + current.profile + ' · ' : '')
        + (current.cloud ? 'Kept on this PC and backed up to Google Drive with this profile.'
          : 'Kept on this PC with this profile. Connect Google Drive in Account to back them up.');
      document.querySelector('#old-vault').hidden = !current.oldVault;
      status.textContent = current.message || '';
      list.replaceChildren();
      for (const record of current.records) {
        const row = document.createElement('li');
        const who = document.createElement('span');
        who.className = 'who';
        const site = document.createElement('span');
        site.className = 'site';
        site.textContent = record.site;
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = ' · ' + (record.username || '(no username)');
        who.append(site,name);
        const secret = document.createElement('span');
        secret.className = 'secret';
        secret.hidden = true;
        const show = button('Show', async () => {
          if (!secret.hidden) {
            secret.hidden = true;
            secret.textContent = '';
            show.textContent = 'Show';
            return;
          }
          const answer = await request('reveal',record.index);
          if (!answer.ok) return;
          secret.textContent = answer.password;
          secret.hidden = false;
          show.textContent = 'Hide';
        },'show');
        const copy = button('Copy', async () => {
          const answer = await request('copy',record.index);
          status.textContent = answer.ok ? 'Password for ' + record.site + ' copied.' : 'The password could not be copied.';
        },'copy');
        const remove = button('Remove', async () => {
          const answer = await request('remove',record.index);
          if (answer.ok) render(answer);
          else status.textContent = answer.message || 'The password could not be removed.';
        },'remove');
        row.append(who,show,copy,remove,secret);
        list.append(row);
      }
      document.querySelector('#empty').hidden = current.records.length > 0;
      neverList.replaceChildren();
      for (const item of current.never) {
        const row = document.createElement('li');
        const who = document.createElement('span');
        who.className = 'who';
        who.textContent = item.site;
        row.append(who,button('Allow saving', async () => {
          const answer = await request('allow',item.index);
          if (answer.ok) render(answer);
        }));
        neverList.append(row);
      }
      document.querySelector('#never-section').hidden = current.never.length === 0;
    }
    document.querySelector('#old-form').addEventListener('submit', async event => {
      event.preventDefault();
      const input = document.querySelector('#old-passphrase');
      const submit = event.target.querySelector('button');
      submit.disabled = true;
      status.textContent = 'Moving…';
      try {
        const answer = await request('move-old',input.value);
        if (answer.ok) render(answer);
        else status.textContent = answer.message || 'The passwords could not be moved.';
      } finally {
        input.value = '';
        submit.disabled = false;
      }
    });
    document.querySelector('#close').addEventListener('click', () => request('close'));
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') request('close');
    });
    render(state);
  }
})();
