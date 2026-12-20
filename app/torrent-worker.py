"""One process per torrent. Input and output use JSON lines over private pipes."""
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
import shutil
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

import libtorrent as lt

MAX_META = 16 * 1024 * 1024
MAX_FILES = 5000
MAX_PIECES = 1000000
FLAGS = lt.torrent_flags


def emit(kind, **payload):
    print(json.dumps(dict(kind=kind, **payload), ensure_ascii=True, separators=(',', ':')), flush=True)


def public_tracker(value):
    try:
        url = urlsplit(value)
        host = url.hostname
        if (url.scheme not in ('https', 'udp', 'http') or not host or url.username or url.password
                or host.lower().rstrip('.').endswith(('.local', '.localhost', '.internal', '.home.arpa'))):
            return False
        try:
            return ipaddress.ip_address(host).is_global
        except ValueError:
            return '.' in host and not re.fullmatch(r'[0-9.]+', host)
    except ValueError:
        return False


def make_session(private=False):
    settings = dict(enable_dht=not private, enable_lsd=False, enable_natpmp=False,
                    enable_upnp=False, ssrf_mitigation=True, validate_https_trackers=True,
                    apply_ip_filter_to_trackers=True, connections_limit=90,
                    stop_tracker_timeout=1, max_metadata_size=MAX_META,
                    listen_interfaces='0.0.0.0:0,[::]:0', user_agent='Nour Browser')
    session = lt.session(settings)
    rules = lt.ip_filter()
    for network in ('0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8',
                    '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '198.18.0.0/15',
                    '224.0.0.0/3', '::/96', 'fc00::/7', 'fe80::/10', 'ff00::/8'):
        net = ipaddress.ip_network(network)
        rules.add_rule(str(net.network_address), str(net.broadcast_address), 1)
    session.set_ip_filter(rules)
    return session


def parameters(info, trackers):
    # Discard suggested peer addresses, web seeds, file mappings and resume data.
    p = lt.add_torrent_params()
    p.trackers = list(dict.fromkeys(x for x in trackers if public_tracker(x)))[:64]
    p.flags |= FLAGS.override_trackers | FLAGS.override_web_seeds | FLAGS.apply_ip_filter
    p.flags &= ~(FLAGS.paused | FLAGS.auto_managed)
    if info is not None:
        p.ti = info
    return p


def validate_component(part):
    if (not part or part in ('.', '..') or part[-1] in ' .' or os.path.isreserved(part)
            or re.search(r'[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]', part)):
        raise ValueError('This torrent contains a filename that is unsafe on Windows.')


def describe(info):
    storage = info.files()
    if not (1 <= info.num_pieces() <= MAX_PIECES and 1 <= storage.num_files() <= MAX_FILES):
        raise ValueError('Use a torrent with at most 5,000 files and 1,000,000 pieces.')
    items = []
    seen = set()
    for i in range(storage.num_files()):
        flags = storage.file_flags(i)
        if flags & lt.file_storage.flag_symlink or storage.file_absolute_path(i):
            raise ValueError('Linked and absolute file paths are blocked.')
        if flags & lt.file_storage.flag_pad_file:
            continue
        parts = re.split(r'[\\/]', storage.file_path(i))
        for part in parts:
            validate_component(part)
        key = '/'.join(parts).casefold()
        if key in seen:
            raise ValueError('Two files have the same Windows path.')
        seen.add(key)
        items.append(dict(index=i, path='/'.join(parts), size=storage.file_size(i),
                          offset=storage.file_offset(i)))
    if not items or not sum(x['size'] for x in items):
        raise ValueError('This torrent has no downloadable data.')
    name = info.name()
    validate_component(name)
    if all(x['path'].startswith(name + '/') for x in items):
        for x in items:
            x['path'] = x['path'][len(name)+1:]
    return dict(name=name, files=items, pieces=info.num_pieces(), pieceSize=info.piece_length(),
                private=info.priv(), infoHash=str(info.info_hashes().get_best()))


def mark_download(file):
    if os.name == 'nt':
        with open(str(file) + ':Zone.Identifier', 'w', encoding='ascii') as stream:
            stream.write('[ZoneTransfer]\nZoneId=3\n')


