'use strict';
const {app, BrowserWindow, dialog, ipcMain, nativeTheme, net, safeStorage} = require('electron');
const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {fileURLToPath}=require('node:url');
const {isIPv4}=require('node:net');
const path=require('node:path');
const fs=require('node:fs');
const fsp=fs.promises;
const {openProtonSetup,clearPending}=require('./proton-setup.cjs');

const page=path.join(__dirname,'vpn.html');
const exe=path.join(__dirname,'tools','nour-wireguard.exe');
const probe='https://www.cloudflare.com/cdn-cgi/trace';
const validCode=code=>typeof code==='string' && /^[A-Z]{2}$/.test(code);
const validKey=value=>typeof value==='string' && /^[A-Za-z0-9+/]{43}=$/.test(value) &&
    Buffer.from(value,'base64').length===32 && !Buffer.from(value,'base64').equals(Buffer.alloc(32));

function parseProfile(text){
  if (text.length>32768 || text.includes('\0')) throw Error('Invalid configuration file.');
  const values={interface:new Map(),peer:new Map()};
  let section;
  const seen=new Set();
  for(const raw of text.split(/\r?\n/)){
    const line=raw.split('#')[0].split(';')[0].trim();
    if(!line) continue;
    if(/^\[(Interface|Peer)\]$/i.test(line)){
      const name=line.slice(1,-1).toLowerCase();
      if(seen.has(name))throw Error('Import a configuration with one interface and one server.');
      seen.add(name);section=values[name];continue;
    }
    const at=line.indexOf('=');
    if(!section || at<1)throw Error('Select a WireGuard configuration file.');
    const k=line.slice(0,at).trim().toLowerCase(), val=line.slice(at+1).trim();
    if(!['privatekey','publickey','presharedkey','endpoint','address','dns','allowedips','mtu','persistentkeepalive','listenport'].includes(k))
      throw Error('Unsupported configuration directive. Use a standard WireGuard profile without scripts.');
    if(section.has(k) && !['address','dns','allowedips'].includes(k))throw Error('Duplicate setting in this configuration.');
    section.set(k,section.has(k)?section.get(k)+','+val:val);
  }
  const field=(s,k)=>(s.get(k)||'').split(',').map(x=>x.trim());
  const Private=values.interface.get('privatekey'),Public=values.peer.get('publickey'),Psk=values.peer.get('presharedkey')||'';
  const Address=field(values.interface,'address').map(x=>x.split('/')[0]).find(isIPv4);
  const DNS=field(values.interface,'dns').find(isIPv4);
  const Endpoint=values.peer.get('endpoint')||'';
  const address=Endpoint.split(':')[0],port=Number(Endpoint.split(':')[1]);
  if(!validKey(Private)||!validKey(Public)||(Psk&&!validKey(Psk)))throw Error('The file is missing valid WireGuard keys.');
  if(!Address || !DNS || !field(values.peer,'allowedips').includes('0.0.0.0/0'))
    throw Error('Use a full IPv4 WireGuard profile with a VPN DNS address.');
  if(!isIPv4(address)||!/^(\d+\.){3}\d+:\d{1,5}$/.test(Endpoint)||port<1||port>65535||
     /^(0\.|10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address)||Number(address.split('.')[0])>223)
    throw Error('Use a WireGuard profile with a public IPv4 server endpoint.');
  return {Private,Public,Psk,Address,DNS,Endpoint};
}

