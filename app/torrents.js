'use strict';
const api=window.nourTorrents;
const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value;};
const show=(id,on)=>{$(id).hidden=!on;};
const send=(name,value)=>api.request(name,value).catch(()=>notice('The browser could not complete this action.'));
let phase='empty', info=null, selected=new Set(), folder='', output='', last=null;
let rows=[], active=false, locked=false, confirmCancel=false;
const fmt=n=>n.toLocaleString('en-US');
function size(n) {
  if (!n) return '0 B';
  const k=Math.min(5, Math.floor(Math.log(n)/Math.log(1024)));
  return (n / 1024**k).toLocaleString('en-US',{maximumFractionDigits:k ? 1 : 0})+' '+['B','KB','MB','GB','TB','PB'][k];
}
function eta(seconds) {
  if (!isFinite(seconds) || seconds<1) return '';
  const m=Math.ceil(seconds/60);
  return (m>=60 ? Math.floor(m/60)+'h '+m%60+'m' : m>=2 ? m+' min' : Math.ceil(seconds)+' sec')+' left';
}
const labels={empty:'Add a file or magnet link',loading:'Reading torrent…',metadata:'Finding peers for the file list…',
  ready:'Choose files to download',starting:'Preparing download…',checking:'Checking files…',
  connecting:'Looking for peers…',downloading:'Downloading',paused:'Paused',complete:'Finishing…',
  done:'Download complete',cancelled:'Transfer cancelled',error:'Unable to continue'};
