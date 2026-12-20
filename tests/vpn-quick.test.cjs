'use strict';
// Run with node --test tests/vpn-quick.test.cjs. No Electron, provider or network needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {setTimeout: delay} = require('node:timers/promises');
const Module = require('node:module');

async function waitFor(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for VPN state');
}

function fixture(t, countries = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nour-quick-test-'));
  const dir = path.join(root, 'web-vpn');
  const save = code => {
    fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(path.join(dir, code + '.wg'), 'sealed:' + code);
  };
  countries.forEach(save);
  const env = {opens:0, reads:[], starts:0, stops:0, replies:[], save};
  let panel, rpc, filter, proxy;
  const session = Object.assign(new EventEmitter(), {
    webRequest:{onBeforeRequest(_filter, handler) { filter = handler; }},
    async setProxy(config) { proxy = config; },
    async closeAllConnections() {},
    async clearHostResolverCache() {},
    async resolveProxy() {
      return proxy.mode === 'system' ? 'DIRECT' : 'PROXY ' + new URL(proxy.proxyRules).host;
    }
  });
  const app = Object.assign(new EventEmitter(), {getPath:() => root});
  class BrowserWindow extends EventEmitter {
    constructor() {
      super();
      panel = this;
      this.webContents = Object.assign(new EventEmitter(), {send() {}, setWindowOpenHandler() {}});
    }
    async loadFile(filename) {
      this.webContents.mainFrame = {url:pathToFileURL(filename).href};
      this.emit('ready-to-show');
    }
    show() { env.opens++; }
    removeMenu() {}
    focus() {}
    isMinimized() { return false; }
    isDestroyed() { return false; }
    destroy() { this.emit('closed'); }
  }
  const electron = {
    app, BrowserWindow,
    ipcMain:{handle(channel, handler) { if (channel === 'vpn:request') rpc = handler; }},
    safeStorage:{
      async isAsyncEncryptionAvailable() { return true; },
      async decryptStringAsync(bytes) {
        env.reads.push(bytes.toString());
        return {result: JSON.stringify({Private:'synthetic-only', Endpoint:'192.0.2.1:51820'})};
      }
    },
    net:{request(options) {
      const req = new EventEmitter();
      req.setHeader = req.abort = () => {};
      req.end = () => env.replies.push(country => {
        assert.equal(options.session, session);
        const res = Object.assign(new EventEmitter(), {statusCode:200});
        req.emit('response', res);
        res.emit('data', Buffer.from('loc=' + country + '\n'));
        res.emit('end');
      });
      return req;
    }}
  };
  function spawn() {
    env.starts++;
    const child = Object.assign(new EventEmitter(), {
      stdin:new EventEmitter(), stdout:new EventEmitter(), exitCode:null
    });
    child.stdin.write = () => queueMicrotask(() => child.stdout.emit('data', Buffer.from('32123\n')));
    child.stdin.end = () => {
      env.stops++;
      child.exitCode = 0;
      queueMicrotask(() => child.emit('exit', 0));
    };
    return child;
  }
  const filename = require.resolve('../app/vpn.cjs');
  const original = Module._load;
  t.mock.method(Module, '_load', function(request, ...args) {
    if (request === 'electron') return electron;
    if (request === 'node:child_process' || request === 'child_process') return {spawn};
    return original.call(this, request, ...args);
  });
  delete require.cache[filename];
  t.after(() => {
    env.vpn?.stop();
    delete require.cache[filename];
    fs.rmSync(root, {recursive:true, force:true});
  });
  env.vpn = require(filename).installVPN({session, owner:() => null, openTab:() => assert.fail('Unexpected tab')});
  env.request = (kind, value) => rpc({sender:panel.webContents, senderFrame:panel.webContents.mainFrame}, kind, value);
  env.blocked = () => {
    let blocked;
    filter({url:'https://example.test/'}, result => { blocked = result.cancel; });
    return blocked;
  };
  env.proxy = () => proxy;
  return env;
}

test('the shield opens setup without starting a tunnel if no profile is saved', async t => {
  const env = fixture(t);
  await env.vpn.quickConnect();
  assert.ok(env.opens > 0);
  assert.equal(env.vpn.state().quick, '');
  assert.equal(env.vpn.state().setup, '');
  assert.equal(env.vpn.state().phase, 'off');
  assert.equal(env.starts, 0);
  assert.equal(env.blocked(), false);
});

test('quick connect verifies before allowing tabs, remembers the exit and fails closed', async t => {
  const env = fixture(t, ['US']);
  const vpn = env.vpn;
  const attempt = vpn.quickConnect();
  await waitFor(() => env.replies.length);
  assert.deepEqual(env.reads, ['sealed:US']);
  assert.equal(vpn.state().phase, 'connecting');
  assert.equal(env.blocked(), true);
  env.replies.shift()('US');
  await attempt;
  await waitFor(() => !vpn.state().busy);
  assert.equal(vpn.state().phase, 'connected');
  assert.equal(vpn.state().exit, 'US');
  assert.equal(env.proxy().proxyRules, 'http://127.0.0.1:32123');
  assert.equal(env.blocked(), false);
  const opens = env.opens;
  await vpn.quickConnect();
  assert.ok(env.opens > opens);
  assert.equal(vpn.state().phase, 'connected');
  assert.equal(env.stops, 0);
  assert.equal(env.starts, 1);
  await env.request('disconnect');
  assert.equal(vpn.state().phase, 'off');
  assert.equal(env.stops, 1);
  assert.equal(env.proxy().mode, 'system');
  // A second profile sorts ahead of the last successful exit.
  env.save('NL');
  assert.equal(vpn.state().quick, 'US');
  const retry = vpn.quickConnect();
  await waitFor(() => env.replies.length);
  assert.deepEqual(env.reads, ['sealed:US', 'sealed:US']);
  env.replies.shift()('NL');
  await retry;
  await waitFor(() => !vpn.state().busy);
  assert.equal(vpn.state().phase, 'blocked');
  assert.equal(vpn.state().exit, '');
  assert.equal(env.blocked(), true);
  assert.equal(env.stops, 2);
  const before = env.opens;
  await vpn.quickConnect();
  assert.ok(env.opens > before);
  assert.equal(env.blocked(), true);
  assert.equal(env.starts, 2);
  await env.request('disconnect');
  assert.equal(env.blocked(), false);
});
