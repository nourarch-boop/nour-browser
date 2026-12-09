const {readFile} = require('node:fs/promises');
const {spawn} = require('node:child_process');
const path = require('node:path');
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

function readWindowsSample(line) {
  const [name,download,upload] = line.trim().split('|');
  if (!/^\d+$/.test(name || '') || !/^\d+$/.test(download || '') || !/^\d+$/.test(upload || '')) return null;
  return {name,download:BigInt(download),upload:BigInt(upload),time:performance.now()};
}

function watchWindowsNetworkSpeed(onSpeed) {
  const script = `
    $ErrorActionPreference = 'Stop'
    $adapter = $null
    $tick = 0
    while ($true) {
      try {
        if (($tick++ % 5) -eq 0 -or $null -eq $adapter) {
          $route = Get-NetRoute -DestinationPrefix @('0.0.0.0/0','::/0') |
            Where-Object { $_.InterfaceIndex -gt 1 } |
            Sort-Object -Property @{Expression={ $_.RouteMetric + $_.InterfaceMetric }} |
            Select-Object -First 1
          $adapter = if ($route) { Get-NetAdapter -Name $route.InterfaceAlias }
        }
        if ($adapter) {
          # Windows PowerShell's Get-NetAdapterStatistics has no -InputObject; select the adapter by name.
          $sample = Get-NetAdapterStatistics -Name $adapter.Name
          [Console]::WriteLine(('{0}|{1}|{2}' -f $adapter.InterfaceIndex,$sample.ReceivedBytes,$sample.SentBytes))
        } else { [Console]::WriteLine('unavailable') }
      } catch { $adapter = $null; [Console]::WriteLine('unavailable') }
      Start-Sleep -Seconds 1
    }
  `;
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const encoded = Buffer.from(script,'utf16le').toString('base64');
  const child = spawn(executable,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',encoded],
    {windowsHide:true,stdio:['ignore','pipe','ignore']});
  let previous, pending = '', stopped = false;
  child.stdout.setEncoding('utf8').on('data',chunk => {
    if (stopped) return;
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const current = readWindowsSample(line);
      onSpeed(calculateSpeed(previous,current));
      previous = current;
    }
  });
  child.on('error',() => { if (!stopped) onSpeed(null); });
  child.on('exit',() => { if (!stopped) onSpeed(null); });
  return () => {stopped = true;child.kill();};
}

function watchNetworkSpeed(onSpeed) {
  if (process.platform === 'win32') return watchWindowsNetworkSpeed(onSpeed);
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

module.exports = {watchNetworkSpeed,defaultInterface,readCounters,calculateSpeed,readWindowsSample};