function notice(value=''){text('notice',value);show('notice',!!value);}
function state(value) {
  phase=value;
  active=['starting','connecting','checking','downloading','paused','complete'].includes(phase);
  locked=active || ['done','cancelled'].includes(phase);
  const loading=['loading','metadata'].includes(phase);
  text('status',labels[phase]);
  show('intro',!info && !loading);
  show('meta',!!info);
  show('list',!!info);
  show('again',active);
  show('open',!active && !loading);
  show('choose',!locked && !loading);
  show('all',!!info && !locked);
  text('saveHint',output?'Download folder':'Each torrent gets its own folder');
  text('folder',output || folder);
  $('folder').title=output || folder;
  text('secondary',active ? confirmCancel ? 'Keep downloading' : 'Cancel' : loading ? 'Cancel' :
       (phase==='done' || phase==='cancelled' || phase==='ready') ? 'New torrent' : 'Close');
  const action=active ? confirmCancel ? 'Stop download' : phase==='paused' ? 'Resume' : 'Pause' :
    locked && output ? 'Show in folder' : 'Start download';
  text('action',action);
  $('primary').querySelector('svg').hidden=action!=='Start download';
  $('primary').querySelector('svg').style.display=action==='Start download'?'':'none';
  $('primary').disabled=active ? ['starting','complete'].includes(phase) : locked ? !output : phase!=='ready' || !selectedSize();
  $('secondary').classList.toggle('danger',active && !confirmCancel);
  text('privacy',confirmCancel ? 'Stop this transfer? Partial files will stay in the download folder.' :
    active ? 'Closing this window keeps the transfer running. Reopen it from Downloads. Sharing stops at completion.' :
    phase==='done' ? 'Selected files verified. Sharing has stopped. Review files before opening them.' :
    phase==='cancelled' ? 'The transfer has stopped. Any partial files are still in the folder.' :
    'Fetching a magnet or downloading shares your IP with peers. Pieces may upload until your download finishes.');
}
function selectedSize(){
  return info?.files.reduce((sum,f)=>sum+(selected.has(f.index)?f.size:0),0)||0;
}
function rates(v={}) {
  text('ips',fmt(v.ips||0));
  text('peers',(v.peers||0)+' peer'+(v.peers===1?'':'s')+' · '+(v.seeds||0)+' seed'+(v.seeds===1?'':'s'));
  text('downRate',size(v.down)+'/s');text('upRate',size(v.up)+'/s');
}
function draw(p) {
  const cells=p?.cells||Array.from({length:48},()=>[0,1,false]);
  const count=cells.length;
  const columns=count<=48?count:Math.ceil(count/Math.ceil(count/48));
  $('map').style.setProperty('--cols',columns);
  const nodes=document.createDocumentFragment();
  cells.forEach(([have,total,busy],i)=>{
    const tile=document.createElement('span');
    tile.className='bit '+(!total?'skip':have===total?'done':have || busy?'busy':'');
    if(info && p) {
      const a=i*p.stride+1,b=Math.min(info.pieces,(i+1)*p.stride);
      tile.title=(a===b?'Piece '+fmt(a):'Pieces '+fmt(a)+'–'+fmt(b))+' · '+
        (total?fmt(have)+'/'+fmt(total)+' verified':'Skipped');
    }
    nodes.append(tile);
  });
  $('map').replaceChildren(nodes);
  text('pieces',p ? fmt(p.complete)+' / '+fmt(p.total) : '0 / 0');
  text('pieceNote',info ? fmt(info.pieces)+' pieces · '+size(info.pieceSize)+' per piece' : 'Open a torrent to see its pieces.');
}
$('map').onmouseover=e=>text('pieceHover',e.target.title||'');
$('map').onmouseleave=()=>text('pieceHover','');
function preview(){
  if (!info) return;
  const wanted=new Uint8Array(info.pieces);
  for(const f of info.files) if(selected.has(f.index) && f.size)
    wanted.fill(1,Math.floor(f.offset/info.pieceSize),Math.ceil((f.offset+f.size)/info.pieceSize));
  const stride=Math.ceil(wanted.length/240),cells=[];
  let total=0;
  for(let i=0;i<wanted.length;i+=stride) {
    const n=wanted.subarray(i,i+stride).reduce((a,b)=>a+b,0);
    cells.push([0,n,false]);total+=n;
  }
  draw({total,complete:0,cells,stride});
  const n=selected.size;
  text('fileTitle','Files · '+fmt(n)+' of '+fmt(info.files.length)+' selected');
  text('all',n===info.files.length?'Deselect all':'Select all');
  text('amount',size(selectedSize())+' selected');
  text('eta',info.private?'Private torrent':'');
  text('percent','0%');$('overall').value=0;
  $('primary').disabled=!selectedSize();
  for(const row of rows) {
    row.box.checked=selected.has(row.file.index);
    row.label.classList.toggle('off',!row.box.checked);
  }
}
function renderFiles(){
  const frag=document.createDocumentFragment();
  rows=info.files.map(file=>{
    const label=document.createElement('label');
    label.className='file';
    label.innerHTML='<input type="checkbox"><svg aria-hidden="true"><use href="#file"/></svg><span class="path" dir="auto"></span><progress value="0" max="100" hidden></progress><span class="pct" hidden></span><span class="bytes"></span>';
    label.querySelector('.path').textContent=file.path;
    label.title=file.path;
    label.querySelector('.bytes').textContent=size(file.size);
    const box=label.querySelector('input');
    box.checked=true;
    box.onchange=()=>{if (box.checked) selected.add(file.index);else selected.delete(file.index);preview();};
    frag.append(label);
    return {label,file,box,bar:label.querySelector('progress'),pct:label.querySelector('.pct')};
  });
  $('files').replaceChildren(frag);
  preview();
}
function update(v) {
  const pct=v.total ? Math.min(100,100*v.received/v.total):0;
  $('overall').value=pct;
  text('percent',Math.floor(pct)+'%');
  text('amount',size(v.received)+' of '+size(v.total));
  text('eta',v.down>0?eta((v.total-v.received)/v.down):'');
  draw(v.pieces);
  rates(v);
  rows.forEach((row,i)=>{
    if (!selected.has(row.file.index)) return;
    const percent=row.file.size ? Math.floor(100*v.progress[i]/row.file.size) : 100;
    row.bar.hidden=row.pct.hidden=false;
    row.bar.value=percent; row.pct.textContent=percent+'%';
  });
}
function clear(){
  info=null;output='';selected.clear();rows=[];confirmCancel=false;last=null;
  $('files').replaceChildren();rates();draw();notice();text('pieceHover','');
  $('uri').value='';$('fetch').disabled=true;
}
api.listen(event=>{
  switch(event.kind) {
    case 'notice':return notice(event.message);
    case 'folder':folder=event.folder;state(phase);return;
    case 'vpn':show('vpn-note',event.on);state(phase);return;
    case 'empty':clear();state('empty');return;
    case 'magnet':clear();state('empty');$('uri').value=event.link;$('fetch').disabled=false;$('fetch').focus();return;
    case 'loading':clear();state(event.magnet?'metadata':'loading');return;
    case 'metadata':rates(event);return;
    case 'error':clear();state('error');notice(event.message);return;
    case 'ready':
      clear();info=event.meta;selected=new Set(info.files.map(f=>f.index));text('name',info.name);$('name').title=info.name;
      state('ready');renderFiles();return;
    case 'starting':
      selected=new Set(event.selection);state('starting');
      rows.forEach(row=>{row.box.disabled=true;row.box.checked=selected.has(row.file.index);});
      return;
    case 'started':output=event.folder;state('starting');return;
    case 'update':last=event;state(event.phase);update(event);return;
    case 'done':confirmCancel=false;output=event.folder;state('done');rates();return;
    case 'cancelled':
      confirmCancel=false;
      if (!info) {clear();state('empty');return;}
      state('cancelled');rates();text('eta','');return;
  }
});
$('uri').oninput=()=>{$('fetch').disabled=!/^magnet:\?/i.test($('uri').value.trim());};
$('uri').onkeydown=e=>{if(e.key==='Enter') $('fetch').click();};
$('fetch').onclick=()=>send('magnet',$('uri').value.trim());
$('open').onclick=$('drop').onclick=()=>send('open');
$('choose').onclick=()=>send('folder');
$('again').onclick=()=>send('another');
$('all').onclick=()=>{selected=selected.size===info.files.length?new Set():new Set(info.files.map(f=>f.index));preview();};
$('secondary').onclick=()=>{
  if(active){confirmCancel=!confirmCancel;state(phase);}
  else if(phase==='loading'||phase==='metadata')send('cancel');
  else if(info)send('reset');
  else send('close');
};
$('primary').onclick=()=>{
  if (confirmCancel) send('cancel');
  else if (phase==='ready') { $('primary').disabled=true;send('start',[...selected]); }
  else if (active) send(phase==='paused'?'resume':'pause');
  else if(output) send('showFolder');
};
window.addEventListener('keydown',event=>{
  if(event.key==='Escape'){if(confirmCancel){confirmCancel=false;state(phase);}else send('close');}
  if(event.ctrlKey && event.key.toLowerCase()==='o'){event.preventDefault();$('open').click();}
});
window.addEventListener('dragover',e=>{e.preventDefault();if(!active)document.body.classList.add('over');});
window.addEventListener('dragleave',()=>document.body.classList.remove('over'));
window.addEventListener('drop',e=>{
  e.preventDefault();document.body.classList.remove('over');
  if(active)return;
  const file=e.dataTransfer.files[0];
  if (file && /\.torrent$/i.test(file.name)) api.drop(file);
  else notice('Drop a .torrent file to open it.');
});
clear();state('empty');send('ready');
