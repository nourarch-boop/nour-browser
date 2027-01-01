(async () => {
  const request = action => window.microphone.request(action);
  const state = await request('describe');
  if (!state) return;
  const site = document.createElement('strong');
  site.textContent = state.site;
  document.querySelector('#detail').append(site,state.inside ? ', inside ' + state.inside + ', wants to listen.' : ' wants to listen.');
  for (const action of ['allow','block','dismiss']) {
    document.getElementById(action).addEventListener('click',() => request(action));
  }
  window.addEventListener('keydown',event => { if (event.key === 'Escape') request('dismiss'); });
  document.body.dataset.ready = 'true';
})();
