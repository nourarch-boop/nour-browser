const {readFile} = require('node:fs/promises');
const {performance} = require('node:perf_hooks');

function defaultInterface(ipv4, ipv6) {
  const routes = ipv4.trim().split('\n').slice(1).map(line => line.trim().split(/\s+/))
    .filter(fields => fields[1] === '00000000' && fields[7] === '00000000'
      && (parseInt(fields[3],16) & 1));
  routes.sort((first,second) => Number(first[6]) - Number(second[6]));
  if (routes.length) return routes[0][0];

  const v6 = ipv6.trim().split('\n').map(line => line.trim().split(/\s+/))
    .filter(fields => /^0{32}$/.test(fields[0]) && fields[1] === '00'
      && fields[9] !== 'lo' && (parseInt(fields[8],16) & 1)
      && !(parseInt(fields[8],16) & 0x200));
  v6.sort((first,second) => parseInt(first[5],16) - parseInt(second[5],16));
  return v6[0]?.[9];
}

function readCounters(devices, name) {
  for (const line of devices.split('\n')) {
    const separator = line.lastIndexOf(':');
    if (separator < 0 || line.slice(0,separator).trim() !== name) continue;
    const fields = line.slice(separator + 1).trim().split(/\s+/);
    if (/^\d+$/.test(fields[0]) && /^\d+$/.test(fields[8])) {
      return {download:BigInt(fields[0]),upload:BigInt(fields[8])};
    }
  }
}

function calculateSpeed(previous, current) {
  if (!previous || !current || previous.name !== current.name || current.time <= previous.time
      || current.download < previous.download || current.upload < previous.upload) return null;
  const divisor = (current.time - previous.time) * 1000;
  return {
    download:Number(current.download - previous.download) / divisor,
    upload:Number(current.upload - previous.upload) / divisor
  };
}

function watchNetworkSpeed(onSpeed) {
  let previous;
  let stopped = false;
  let timer;
  async function sample() {
    const [ipv4,ipv6,devices] = await Promise.all(
      ['/proc/net/route','/proc/net/ipv6_route','/proc/net/dev']
        .map(file => readFile(file,'utf8').catch(() => ''))
    );
    if (stopped) return;
    const name = defaultInterface(ipv4,ipv6);
    const counters = name && readCounters(devices,name);
    const current = counters ? {...counters,name,time:performance.now()} : null;
    onSpeed(calculateSpeed(previous,current));
    previous = current;
    timer = setTimeout(sample,1000);
  }
  void sample();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

module.exports = {watchNetworkSpeed,defaultInterface,readCounters,calculateSpeed};