def prepare(p, meta, request):
    parent = Path(request['folder']).resolve(strict=True)
    if not parent.is_dir() or not parent.is_absolute():
        raise ValueError('Choose an existing download folder.')
    selected = set(request['selected'])
    wanted = [x for x in meta['files'] if x['index'] in selected]
    size = sum(x['size'] for x in wanted)
    if size <= 0:
        raise ValueError('Select at least one nonempty file.')
    if size > shutil.disk_usage(parent).free:
        raise ValueError('The selected drive has insufficient free space.')
    base = meta['name'][:96].rstrip(' .')
    if len(meta['files']) == 1 and meta['files'][0]['path'] == meta['name']:
        base = Path(base).stem.rstrip(' .') or 'Torrent'
    validate_component(base)
    # Reserve a fresh folder without following existing links or replacing user files.
    for n in range(1, 10001):
        root = parent / (base if n == 1 else f'{base} ({n})')
        try:
            root.mkdir()
            break
        except FileExistsError:
            continue
    else:
        raise ValueError('Choose a different save location.')
    mapping = {}
    priorities = [0] * p.ti.num_files()
    for x in meta['files']:
        path = root / x['path']
        if not path.resolve().is_relative_to(root):
            raise ValueError('A torrent path leaves the selected folder.')
        mapping[x['index']] = str(Path(x['path']))
        if x['index'] in selected:
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.parent.resolve().is_relative_to(root):
                raise ValueError('A folder link would redirect this download.')
            path.touch(exist_ok=False)
            mark_download(path)
            priorities[x['index']] = 4
    p.renamed_files = mapping
    p.save_path = str(root)
    p.file_priorities = priorities
    return root, wanted, size


def connected(handle):
    active = [p for p in handle.get_peer_info()
              if not (p.flags & (lt.peer_info.connecting | lt.peer_info.handshake))]
    addresses = {peer.ip[0] for peer in active if peer.ip and peer.ip[0]}
    return dict(ips=len(addresses), peers=len(active),
                seeds=sum(bool(peer.flags & lt.peer_info.seed) for peer in active)), {
                    peer.downloading_piece_index for peer in active if peer.downloading_piece_index >= 0}


def ranges(meta, wanted):
    step = meta['pieceSize']
    blocks = bytearray(meta['pieces'])
    for item in wanted:
        if item['size']:
            first = item['offset'] // step
            end = (item['offset'] + item['size'] + step - 1) // step
            blocks[first:end] = b'\1' * (end - first)
    return blocks


