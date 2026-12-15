const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

class LiveScheduler extends EventEmitter {
  constructor(config, assetsDir) {
    super();
    this.config = config;
    this.assetsDir = assetsDir;
    this.clipsDir = path.join(assetsDir, 'clips');

    this.queue = [];
    this.current = null; // currently playing job
    this.nextPreload = null; // peeked next clip info
    this.lastTriggeredAt = new Map(); // actionId -> timestamp ms
    this.likeCounter = 0;
    this.stats = {
      totalEvents: 0,
      totalPlayed: 0,
      totalLikes: 0,
      totalFollows: 0,
      droppedSpam: 0,
      startedAt: Date.now()
    };
    this.overlay = { ...config.overlay };
    this.jobSeq = 1;
    this.idleTick = 0;
    this.actionClipCursor = new Map();

    this.refreshAssetStatus();
    this.startIdle();
  }

  getActionMap() {
    const map = new Map();
    for (const action of this.config.actions) {
      map.set(action.id, action);
    }
    return map;
  }

  refreshAssetStatus() {
    const checkClip = (filename) => {
      if (!filename) return false;
      return fs.existsSync(path.join(this.clipsDir, filename));
    };

    const anchorPng = path.join(this.assetsDir, 'anchor.png');
    const anchorUrl = fs.existsSync(anchorPng)
      ? '/assets/anchor.png'
      : '/assets/anchor-placeholder.svg';

    const ambientMp3 = path.join(this.assetsDir, 'audio', 'ambient.mp3');
    const ambientUrl = fs.existsSync(ambientMp3) ? '/assets/audio/ambient.mp3' : null;

    const clips = {};
    clips[this.config.idle.id] = {
      id: this.config.idle.id,
      clip: this.config.idle.clip,
      exists: checkClip(this.config.idle.clip),
      url: checkClip(this.config.idle.clip) ? `/assets/clips/${this.config.idle.clip}` : null
    };

    for (const action of this.config.actions) {
      const clipList = Array.isArray(action.clips) && action.clips.length > 0 ? action.clips : [action.clip];
      const existing = clipList.filter((f) => checkClip(f));
      const exists = existing.length > 0;
      clips[action.id] = {
        id: action.id,
        clip: existing[0] || clipList[0],
        clips: clipList,
        readyClips: existing,
        exists,
        url: exists ? `/assets/clips/${existing[0]}` : null
      };
    }

    this.assets = {
      anchorExists: fs.existsSync(anchorPng),
      anchorUrl,
      ambientUrl,
      clips
    };
    return this.assets;
  }

  getIdleRotationSequence() {
    const rot = this.config.idle.rotation;
    if (!Array.isArray(rot) || rot.length === 0) {
      return [{ clip: this.config.idle.clip, label: this.config.idle.label }];
    }
    const seq = [];
    for (const entry of rot) {
      const exists = fs.existsSync(path.join(this.clipsDir, entry.clip));
      if (!exists) continue;
      const w = Math.max(1, Number(entry.weight) || 1);
      for (let i = 0; i < w; i++) {
        seq.push({ clip: entry.clip, label: entry.label || this.config.idle.label });
      }
    }
    if (seq.length === 0) {
      return [{ clip: this.config.idle.clip, label: this.config.idle.label }];
    }
    return seq;
  }

  makeIdleJob(peek = false) {
    const seq = this.getIdleRotationSequence();
    const idx = this.idleTick % seq.length;
    if (!peek) this.idleTick += 1;
    const chosen = seq[idx];
    const exists = fs.existsSync(path.join(this.clipsDir, chosen.clip));
    return this.makeJob(
      { ...this.config.idle, clip: chosen.clip, label: chosen.label },
      { source: 'idle', overrideClipExists: exists, overrideClipUrl: exists ? `/assets/clips/${chosen.clip}` : null }
    );
  }

  makeJob(action, meta = {}) {
    const clipInfo = this.assets.clips[action.id] || { exists: false, url: null, readyClips: [] };
    let chosenClip = action.clip;
    let clipExists = 'overrideClipExists' in meta ? meta.overrideClipExists : clipInfo.exists;
    let clipUrl = 'overrideClipUrl' in meta ? meta.overrideClipUrl : clipInfo.url;

    // Support round-robin rotation across multiple clips for a single action (e.g. ["water.mp4", "crabstick.mp4"])
    if (!('overrideClipUrl' in meta) && Array.isArray(clipInfo.readyClips) && clipInfo.readyClips.length > 1) {
      const cur = this.actionClipCursor.get(action.id) || 0;
      chosenClip = clipInfo.readyClips[cur % clipInfo.readyClips.length];
      this.actionClipCursor.set(action.id, cur + 1);
      clipExists = true;
      clipUrl = `/assets/clips/${chosenClip}`;
    }

    const user = (meta.user || '热心观众').trim();
    const gift = (meta.giftName || action.triggerLabel || '').trim();
    const formatTpl = (tpl) =>
      (tpl || '')
        .replace(/\{user\}/g, user)
        .replace(/\{gift\}/g, gift)
        .replace(/\{label\}/g, action.label || '');

    return {
      jobId: `job_${this.jobSeq++}`,
      actionId: action.id,
      label: action.label,
      emoji: action.emoji || '✨',
      category: action.category || 'idle',
      priority: action.priority || 0,
      clip: chosenClip,
      clipExists,
      clipUrl,
      demoDurationMs: action.demoDurationMs || 4000,
      user,
      giftName: gift,
      source: meta.source || 'system',
      toastText: action.id === 'idle' ? '' : formatTpl(action.toastTemplate),
      ttsText: action.id === 'idle' ? '' : formatTpl(action.ttsTemplate),
      enqueuedAt: Date.now()
    };
  }

