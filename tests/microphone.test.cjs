// node --test tests/microphone.test.cjs
const assert = require('node:assert/strict');
const {mkdtempSync,readFileSync,writeFileSync} = require('node:fs');
const Module = require('node:module');
const {tmpdir} = require('node:os');
const path = require('node:path');
const test = require('node:test');
const load = Module._load;
Module._load = (name,...rest) => name === 'electron' ? {ipcMain:{handle(){}},WebContentsView:class{}} : load(name,...rest);
const {installMicrophone,secureOrigin} = require('../app/microphone.cjs');
const folder = () => mkdtempSync(path.join(tmpdir(),'nour-mic-'));
const site = 'https://chat.example';
const page = (url = site + '/room') => ({getURL:() => url,isDestroyed:() => false,reloads:0,reload() { this.reloads++; }});
const install = where => installMicrophone({folder:where,owner:() => null,activeContents:() => null,preferences:{}});
const ask = (microphone,contents,details) => {
  let answer;
  microphone.request(contents,{securityOrigin:site,mediaTypes:['audio'],...details},value => { answer = value; });
  return answer;
};

test('only secure pages may ask',() => {
  assert.equal(secureOrigin('https://a.example/x'),'https://a.example');
  assert.equal(secureOrigin('http://localhost:3000/'),'http://localhost:3000');
  for (const address of ['http://a.example/','file:///home/x.html','about:blank','data:text/html,x','']) assert.equal(secureOrigin(address),'');
});
test('the right-click choice is kept, and decides',() => {
  const where = folder(), microphone = install(where), contents = page();
  const option = label => microphone.menu(contents)[0].submenu.find(item => item.label === label);
  assert.equal(option('Ask').checked,true);
  assert.equal(ask(microphone,contents),false); // a page that isn't in front
  option('Allow').click();
  assert.equal(option('Allow').checked,true);
  assert.equal(ask(microphone,contents),true);
  assert.equal(ask(install(where),contents),true); // after a restart
  assert.equal(ask(microphone,page('https://other.example/')),false); // not inside another site
  for (const mediaTypes of [['video'],['audio','video'],[],undefined]) assert.equal(ask(microphone,contents,{mediaTypes}),false);
  option('Block').click();
  assert.equal(contents.reloads,1);
  assert.equal(ask(microphone,contents),false);
  option('Ask').click();
  assert.deepEqual(JSON.parse(readFileSync(path.join(where,'microphone.json'),'utf8')),{});
});
test('device names stay hidden until the site is allowed',() => {
  const microphone = install(folder()), contents = page();
  const mayAsk = {mediaType:'audio',embeddingOrigin:site + '/'}, list = {mediaType:'audio',securityOrigin:site + '/'};
  assert.equal(microphone.check(contents,site,mayAsk),true);
  assert.equal(microphone.check(contents,site,list),false);
  assert.equal(microphone.check(contents,site,{...mayAsk,mediaType:'video'}),false);
  microphone.menu(contents)[0].submenu[1].click();
  assert.equal(microphone.check(contents,site,list),true);
  microphone.menu(contents)[0].submenu[2].click();
  assert.equal(microphone.check(contents,site,mayAsk),false);
});
test('a damaged file means asking again',() => {
  const where = folder();
  writeFileSync(path.join(where,'microphone.json'),'{broken');
  assert.equal(install(where).menu(page())[0].submenu[0].checked,true);
});