def piece_stats(bits, wanted, busy):
    # Bound the IPC payload even when a torrent has hundreds of thousands of pieces.
    stride = max(1, (len(wanted) + 239) // 240)
    done = total = 0
    cells = []
    working = {i // stride for i in busy}
    for i in range(0, len(wanted), stride):
        group = wanted[i:i + stride]
        n = group.count(1)
        count = sum(1 for j, flag in enumerate(group) if flag and i + j < len(bits) and bits[i+j])
        done += count
        total += n
        cells.append([count, n, i // stride in working])
    return dict(complete=done, total=total, cells=cells, stride=stride)


def next_command(q, timeout=None):
    try:
        data = q.get(timeout=timeout)
    except queue.Empty:
        return None
    if data['action'] == 'cancel':
        raise InterruptedError()
    return data


def read_input(q):
    try:
        buffer = b''
        while chunk := os.read(sys.stdin.fileno(), 65536):
            buffer += chunk
            if len(buffer) > 262144:
                break
            while b'\n' in buffer:
                line, buffer = buffer.split(b'\n', 1)
                q.put(json.loads(line))
    finally:
        q.put(dict(action='cancel'))


def inspect(request, commands):
    if request['action'] == 'file':
        with open(request['path'], 'rb') as source:
            content = source.read(MAX_META + 1)
        if not content or len(content) > MAX_META:
            raise ValueError('Choose a valid .torrent file up to 16 MB.')
        try:
            raw = lt.load_torrent_buffer(content)
        except Exception as exc:
            raise ValueError('This file does not contain readable BitTorrent metadata.') from exc
        return parameters(raw.ti, raw.trackers)
    if request['action'] != 'magnet':
        raise ValueError('Expected a torrent file or magnet link.')
    link = request['link']
    if len(link) > 16384 or not link.lower().startswith('magnet:?'):
        raise ValueError('Paste a valid magnet link.')
    raw = lt.parse_magnet_uri(link)
    if not (raw.info_hashes.has_v1() or raw.info_hashes.has_v2()):
        raise ValueError('This magnet link is missing a valid info hash.')
    p = parameters(None, raw.trackers)
    p.info_hashes = raw.info_hashes
    p.flags |= FLAGS.upload_mode | FLAGS.default_dont_download
    with tempfile.TemporaryDirectory(prefix='nour-meta-', ignore_cleanup_errors=True) as temp:
        p.save_path = temp
        session = make_session()
        handle = session.add_torrent(p)
        try:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                state = handle.status()
                if state.errc.value():
                    raise ValueError(state.errc.message())
                if state.has_metadata:
                    handle.pause()
                    return parameters(handle.torrent_file(), raw.trackers)
                emit('metadata', **connected(handle)[0])
                next_command(commands, .5)
        finally:
            handle.pause()
            session.remove_torrent(handle)
    raise ValueError('No peer supplied the file list within two minutes. Try again or open a .torrent file.')


def transfer(p, meta, request, commands):
    root, wanted, total = prepare(p, meta, request)
    selected = ranges(meta, wanted)
    session = make_session(meta['private'])
    handle = session.add_torrent(p)
    paused = False
    emit('started', folder=str(root), total=total)
    try:
        while True:
            state = handle.status(lt.torrent_handle.query_pieces | lt.torrent_handle.query_accurate_download_counters)
            if state.errc.value():
                raise ValueError(state.errc.message())
            if state.flags & FLAGS.upload_mode:
                raise ValueError('The torrent stopped writing data. Check free space and folder permissions.')
            counts, busy = connected(handle)
            progress = handle.file_progress()
            per_file = [min(x['size'], progress[x['index']]) if x['index'] < len(progress) else 0
                        for x in meta['files']]
            sizes = {x['index']: v for x, v in zip(meta['files'], per_file)}
            received = sum(sizes[x['index']] for x in wanted)
            pieces = piece_stats(state.pieces, selected, busy)
            finished = (state.is_finished and received == total and
                        pieces['complete'] == pieces['total'] and pieces['total'] > 0)
            if finished:
                handle.pause()
            phase = ('complete' if finished else 'paused' if paused else 'checking'
                     if state.state in (lt.torrent_status.checking_files, lt.torrent_status.checking_resume_data)
                     else 'downloading' if counts['peers'] or state.download_payload_rate else 'connecting')
            emit('update', phase=phase, received=received, total=total, progress=per_file,
                 down=0 if paused or finished else state.download_payload_rate,
                 up=0 if paused or finished else state.upload_payload_rate,
                 pieces=pieces, **counts)
            if finished:
                break
            command = next_command(commands, .6 if meta['pieces'] < 150000 else 1.4)
            if command and command['action'] == 'pause':
                handle.pause()
                paused = True
            elif command and command['action'] == 'resume':
                handle.resume()
                paused = False
            session.pop_alerts()
    finally:
        handle.pause()
        session.remove_torrent(handle)
    del session
    for item in wanted:
        path = root / item['path']
        if not path.is_file() or path.stat().st_size != item['size']:
            raise ValueError('A downloaded file did not match its expected size.')
        mark_download(path)
    emit('done', folder=str(root), total=total)


def main():
    commands = queue.Queue()
    threading.Thread(target=read_input, args=(commands,), daemon=True).start()
    params = inspect(next_command(commands), commands)
    info = describe(params.ti)
    emit('ready', meta=info)
    request = next_command(commands)
    if request['action'] == 'start':
        transfer(params, info, request, commands)


if __name__ == '__main__':
    try:
        main()
    except InterruptedError:
        emit('cancelled')
    except BrokenPipeError:
        pass
    except Exception as exc:
        emit('error', message=(str(exc) or 'Could not open this torrent.')[:300])
