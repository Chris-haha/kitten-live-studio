(() => {
  const params = new URLSearchParams(window.location.search);
  const queryOverrides = {
    menu: params.has('menu') ? params.get('menu') === '1' : null,
    watermark: params.has('watermark') ? params.get('watermark') === '1' : null,
    toast: params.has('toast') ? params.get('toast') === '1' : null,
    tts: params.has('tts') ? params.get('tts') === '1' : null,
    debug: params.get('debug') === '1'
  };

  const els = {
    anchorBg: document.getElementById('anchorBg'),
    videoA: document.getElementById('videoA'),
    videoB: document.getElementById('videoB'),
    menuPanel: document.getElementById('menuPanel'),
    freeMenuList: document.getElementById('freeMenuList'),
    giftMenuList: document.getElementById('giftMenuList'),
    toastBox: document.getElementById('toastBox'),
    toastEmoji: document.getElementById('toastEmoji'),
    toastText: document.getElementById('toastText'),
    watermark: document.getElementById('watermark'),
    demoBadge: document.getElementById('demoBadge'),
    demoEmoji: document.getElementById('demoEmoji'),
    demoTitle: document.getElementById('demoTitle'),
    demoSub: document.getElementById('demoSub'),
    demoProgressBar: document.getElementById('demoProgressBar'),
    debugHud: document.getElementById('debugHud'),
    ambientAudio: document.getElementById('ambientAudio')
  };

  let activeVideo = els.videoA;
  let standbyVideo = els.videoB;
  let standbyLoadedUrl = null;
  let currentJob = null;
  let latestState = null;
  let demoTimer = null;
  let watchdogTimer = null;
  let toastTimer = null;
  let endedNotifiedForJob = null;
  let sseWasDisconnected = false;

  function applyOverlay(overlay) {
    if (!overlay) return;
    const showMenu = queryOverrides.menu ?? overlay.showMenu;
    const showWatermark = queryOverrides.watermark ?? overlay.showWatermark;

    els.menuPanel.classList.toggle('hidden', !showMenu);
    els.watermark.classList.toggle('hidden', !showWatermark);
    els.watermark.textContent = overlay.watermark || 'AI虚拟演绎 请勿模仿';
    els.debugHud.classList.toggle('hidden', !queryOverrides.debug);

    if (els.ambientAudio) {
      els.ambientAudio.volume = Math.max(0, Math.min(1, Number(overlay.ambientVolume ?? 0.25)));
    }
  }

  function renderMenu(actions = [], activeActionId = null) {
    els.freeMenuList.innerHTML = actions
      .map(
        (item) => `
        <div class="menu-item ${activeActionId === item.id ? 'active-item' : ''}">
          <span class="menu-trigger">${escapeHtml(item.triggerLabel)}</span>
          <span class="menu-text">${escapeHtml(item.label)}</span>
        </div>`
      )
      .join('');

    const footerText = latestState?.overlay?.footerText || '';
    els.giftMenuList.innerHTML = footerText
      ? `<div class="menu-item menu-footer"><span class="menu-text">${escapeHtml(footerText)}</span></div>`
      : '';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function showToast(job) {
    const allowToast = queryOverrides.toast ?? (latestState?.overlay?.showToast ?? true);
    if (!allowToast || !job || !job.toastText) {
      els.toastBox.classList.add('hidden');
      return;
    }

    els.toastEmoji.textContent = job.emoji || '🎉';
    els.toastText.textContent = job.toastText;
    els.toastBox.classList.remove('hidden');

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toastBox.classList.add('hidden');
    }, Math.max(3000, (job.demoDurationMs || 4000) - 300));
  }

  function speakTts(job) {
    const allowTts = queryOverrides.tts ?? (latestState?.overlay?.enableTts ?? false);
    if (!allowTts || !job || !job.ttsText || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(job.ttsText);
      utter.lang = 'zh-CN';
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore TTS errors in restricted browser environments
    }
  }

  function preloadStandby(preloadInfo) {
    if (!preloadInfo || !preloadInfo.clipExists || !preloadInfo.clipUrl) {
      standbyLoadedUrl = null;
      return;
    }
    if (standbyLoadedUrl === preloadInfo.clipUrl) return;

    standbyLoadedUrl = preloadInfo.clipUrl;
    standbyVideo.src = preloadInfo.clipUrl;
    standbyVideo.currentTime = 0;
    standbyVideo.load();
  }

  async function notifyClipEnded(jobId) {
    if (!jobId || endedNotifiedForJob === jobId) return;
    endedNotifiedForJob = jobId;
    try {
      await fetch('/api/player/ended', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId })
      });
    } catch (err) {
      console.error('Failed to notify ended:', err);
      setTimeout(() => {
        endedNotifiedForJob = null;
        notifyClipEnded(jobId);
      }, 1000);
    }
  }

  function clearDemoTimer() {
    if (demoTimer) {
      clearTimeout(demoTimer);
      demoTimer = null;
    }
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function playJob(job, nextPreload) {
    if (!job) return;
    clearDemoTimer();
    currentJob = job;
    endedNotifiedForJob = null;

    renderMenu(latestState?.actions || [], job.actionId);
    showToast(job);
    speakTts(job);
    updateDebugHud();

    // Case 1: Real MP4 clip exists -> always decode on standbyVideo (opacity:1, z-index:2) and promote to z-index:3 once playing
    if (job.clipExists && job.clipUrl) {
      els.demoBadge.classList.add('hidden');
      els.anchorBg.classList.remove('breathing');

      const targetVideo = standbyVideo;
      const oldVideo = activeVideo;
      const alreadyLoaded = standbyLoadedUrl === job.clipUrl && targetVideo.readyState >= 2;

      if (!alreadyLoaded) {
        targetVideo.pause();
        targetVideo.src = job.clipUrl;
        targetVideo.load();
      } else if (targetVideo.currentTime > 0.05) {
        targetVideo.currentTime = 0;
      }

      targetVideo.onended = () => notifyClipEnded(job.jobId);
      targetVideo.onerror = () => {
        console.warn('Video playback error, falling back to next clip:', job.clipUrl);
        notifyClipEnded(job.jobId);
      };
      watchdogTimer = setTimeout(() => {
        notifyClipEnded(job.jobId);
      }, 15000);

      let promoted = false;
      const promoteToFront = () => {
        if (promoted) return;
        promoted = true;
        targetVideo.onplaying = null;
        oldVideo.classList.remove('active');
        oldVideo.classList.add('underneath');
        targetVideo.classList.remove('underneath');
        targetVideo.classList.add('active');

        activeVideo = targetVideo;
        standbyVideo = oldVideo;
        standbyLoadedUrl = null;

        setTimeout(() => {
          oldVideo.pause();
          preloadStandby(nextPreload);
        }, 120);
      };

      targetVideo.onplaying = promoteToFront;

      const playPromise = targetVideo.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            // Fallback in case 'playing' already fired
            setTimeout(promoteToFront, 60);
          })
          .catch(() => {
            targetVideo.muted = true;
            targetVideo.play().then(() => setTimeout(promoteToFront, 60)).catch(() => notifyClipEnded(job.jobId));
          });
      } else {
        setTimeout(promoteToFront, 60);
      }
      return;
    }

    // Case 2: Demo fallback mode (no MP4 file yet -> show anchor image + animated action card)
    activeVideo.pause();
    standbyVideo.pause();
    activeVideo.classList.remove('active');
    standbyVideo.classList.remove('active');
    els.anchorBg.classList.add('breathing');

    if (job.actionId === 'idle') {
      els.demoBadge.classList.add('hidden');
    } else {
      els.demoEmoji.textContent = job.emoji || '✨';
      els.demoTitle.textContent = `正在演绎：${job.label}`;
      els.demoSub.textContent = `放入 public/assets/clips/${job.clip} 后自动无缝播放真视频`;
      els.demoBadge.classList.remove('hidden');

      els.demoProgressBar.style.transition = 'none';
      els.demoProgressBar.style.width = '0%';
      requestAnimationFrame(() => {
        els.demoProgressBar.style.transition = `width ${job.demoDurationMs}ms linear`;
        els.demoProgressBar.style.width = '100%';
      });
    }

    preloadStandby(nextPreload);
    demoTimer = setTimeout(() => {
      notifyClipEnded(job.jobId);
    }, job.demoDurationMs || 3500);
  }

  function updateDebugHud() {
    if (!queryOverrides.debug || !latestState) return;
    const cur = currentJob || latestState.current;
    const pre = latestState.nextPreload;
    els.debugHud.textContent = [
      `NOW:  ${cur?.actionId} (${cur?.clipExists ? 'MP4' : 'DEMO'})`,
      `NEXT: ${pre?.actionId} (${pre?.clipExists ? 'MP4' : 'DEMO'})`,
      `Q:    ${latestState.queue?.length ?? 0} | LIKES: ${latestState.likeCounter}/${latestState.likeThreshold}`
    ].join('\n');
  }

  function syncAssets(assets) {
    if (!assets) return;
    if (assets.anchorUrl && !els.anchorBg.src.endsWith(assets.anchorUrl)) {
      els.anchorBg.src = assets.anchorUrl + '?t=' + Date.now();
    }
    if (assets.ambientUrl && els.ambientAudio.dataset.loaded !== assets.ambientUrl) {
      els.ambientAudio.dataset.loaded = assets.ambientUrl;
      els.ambientAudio.src = assets.ambientUrl;
      els.ambientAudio.play().catch(() => {});
    }
  }

  function connectSse() {
    const es = new EventSource('/api/stream');

    es.addEventListener('init', (ev) => {
      if (sseWasDisconnected) {
        window.location.reload();
        return;
      }
      const state = JSON.parse(ev.data);
      latestState = state;
      applyOverlay(state.overlay);
      syncAssets(state.assets);
      renderMenu(state.actions, state.current?.actionId);
      playJob(state.current, state.nextPreload);
    });

    es.addEventListener('play', (ev) => {
      const payload = JSON.parse(ev.data);
      if (latestState) {
        latestState.current = payload.current;
        latestState.nextPreload = payload.nextPreload;
      }
      playJob(payload.current, payload.nextPreload);
    });

    es.addEventListener('preload', (ev) => {
      const preloadInfo = JSON.parse(ev.data);
      if (latestState) latestState.nextPreload = preloadInfo;
      preloadStandby(preloadInfo);
      updateDebugHud();
    });

    es.addEventListener('state', (ev) => {
      const { state } = JSON.parse(ev.data);
      latestState = state;
      applyOverlay(state.overlay);
      syncAssets(state.assets);
      renderMenu(state.actions, currentJob?.actionId || state.current?.actionId);
      updateDebugHud();
    });

    es.onerror = () => {
      sseWasDisconnected = true;
    };
  }

  // Stall-recovery heartbeat: if active MP4 freezes for >2.5s in background WebView, auto-kick it
  let lastVideoTime = -1;
  let stalledTicks = 0;
  setInterval(() => {
    if (!currentJob || !currentJob.clipExists) return;
    const t = activeVideo.currentTime || 0;
    if (activeVideo.paused && !activeVideo.ended) {
      activeVideo.play().catch(() => {});
    }
    if (Math.abs(t - lastVideoTime) < 0.02) {
      stalledTicks += 1;
      if (stalledTicks >= 3) {
        stalledTicks = 0;
        notifyClipEnded(currentJob.jobId);
      }
    } else {
      stalledTicks = 0;
    }
    lastVideoTime = t;
  }, 1000);

  connectSse();
})();
