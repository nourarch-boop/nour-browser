(() => {
  const youtube = /(^|\.)(youtube\.com|youtube-nocookie\.com)$/.test(location.hostname);
  const youtubeHeights = {
    highres:10000, hd4320:4320, hd2880:2880, hd2160:2160, hd1440:1440, hd1080:1080,
    hd720:720, large:480, medium:360, small:240, tiny:144
  };
  const applied = new WeakMap();

  function selectYouTube(video) {
    const player = video.closest('.html5-video-player');
    if (!player?.setPlaybackQualityRange || player.classList.contains('ad-showing')) return false;
    const identifiers = Array.from(player.getAvailableQualityLevels?.() || []);
    for (const entry of player.getAvailableQualityData?.() || []) {
      if (typeof entry?.quality === 'string') identifiers.push(entry.quality);
    }
    const highest = identifiers.filter(id => youtubeHeights[id]).sort((a,b) => youtubeHeights[b] - youtubeHeights[a])[0];
    if (!highest) return false;
    const source = player.getVideoData?.()?.video_id || video.currentSrc || location.href;
    const signature = source + ':' + highest;
    if (applied.get(player) !== signature) {
      player.setPlaybackQualityRange(highest,highest);
      applied.set(player,signature);
    }
    return true;
  }

  function selectVideoJs(video) {
    const players = window.videojs?.getPlayers?.() || {};
    const player = Object.values(players).find(item => item?.el?.()?.contains(video));
    const levels = player?.qualityLevels?.();
    if (!levels?.length) return false;
    const available = Array.from(levels).filter(level => Number(level?.height) > 0);
    if (available.length < 2) return false;
    const highest = Math.max(...available.map(level => Number(level.height)));
    const previous = applied.get(player);
    if (!previous || previous.length !== available.length || !available.every((level,index) => level === previous[index])) {
      for (const level of available) {
        if (Number(level.height) === highest) level.enabled = true;
      }
      for (const level of available) {
        if (Number(level.height) < highest) level.enabled = false;
      }
      applied.set(player,available);
    }
    return true;
  }

  function selectHls(video) {
    const hls = [video.hls,window.hls].find(instance => instance?.media === video && Array.isArray(instance.levels));
    if (!hls) return false;
    let best = -1;
    hls.levels.forEach((level,index) => {
      if (!level?.height) return;
      const selected = hls.levels[best];
      if (!selected || level.height > selected.height
          || (level.height === selected.height && level.bitrate > selected.bitrate)) best = index;
    });
    if (best < 0) return false;
    if (applied.get(hls) !== hls.levels[best]) {
      hls.nextLevel = best;
      applied.set(hls,hls.levels[best]);
    }
    return true;
  }

  const timers = new WeakMap();
  function tryQuality(video, attempt = 0) {
    try {
      const selected = youtube ? selectYouTube(video) : selectVideoJs(video) || selectHls(video);
      if (!selected && attempt < 6 && !video.paused && video.isConnected) {
        timers.set(video,setTimeout(() => tryQuality(video,attempt+1),800));
      }
    } catch {
      // Leave the site's player in control when its quality interface fails.
    }
  }

  function onVideo(event) {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (event.type === 'emptied') {
      const player = video.closest('.html5-video-player');
      if (player) applied.delete(player);
    }
    clearTimeout(timers.get(video));
    tryQuality(video);
  }
  for (const event of ['playing','loadedmetadata','durationchange','emptied']) {
    document.addEventListener(event,onVideo,true);
  }
  for (const video of document.querySelectorAll('video')) tryQuality(video);
})();