  startIdle() {
    this.refreshAssetStatus();
    this.current = this.makeIdleJob(false);
    this.updateNextPreload();
  }

  updateNextPreload() {
    const nextJob = this.queue.length > 0
      ? this.queue[0]
      : this.makeIdleJob(true);
    this.nextPreload = {
      jobId: nextJob.jobId,
      actionId: nextJob.actionId,
      label: nextJob.label,
      clip: nextJob.clip,
      clipExists: nextJob.clipExists,
      clipUrl: nextJob.clipUrl
    };
  }

  matchEventToAction(event) {
    const { type, text = '', giftName = '', actionId = '' } = event;
    const actions = this.config.actions;

    if (actionId) {
      return actions.find((a) => a.id === actionId) || null;
    }

    if (type === 'gift') {
      const normalizedGift = String(giftName || text).trim();
      if (normalizedGift) {
        const exact = actions.find(
          (a) => a.giftNames && a.giftNames.some((g) => normalizedGift.includes(g))
        );
        if (exact) return exact;
      }
      // Any gift triggers the gift action
      return actions.find((a) => a.category === 'gift') || null;
    }

    if (type === 'danmaku') {
      const normalized = String(text).trim();
      if (!normalized) return null;
      return (
        actions.find(
          (a) => a.keywords && a.keywords.some((kw) => normalized.includes(kw))
        ) || null
      );
    }

    if (type === 'follow') {
      this.stats.totalFollows += 1;
      const followId = this.config.queue.followActionId || 'follow';
      return actions.find((a) => a.id === followId) || null;
    }

    if (type === 'like') {
      const increment = Math.max(1, Number(event.count) || 1);
      this.stats.totalLikes += increment;
      this.likeCounter += increment;
      const threshold = this.config.queue.likeThreshold || 50;
      if (this.likeCounter >= threshold) {
        this.likeCounter = this.likeCounter % threshold;
        return actions.find((a) => a.id === this.config.queue.likeActionId) || null;
      }
      return null;
    }

    return null;
  }

  ingestEvent(event) {
    this.stats.totalEvents += 1;
    this.refreshAssetStatus();

    const action = this.matchEventToAction(event);
    if (!action) {
      this.emitState('event_ignored');
      return { accepted: false, reason: event.type === 'like' ? 'like_accumulating' : 'no_match' };
    }

    const now = Date.now();
    const force = Boolean(event.force);

    // Cooldown check (skip for manual force triggers)
    if (!force && action.cooldownSec > 0) {
      const last = this.lastTriggeredAt.get(action.id) || 0;
      if (now - last < action.cooldownSec * 1000) {
        this.stats.droppedSpam += 1;
        this.emitState('event_cooldown');
        return { accepted: false, reason: 'cooldown', actionId: action.id };
      }
    }

    // Optional deduplication for free commands already waiting in queue
    if (
      !force &&
      this.config.queue.mergeDuplicateFreeCommands &&
      (action.category === 'free' || action.category === 'like')
    ) {
      const existing = this.queue.find((j) => j.actionId === action.id);
      if (existing) {
        this.stats.droppedSpam += 1;
        this.emitState('event_merged');
        return { accepted: false, reason: 'merged_in_queue', actionId: action.id };
      }
    }

    const job = this.makeJob(action, {
      user: event.user || '热心观众',
      giftName: event.giftName || action.triggerLabel,
      source: event.source || event.type || 'api'
    });

    this.lastTriggeredAt.set(action.id, now);
    this.insertPriorityQueue(job);

    // Cap queue length (drop lowest-priority oldest items if full)
    const maxLen = this.config.queue.maxLength || 20;
    while (this.queue.length > maxLen) {
      this.queue.pop();
    }

    this.updateNextPreload();
    this.emit('preload', this.nextPreload);
    this.emitState('enqueued');

    return { accepted: true, job };
  }

  insertPriorityQueue(job) {
    // Strict FIFO: first triggered, first played
    this.queue.push(job);
  }

  advance(reason = 'ended') {
    this.refreshAssetStatus();
    if (this.queue.length > 0) {
      const nextJob = this.queue.shift();
      this.current = nextJob;
      this.stats.totalPlayed += 1;
    } else {
      this.current = this.makeIdleJob(false);
    }
    this.updateNextPreload();
    this.emit('play', {
      reason,
      current: this.current,
      nextPreload: this.nextPreload
    });
    this.emitState('advanced');
    return this.current;
  }

  clearQueue() {
    this.queue = [];
    this.updateNextPreload();
    this.emit('preload', this.nextPreload);
    this.emitState('queue_cleared');
  }

  updateOverlay(patch = {}) {
    const allowed = ['showMenu', 'showWatermark', 'showToast', 'enableTts', 'ambientVolume', 'watermark', 'title'];
    for (const key of allowed) {
      if (key in patch) {
        this.overlay[key] = patch[key];
      }
    }
    this.emitState('overlay_updated');
    return this.overlay;
  }

  getState() {
    return {
      current: this.current,
      nextPreload: this.nextPreload,
      queue: this.queue,
      likeCounter: this.likeCounter,
      likeThreshold: this.config.queue.likeThreshold || 50,
      stats: this.stats,
      overlay: this.overlay,
      assets: this.assets,
      actions: this.config.actions,
      idle: this.config.idle
    };
  }

  emitState(reason = 'update') {
    this.emit('state', { reason, state: this.getState() });
  }
}

module.exports = { LiveScheduler };
