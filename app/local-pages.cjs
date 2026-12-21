'use strict';
// Nour's own pages (Home and its favorite icons) live in the default session, which the VPN
// does not cover. Any web address they ask for is fetched through the web tabs' session
// instead, so it takes the tabs' route: through the VPN when it is on, and nowhere while
// web tabs are blocked. No cookies are sent or kept.
const {net} = require('electron');
const maxBytes = 2 * 1024 * 1024;

function fetchThroughTabs(url,{web,vpn}) {
  return new Promise((resolve,reject) => {
    const request = net.request({url,session:web,useSessionCookies:false,referrerPolicy:'no-referrer'});
    const stop = message => {
      clearTimeout(timer);
      reject(new Error(message));
      request.abort();
    };
    const timer = setTimeout(() => stop('The website did not respond.'),20_000);
    request.on('login',(info,callback) => { if (!vpn.login(info,callback)) callback(); });
    request.on('error',error => { clearTimeout(timer); reject(error); });
    request.on('response',response => {
      const chunks = [];
      let size = 0;
      response.on('data',chunk => {
        size += chunk.length;
        if (size > maxBytes) stop('The image is too large.');
        else chunks.push(chunk);
      });
      response.on('error',error => { clearTimeout(timer); reject(error); });
      response.on('aborted',() => { clearTimeout(timer); reject(new Error('The website closed the connection.')); });
      response.on('end',() => {
        clearTimeout(timer);
        const type = [response.headers['content-type']].flat()[0] || 'application/octet-stream';
        resolve({status:response.statusCode,type,body:Buffer.concat(chunks)});
      });
    });
    request.end();
  });
}

function serveLocalPages({local,web,vpn}) {
  const answer = async request => {
    // While the VPN is still connecting, wait for the result rather than show missing icons.
    if (request.method !== 'GET' || !await vpn.settled()) return Response.error();
    try {
      const {status,type,body} = await fetchThroughTabs(request.url,{web,vpn});
      return new Response(body,{status,headers:{'Content-Type':type}});
    } catch {
      return Response.error();
    }
  };
  for (const scheme of ['https','http']) local.protocol.handle(scheme,answer);
}

module.exports = {serveLocalPages};
