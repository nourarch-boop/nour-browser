'use strict';
const api=window.nourVPN;
const $=id=>document.getElementById(id);
const show=(id,yes)=>{$(id).hidden=!yes;};
const text=(id,value)=>{if($(id).textContent!==value)$(id).textContent=value;};
const regions=new Intl.DisplayNames(['en-GB'],{type:'region'});
const choices=['NL','US','JP','CA','CH','NO','PL','RO','SG','MX'];
const names=code=>code ? regions.of(code)||code : '';
const locationName=code=>(['NL','US','GB','AE'].includes(code)?'the ':'')+names(code);
let current={phase:'off',countries:[],selected:'',exit:'',setup:'',quick:''};
let chosen='', notice='', cacheKey='';

function places(){
  const q=$('filter').value.trim().toLowerCase();
  const key=JSON.stringify([q,chosen,current.countries,current.exit,current.setup]);
  if(cacheKey===key)return;
  cacheKey=key;
  const list=$('places'), y=list.scrollTop;
  list.replaceChildren();
  function group(label,codes){
    codes=codes.filter(code=>names(code).toLowerCase().includes(q)||code.toLowerCase().includes(q));
    if(!codes.length)return;
    const head=document.createElement('div');
    head.className='group n-tiny';head.textContent=label;list.append(head);
    for(const code of codes){
      const b=document.createElement('button');
      b.type='button';b.className='place';b.dataset.code=code;
      b.setAttribute('aria-pressed',String(code===chosen));
      b.disabled=Boolean(current.setup && current.setup!==code);
      const icon=document.createElement('span');
      icon.className='iso n-tiny';icon.textContent=code;icon.setAttribute('aria-hidden','true');
      const tag=document.createElement('small');
      tag.textContent=current.exit===code?'On':code===chosen?'\u2713':'';
      if(current.exit!==code)tag.setAttribute('aria-hidden','true');
      b.append(icon,document.createTextNode(names(code)),tag);
      b.onclick=()=>{
        chosen=code;
        $('advanced').open=false;
        render();
        list.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        document.querySelector('main').scrollTop=0;
      };
      list.append(b);
    }
  }
  group('Saved profiles',current.countries);
  group('Set up a country',choices.filter(c=>!current.countries.includes(c)));
  if(!list.children.length){const p=document.createElement('p');p.textContent='No matching country.';list.append(p);}
  list.scrollTop=y;
}

function render(){
  const {phase,exit,selected,countries,lastCheck,busy,setup,quick}=current;
  const ready=countries.includes(chosen), on=phase==='connected', locked=phase==='blocked', waiting=phase==='connecting';
  const connected=on && exit===chosen, configuring=Boolean(setup);
  const canSetup=!ready && phase==='off';
  document.body.dataset.phase=phase;
  $('filter').disabled=configuring;
  places();
  show('options',true);
  text('status',({off:'VPN off',connected:'VPN connected',blocked:'Web tabs blocked',connecting:'Connecting\u2026'})[phase]);
  text('hero-title',on?names(exit):locked?'Connection paused':waiting?names(selected):configuring?'Proton setup in progress':'Normal connection');
  const when=lastCheck?new Date(lastCheck).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'';
  text('hero-text',on?'Exit country verified at '+when+'. Reload open tabs to use the new location.':
    locked?'Retry your connection or turn off the VPN to browse directly.':
    waiting?'Checking the exit country before allowing web traffic.':
    configuring?'Your tabs still use your usual network. Close the Proton window to cancel setup.':
    quick?'Click the toolbar shield to connect to '+locationName(quick)+'.':'Your web tabs use your usual network.');
  text('name',names(chosen));
  $('options').querySelector('.row').hidden=connected;
  text('chip',connected?'Connected':waiting&&selected===chosen?'Connecting':ready?'Saved':configuring?'Setup open':'One-time setup');
  show('setup',canSetup);
  show('get',canSetup);
  text('country',locationName(chosen));
  text('setup-label',configuring?'Return to Proton VPN':'Set up with Proton VPN…');
  show('details',!canSetup);
  text('details',!ready?'Turn off the VPN before setting up a new country.':
    connected?'Nour checks the exit country through Cloudflare. If verification fails, web tabs are blocked.':
    'Nour verifies the exit country through Cloudflare before allowing web traffic.');
  show('connect',ready&&!connected&&!waiting&&!configuring);
  text('connect',locked&&selected===chosen?'Retry connection':(on?'Switch to ':'Connect to ')+locationName(chosen));
  show('off',phase!=='off');
  text('off',waiting?'Cancel and turn off VPN':'Turn VPN off');
  show('advanced',phase==='off'&&!configuring);
  text('importText',ready?'Replace profile from .conf file…':'Import .conf file…');
  show('remove',ready);
  for(const id of ['connect','remove','import'])$(id).disabled=Boolean(busy||configuring);
  $('get').disabled=Boolean(busy||!canSetup);
  $('guide').disabled=Boolean(busy||locked||waiting||configuring);
  show('alert',!!notice);text('alert',notice);
}
function update(s){
  if(!s)return;
  if(s.setup && s.setup!==current.setup){
    $('filter').value='';
    $('advanced').open=false;
  }
  if(s.setup)chosen=s.setup;
  else if(s.selected && s.selected!==current.selected)chosen=s.selected;
  else if(!chosen || (!choices.includes(chosen)&&!s.countries.includes(chosen))){
    chosen=s.selected||s.quick||s.countries[0]||'NL';
  }
  current=s;
  notice=s.notice||'';
  render();
}
function request(kind){
  api.request(kind,chosen).then(update).catch(()=>{
    notice='Could not complete the request. Try reopening the VPN window.';
    show('alert',true);text('alert',notice);
  });
}
for(const [id,kind] of Object.entries({get:'setup',guide:'instructions',import:'import',connect:'connect',off:'disconnect',remove:'remove'})){
  $(id).onclick=()=>request(kind);
}
$('filter').oninput=places;
$('close').onclick=()=>window.close();
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !(e.target===$('filter') && $('filter').value))window.close();
});
api.listen(update);
request('state');
