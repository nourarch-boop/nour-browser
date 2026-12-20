'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const Module=require('node:module');
const {setTimeout:delay,setImmediate:nextTurn}=require('node:timers/promises');
const origin='https://account.proton.me';
const primary=origin+'/vpn/downloads',alternate='https://account.protonvpn.com/downloads';
const fileContent=['[Interface]','PrivateKey = '+Buffer.alloc(32,4).toString('base64'),'Address = 10.4.0.2/32','DNS = 10.4.0.1',
  '[Peer]','# NL-FREE#1','PublicKey = '+Buffer.alloc(32,5).toString('base64'),'AllowedIPs = 0.0.0.0/0, ::/0','Endpoint = 192.0.2.44:51820'].join('\n');

function profileItem(overrides={}){
  return Object.assign(new EventEmitter(),{
    getInitiatorOrigin:()=>origin,getURL:()=> 'blob:'+origin+'/sample',
    getURLChain(){return [this.getURL()];},getTotalBytes:()=>fileContent.length,
    getFilename:()=> 'NL-FREE-1.conf',getReceivedBytes:()=>fileContent.length,
    setSavePath(target){this.path=target;},getSavePath(){return this.path;},cancel(){this.cancelled=true;}
  },overrides);
}
function fixture(t,load){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'nour-setup-test-'));
  const dir=path.join(root,'web-vpn');
  const visits=[];
  let panel,setup,handler,store,proxy,starts=0,encrypted,beforeRequest;
  class Window extends EventEmitter{
    constructor(options){
      super();
      this.webContents=Object.assign(new EventEmitter(),{mainFrame:{}, getURL:()=>this.url,setWindowOpenHandler(){},send(){}});
      this.options=options;
      if(options.webPreferences.session)setup=this;else panel=this;
    }
    show(){} focus(){} isMinimized(){return false;} removeMenu(){}
    isDestroyed(){return Boolean(this.closed);}
    destroy(){if(!this.closed){this.closed=true;this.emit('closed');}}
    async loadFile(file){this.webContents.mainFrame.url=pathToFileURL(file).href;this.emit('ready-to-show');}
    async loadURL(url){
      visits.push(url);
      beforeRequest({resourceType:'mainFrame',url},({cancel})=>{
        if(cancel)throw loadError('ERR_BLOCKED_BY_CLIENT');
      });
      this.url=url;this.webContents.mainFrame.url=url;
      if(load)await load(this,visits.length);
    }
  }
  const web={
    webRequest:{onBeforeRequest(){}},async setProxy(config){proxy=config;},async clearHostResolverCache(){},
    async closeAllConnections(){},async resolveProxy(){return 'PROXY '+new URL(proxy.proxyRules).host;}
  };
  const electron={
    app:Object.assign(new EventEmitter(),{getPath:()=>root}),BrowserWindow:Window,
    dialog:{async showOpenDialog(){
      const file=path.join(root,'NL-FREE-1.conf');
      fs.writeFileSync(file,fileContent);
      return {canceled:false,filePaths:[file]};
    }},
    ipcMain:{handle(name,fn){if(name==='vpn:request')handler=fn;}},
    session:{fromPartition(id,opts){
      assert(!id.startsWith('persist:'));assert.equal(opts.cache,false);
      return store=Object.assign(new EventEmitter(),{
        setPermissionRequestHandler(){},setPermissionCheckHandler(){},
        webRequest:{onBeforeRequest(_filter,listener){beforeRequest=listener;}},
        async clearStorageData(){this.cleared=true;}
      });
    }},
    safeStorage:{
      async isAsyncEncryptionAvailable(){return true;},
      async encryptStringAsync(s){encrypted=s;return Buffer.from('sealed');},
      async decryptStringAsync(b){assert.equal(b.toString(),'sealed');return {result:encrypted};}
    },
    net:{request(){
      const req=Object.assign(new EventEmitter(),{setHeader(){},abort(){},end(){queueMicrotask(()=>{
        const res=Object.assign(new EventEmitter(),{statusCode:200});req.emit('response',res);
        res.emit('data',Buffer.from('loc=NL\n'));res.emit('end');
      });}});return req;
    }}
  };
  function spawn(){
    starts++;
    const child=Object.assign(new EventEmitter(),{stdin:new EventEmitter(),stdout:new EventEmitter(),exitCode:null});
    child.stdin.write=()=>queueMicrotask(()=>child.stdout.emit('data',Buffer.from('48111\n')));
    child.stdin.end=()=>{child.exitCode=0;queueMicrotask(()=>child.emit('exit',0));};return child;
  }
  const orig=Module._load;
  t.mock.method(Module,'_load',function(name,...args){
    if(name==='electron')return electron;
    if(name==='node:child_process')return {spawn};
    return orig.call(this,name,...args);
  });
  const files=['../app/vpn.cjs','../app/proton-setup.cjs'].map(file=>require.resolve(file));
  for(const name of files)delete require.cache[name];
  const vpn=require(files[0]).installVPN({owner:()=>null,session:web,openTab:()=>assert.fail('Unexpected tab')});
  t.after(()=>{vpn.stop();fs.rmSync(root,{recursive:true,force:true});});
  vpn.show();
  const request=(kind,code)=>handler({sender:panel.webContents,senderFrame:panel.webContents.mainFrame},kind,code);
  return {
    vpn,dir,request,visits,store:()=>store,setup:()=>setup,starts:()=>starts,
    download(item,frame){
      let cancelled=false;
      store.emit('will-download',{preventDefault(){cancelled=true;}},item,setup.webContents,frame||setup.webContents.mainFrame);
      return cancelled;
    }
  };
}
async function settle(env){
  for(let i=0;i<150;i++){if(!env.vpn.state().busy)return;await delay(10);}
  assert.fail('Setup did not settle');
}
function loadError(code){
  const url=primary+'?token=private-test-value';
  return Object.assign(Error(code+' loading '+url),{code,url});
}
function assertOff(env){
  assert.equal(env.starts(),0);
  assert.equal(env.vpn.state().phase,'off');
  assert.deepEqual(env.vpn.state().countries,[]);
}
test('isolated Proton download is imported once, cleaned up, and verified before connection',async t=>{
  const env=fixture(t);
  await env.request('setup','NL');
  const w=env.setup();
  assert.deepEqual(env.visits,[primary]);
  assert.equal(w.options.webPreferences.preload,undefined);
  assert.equal(env.vpn.state().setup,'NL');
  await env.vpn.quickConnect();
  assert.equal(env.setup(),w);
  const i=profileItem();
  assert.equal(env.download(i),false);
  assert.equal(path.dirname(i.path),env.dir);
  assert.equal(env.download(profileItem()),true);
  fs.writeFileSync(i.path,fileContent);
  i.emit('done',{},'completed');
  await settle(env);
  assert.equal(env.starts(),1);
  assert.equal(env.vpn.state().phase,'connected');
  assert.equal(env.vpn.state().quick,'NL');
  assert.equal(env.store().cleared,true);
  assert(w.isDestroyed());
  assert.equal(fs.existsSync(i.path),false);
  assert.equal(fs.readFileSync(path.join(env.dir,'NL.wg'),'utf8'),'sealed');
  await env.request('disconnect');await env.request('setup','NL');
  assert.equal(env.vpn.state().setup,'');
  assert.equal(env.starts(),1);
});
for(const code of ['ERR_CONNECTION_RESET','ERR_NAME_NOT_RESOLVED','ERR_TIMED_OUT','ERR_CONNECTION_TIMED_OUT']){
  test('initial '+code+' retries once in the isolated setup window',async t=>{
    let firstWindow;
    const env=fixture(t,(win,attempt)=>{
      if(attempt===1){firstWindow=win;throw loadError(code);}
    });
    await env.request('setup','NL');
    await nextTurn();
    assert.deepEqual(env.visits,[primary,alternate]);
    assert.equal(env.vpn.state().setup,'NL');
    assert.equal(env.setup(),firstWindow);
    assert.equal(firstWindow.options.webPreferences.session,env.store());
    assertOff(env);
    const from=new URL(alternate).origin;
    const item=profileItem({getInitiatorOrigin:()=>from,getURL:()=> 'blob:'+from+'/sample'});
    assert.equal(env.download(item),false);
    fs.writeFileSync(item.path,fileContent);
    item.emit('done',{},'completed');
    await settle(env);
    assert.equal(env.starts(),1);
    assert.equal(env.vpn.state().phase,'connected');
  });
}
test('closing the setup window before a late network failure cancels retries',async t=>{
  let rejectLoad;
  const env=fixture(t,()=>new Promise((_resolve,reject)=>{rejectLoad=reject;}));
  await env.request('setup','NL');
  env.setup().destroy();
  rejectLoad(loadError('ERR_CONNECTION_RESET'));
  await nextTurn();
  assert.deepEqual(env.visits,[primary]);
  assert.equal(env.vpn.state().setup,'');
  assert.equal(env.store().cleared,true);
  assertOff(env);
});
test('a certificate error stops setup without trying another host',async t=>{
  const env=fixture(t,()=>{throw loadError('ERR_CERT_AUTHORITY_INVALID');});
  await env.request('setup','NL');
  await nextTurn();
  assert.deepEqual(env.visits,[primary]);
  assert.equal(env.vpn.state().setup,'');
  assert.match(env.vpn.state().notice,/ERR_CERT_AUTHORITY_INVALID/);
  assert.doesNotMatch(env.vpn.state().notice,/private-test-value|token=/);
  assertOff(env);
});
test('an unexpected error code cannot leak a URL into the VPN panel',async t=>{
  const env=fixture(t,()=>{throw loadError('ERR_FAILED https://other.example/?token=private-test-value');});
  await env.request('setup','NL');
  await nextTurn();
  assert.deepEqual(env.visits,[primary]);
  assert.equal(env.vpn.state().setup,'');
  assert.match(env.vpn.state().notice,/Advanced/i);
  assert.doesNotMatch(env.vpn.state().notice,/private-test-value|token=|https?:\/\//);
  assertOff(env);
});
test('a blocked main-frame redirect never opens a fallback page',async t=>{
  let blocked=false;
  const env=fixture(t,win=>{
    const url=origin+'.example.org/vpn/downloads';
    win.webContents.emit('will-redirect',{url,isMainFrame:true,preventDefault(){blocked=true;}},url,false,true);
    throw loadError('ERR_ABORTED');
  });
  await env.request('setup','NL');
  await nextTurn();
  assert.equal(blocked,true);
  assert.deepEqual(env.visits,[primary]);
  assert.equal(env.vpn.state().setup,'');
  assert.match(env.vpn.state().notice,/redirect/i);
  assertOff(env);
});
test('exhausted connection retries expose a safe error and point to Advanced manual import',async t=>{
  const env=fixture(t,(_win,attempt)=>{throw loadError(attempt===1?'ERR_CONNECTION_RESET':'ERR_NAME_NOT_RESOLVED');});
  await env.request('setup','NL');
  await nextTurn();
  assert.deepEqual(env.visits,[primary,alternate]);
  const {setup,notice}=env.vpn.state();
  assert.equal(setup,'');
  assert.equal(env.store().cleared,true);
  assert.match(notice,/ERR_NAME_NOT_RESOLVED/);
  assert.match(notice,/Advanced/i);
  assert.doesNotMatch(notice,/private-test-value|token=|https?:\/\//);
  assertOff(env);
  await env.request('import','NL');
  assert.deepEqual(env.vpn.state().countries,['NL']);
  assert.equal(env.starts(),0);
  assert.equal(fs.readFileSync(path.join(env.dir,'NL.wg'),'utf8'),'sealed');
});
test('reject unknown origin, misleading redirects, subframe, non-profile and oversize downloads',async t=>{
  const env=fixture(t);
  for(const [item,frame] of [
    [profileItem({getInitiatorOrigin:()=>origin+'.example.org'})],
    [profileItem({getURL:()=> 'blob:https://other.example/123'})],
    [profileItem({getURLChain:()=>[origin+'/abc','http://account.protonvpn.com/insecure']})],
    [profileItem(),{}],[profileItem({getFilename:()=> 'file.zip'})],[profileItem({getTotalBytes:()=>32769})]
  ]){
    await env.request('setup','NL');
    assert.equal(env.download(item,frame),true);
    assert.equal(env.vpn.state().setup,'');
    assert.equal(item.path,undefined);
    assert.equal(env.starts(),0);
  }
});
test('manual cancellation, wrong country, interruption and invalid download all leave VPN off',async t=>{
  const env=fixture(t);
  for(const result of ['closed','wrong','interrupted','bad']){
    await env.request('setup','NL');const i=profileItem();
    assert.equal(env.download(i),false);
    fs.writeFileSync(i.path,result==='wrong'?fileContent.replace('NL-FREE','JP-FREE'):result==='bad'?'invalid':fileContent);
    if(result==='closed')env.setup().destroy();
    i.emit('done',{},result==='interrupted'?'interrupted':'completed');
    await settle(env);
    assert.equal(env.vpn.state().phase,'off',result);
    assert.equal(env.starts(),0);
    assert.equal(fs.existsSync(i.path),false);
    assert.deepEqual(env.vpn.state().countries,[]);
    assert(!JSON.stringify(env.vpn.state()).includes('PrivateKey'));
  }
});