function installVPN({session,owner,openTab,onChange}){
  const dir=path.join(app.getPath('userData'),'web-vpn');
  const preference=path.join(dir,'active.json');
  const recent=path.join(dir,'quick.json');
  const file=code=>path.join(dir,code+'.wg');
  let panel, processRef, selected='', exit='', phase='off', notice='', timer, lastCheck=0;
  let serial=0, busy=false, gate=false, probing=false, ending=false;
  let setup, lastVerified='';
  const waiting=new Set();
  try { clearPending(dir); } catch { notice='Could not clear an unfinished setup. Check your profile folder.'; }
  try { lastVerified=JSON.parse(fs.readFileSync(recent,'utf8')).code; } catch {}
  const countries=()=>{
    try {return fs.readdirSync(dir).filter(x=>/^[A-Z]{2}\.wg$/.test(x)).map(x=>x.slice(0,2));}
    catch {return [];}
  };
  function state(){
    const saved=countries();
    const quick=saved.includes(lastVerified)?lastVerified:saved.length===1?saved[0]:'';
    return {countries:saved,selected,exit,phase,notice,lastCheck,busy,setup:setup?.code||'',quick};
  }
  function publish(){
    const current=state();
    if(phase!=='connecting'){
      for(const resolve of waiting)resolve(!gate);
      waiting.clear();
    }
    onChange?.(phase);
    if(panel && !panel.isDestroyed())panel.webContents.send('vpn:state',current);
    const host=owner();
    if(host && !host.isDestroyed())host.webContents.send('browser:vpn',
      {phase,selected,exit,quick:current.quick,setup:current.setup});
  }
  async function writeSecure(target,bytes){
    await fsp.mkdir(dir,{recursive:true});
    const pending=target+'.'+randomBytes(8).toString('hex');
    try {
      await fsp.writeFile(pending,bytes,{flag:'wx',mode:0o600});
      await fsp.rename(pending,target);
    } finally { await fsp.rm(pending,{force:true}).catch(()=>{}); }
  }
  async function importFile(code){
    if(!validCode(code))return;
    if(code===selected && phase!=='off')throw Error('Disconnect before replacing this active profile.');
    const result=await dialog.showOpenDialog(panel,{title:'Choose a WireGuard file for '+code,
      defaultPath:app.getPath('downloads'),filters:[{name:'WireGuard profile',extensions:['conf']}],properties:['openFile']});
    if(result.canceled || !result.filePaths.length)return;
    const f=result.filePaths[0];
    if(!path.isAbsolute(f)||!f.toLowerCase().endsWith('.conf')||f.startsWith('\\\\'))throw Error('Choose a local .conf file.');
    const stat=await fsp.lstat(f);
    if(!stat.isFile()||stat.size>32768)throw Error('Select a standard WireGuard profile under 32 KB.');
    const text=await fsp.readFile(f,'utf8');
    if(fs.existsSync(file(code))){
      const choice=await dialog.showMessageBox(panel,{type:'question',message:'Replace the existing '+code+' profile?',
        buttons:['Keep current','Replace'],defaultId:0,cancelId:0});
      if(choice.response!==1)return;
    }
    await saveProfile(code,path.basename(f),text);
    notice='Profile saved for '+code+'. You can connect now.';
  }
  async function saveProfile(code,name,text){
    const parsed=parseProfile(text);
    const hints=(name+'\n'+text).matchAll(/\b([A-Z]{2})[-_ ]FREE(?:[-_#]|\d|\b)/gi);
    for(const match of hints){
      const hint=match[1].toUpperCase();
      if(hint!==code)throw Error('This profile appears to be for '+hint+'. Choose the same country in Nour and Proton.');
    }
    try {
      if(!await safeStorage.isAsyncEncryptionAvailable())throw Error();
      const sealed=await safeStorage.encryptStringAsync(JSON.stringify(parsed));
      await writeSecure(file(code),sealed);
    } catch { throw Error('Windows could not securely save this profile. Check your account and free disk space.'); }
  }
  function beginSetup(code){
    if(!validCode(code) || phase!=='off' || gate)throw Error('Turn off the VPN before setting up another country.');
    if(countries().includes(code))throw Error('This country already has a profile. Use Connect or Advanced.');
    setup=openProtonSetup({code,dir,parent:owner(),onFinish:(error,profile)=>{
      setup=undefined;
      if(ending)return;
      show();
      if(!profile){notice=error || 'Setup cancelled. No VPN connection was started.';publish();return;}
      busy=true;notice='Saving the profile and connecting…';publish();
      void (async()=>{
        try {
          if (countries().includes(code))throw Error('A saved profile already exists. No changes made.');
          await saveProfile(code,profile.name,profile.text);
          if(!ending)await connect(code);
        } catch(e){notice=e.code?'Setup failed. Please try again.':e.message;}
        finally{busy=false;if(!ending)publish();}
      })();
    }});
  }

  // Only the session for remote web content is gated. No system proxy, routing
  // table, browser-profile sync, or torrent session is used to carry the tunnel.
  session.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,reply)=>{
    const remote=/^(https?|wss?|ftp):/i.test(details.url);
    const check=probing && details.url===probe;
    reply({cancel:Boolean(remote && gate && !check)});
  });
  const fixed=port=>({mode:'fixed_servers',proxyRules:'http://127.0.0.1:'+port,proxyBypassRules:'<-loopback>'});
  async function route(config){
    await session.setProxy(config);
    await session.closeAllConnections();
    await session.clearHostResolverCache();
  }
  function login(info,callback){
    if(!processRef || !info?.isProxy || info.host!=='127.0.0.1' || Number(info.port)!==processRef.port) return false;
    callback('nour',processRef.token);
    return true;
  }
  // Resolves once a connection attempt has ended: true if web traffic may go out.
  function settled(){
    if(phase!=='connecting')return Promise.resolve(!gate);
    return new Promise(resolve=>waiting.add(resolve));
  }
  // The video downloader is a separate program, so it is told to follow the web tabs:
  // through the tunnel when the VPN is on, and nowhere while web tabs are blocked.
  function toolProxy(){
    if(phase==='off')return '';
    if(phase!=='connected' || gate || !processRef?.port)
      throw Error('Web traffic is blocked. Reconnect or turn off the VPN, then try again.');
    return 'http://nour:'+processRef.token+'@127.0.0.1:'+processRef.port;
  }
  app.on('login',(event,contents,details,info,cb)=>{
    if(contents && contents.session!==session)return;
    if(info?.isProxy && processRef && info.host==='127.0.0.1' && Number(info.port)===processRef.port){
      event.preventDefault();
      login(info,cb);
    }
  });
  function terminate(){
    clearTimeout(timer);
    const ref=processRef;
    processRef=null;
    if(!ref)return;
    ref.child.stdin.end();
    const killer=setTimeout(()=>{if(ref.child.exitCode===null)ref.child.kill();},2500);
    killer.unref();ref.child.once('exit',()=>clearTimeout(killer));
  }
  async function block(message){
    if(ending)return;
    gate=true;probing=false;serial++;
    terminate();
    phase='blocked';exit='';notice=message;publish();
    try{await route(fixed(1));}catch{}
  }
  async function startEngine(config){
    const token=randomBytes(32).toString('hex');
    const child=spawn(exe,[],{windowsHide:true,stdio:['pipe','pipe','ignore'],cwd:path.dirname(exe)});
    const ref={child,token,port:0};
    processRef=ref;
    await new Promise((resolve,reject)=>{
      const error=()=>reject(Error('The WireGuard helper did not start.'));
      const t=setTimeout(error,9000);t.unref();
      child.on('error',error);
      child.stdin.on('error',error);
      child.once('exit',()=>{
        clearTimeout(t);error();
        if(processRef===ref && !ending) void block('The VPN process stopped. Web tabs are blocked.');
      });
      let line='';
      child.stdout.on('data',chunk=>{
        line+=chunk.toString('ascii');
        if(!line.includes('\n') || ref.port)return;
        clearTimeout(t);
        const port=Number(line.trim());
        if(!Number.isInteger(port)||port<1024||port>65535)return error();
        ref.port=port;resolve();
      });
      child.stdin.write(JSON.stringify({...config,Token:token})+'\n');
    });
    return ref;
  }
  async function check(ref){
    const rule=await session.resolveProxy(probe);
    if(processRef!==ref || rule!=='PROXY 127.0.0.1:'+ref.port)throw Error('The tab route could not be confirmed.');
    probing=true;
    try{
      return await new Promise((resolve,reject)=>{
        const req=net.request({url:probe,session,redirect:'error',useSessionCookies:false,cache:'no-store'});
        let response='';
        const timeout=setTimeout(()=>{reject(Error('The VPN server did not respond.'));req.abort();},22000);
        const fail=()=>{clearTimeout(timeout);reject(Error('The secure country check failed.'));};
        req.on('login',(info,callback)=>{if(!login(info,callback))callback();});
        req.on('error',fail);
        req.on('response',res=>{
          if(res.statusCode!==200){fail();req.abort();return;}
          res.on('error',fail);
          res.on('data',chunk=>{response+=chunk.toString('utf8');if(response.length>8192){fail();req.abort();}});
          res.on('end',()=>{
            clearTimeout(timeout);
            const code=response.match(/^loc=([A-Z]{2})\s*$/m)?.[1];
            if(!validCode(code))return fail();
            resolve(code);
          });
        });
        req.setHeader('Cache-Control','no-cache, no-store');
        req.end();
      });
    }finally{probing=false;}
  }
  function schedule(ref,generation){
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      if(ref!==processRef||generation!==serial||ending)return;
      try{
        const code=await check(ref);
        if(generation!==serial||processRef!==ref)return;
        if(code!==selected)throw Error('Location changed');
        lastCheck=Date.now();publish();schedule(ref,generation);
      }catch{
        if(generation===serial&&processRef===ref)await block('The VPN could not be verified. Web tabs are blocked.');
      }
    },180000);
    timer.unref();
  }
  async function connect(code){
    if(!validCode(code)||!countries().includes(code))throw Error('Import a profile for this country first.');
    const generation=++serial;
    selected=code;exit='';lastCheck=0;gate=true;phase='connecting';notice='';publish();
    terminate();
    try{
      await route(fixed(1));
      if(generation!==serial||ending)return;
      await writeSecure(preference,JSON.stringify({code}));
      const encrypted=await fsp.readFile(file(code));
      const decoded=await safeStorage.decryptStringAsync(encrypted);
      const conf=JSON.parse(decoded.result);
      if(generation!==serial||ending)return;
      const ref=await startEngine(conf);
      if(generation!==serial||ending)return;
      await route(fixed(ref.port));
      if(generation!==serial||ending||processRef!==ref)return;
      const verified=await check(ref);
      if(generation!==serial || ending || processRef!==ref)return;
      if(verified!==code){
        await block('The exit reported '+verified+' instead of '+code+'. Choose the matching profile or another server.');
        return;
      }
      lastVerified=verified;
      await writeSecure(recent,JSON.stringify({code:verified})).catch(()=>{});
      if(generation!==serial || ending || processRef!==ref)return;
      gate=false;phase='connected';exit=verified;lastCheck=Date.now();
      notice='';schedule(ref,generation);publish();
    }catch{
      if(generation===serial && !ending)await block('No verified connection. Check the profile or try another server. Web tabs are blocked.');
    }
  }
  async function disconnect(){
    ++serial;gate=true;probing=false;terminate();
    try{
      await route({mode:'system'});
      await fsp.rm(preference,{force:true});
      phase='off';selected='';exit='';notice='';lastCheck=0;gate=false;
    }catch{await block('Could not restore the normal web connection. Please retry.');}
    publish();
  }
  async function quickConnect(){
    if(ending)return;
    if(setup){setup.focus();return;}
    const {quick}=state();
    if(busy || phase!=='off' || !quick){ show(); return; }
    busy=true;
    try { await connect(quick); }
    catch { notice='The saved profile is unavailable. Select a country to continue.'; }
    finally {
      busy=false;
      if(!ending){publish();if(phase==='blocked'||notice)show();}
    }
  }
  async function restore(){
    if(!fs.existsSync(preference))return;
    gate=true;phase='connecting';
    try {
      await route(fixed(1));
      const saved=JSON.parse(await fsp.readFile(preference,'utf8'));
      if(!validCode(saved?.code)||!countries().includes(saved.code))throw Error();
      busy=true;
      void connect(saved.code).finally(()=>{busy=false;publish();});
    } catch {await block('The saved VPN is unavailable. Reconnect or turn off the VPN.');}
  }
  function show(){
    if(panel && !panel.isDestroyed()){
      if(panel.isMinimized())panel.restore();
      panel.show();panel.focus();publish();return;
    }
    panel=new BrowserWindow({title:'VPN · Nour Browser',width:780,height:690,minWidth:640,minHeight:560,
      useContentSize:true,backgroundColor:nativeTheme?.shouldUseDarkColors?'#323232':'#ffffff',show:false,titleBarStyle:'hidden',
      icon:path.join(__dirname,'nour-browser.png'),webPreferences:{
        sandbox:true,nodeIntegration:false,contextIsolation:true,
        preload:path.join(__dirname,'vpn-preload.cjs')}});
    const win=panel;
    win.removeMenu();
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.once('closed',()=>{if(panel===win)panel=null;});
    win.once('ready-to-show',()=>{if(!win.isDestroyed()){win.show();win.focus();}});
    win.loadFile(page).catch(()=>{if(!win.isDestroyed())win.destroy();});
  }
  ipcMain.handle('vpn:request',async (event,kind,value)=>{
    if(!panel || event.sender!==panel.webContents || event.senderFrame!==panel.webContents.mainFrame ||
        fileURLToPath(event.senderFrame.url)!==page)return;
    if(kind==='state')return state();
    if(setup){if(kind==='setup')setup.focus();return state();}
    if(kind==='disconnect' && phase!=='off'){
      busy=true;
      try{await disconnect();}finally{busy=false;publish();}
      return state();
    }
    if(busy)return state();
    busy=true;notice='';publish();
    try{
      if(kind==='connect')await connect(value);
      if(kind==='import')await importFile(value);
      if(kind==='remove' && validCode(value) && value!==selected){
        const confirm=await dialog.showMessageBox(panel,{type:'question',title:'Remove VPN profile',
          message:'Remove the saved profile for '+value+'?',detail:'Your original file and your Proton account will stay unchanged.',
          buttons:['Cancel','Remove'],defaultId:0,cancelId:0});
        if(confirm.response===1){
          await fsp.rm(file(value),{force:true});
          if(value===lastVerified){lastVerified='';await fsp.rm(recent,{force:true});}
        }
      }
      if(kind==='setup')beginSetup(value);
      if(kind==='instructions'){
        if(gate)throw Error('Reconnect or turn off the VPN to open a setup page.');
        openTab('https://protonvpn.com/support/wireguard-configurations');
        panel.hide();
        owner()?.focus();
      }
    }catch(e){
      notice=e.code?'The local profile could not be accessed. Choose another file.':e.message;
    }finally{busy=false;publish();}
    return state();
  });
  function stop(){
    ending=true;gate=true;serial++;terminate();
    setup?.close();
    if(panel&&!panel.isDestroyed())panel.destroy();
  }
  return {show,quickConnect,restore,publish,stop,state,login,settled,toolProxy,isOn:()=>phase!=='off'};
}
module.exports={installVPN,parseProfile};
