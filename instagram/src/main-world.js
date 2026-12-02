/* Runs in the PAGE's JS world so it can control Instagram's own players.
   Settings arrive from the content script via <html data-igb-video='{"mode":"volume","volume":40}'>.
   While our lightbox is open (<html data-igb-lb>), page videos are not allowed to start. */
(() => {
  if (window.__igbMainWorld) return;
  window.__igbMainWorld = true;

  const root = document.documentElement;
  const P = HTMLMediaElement.prototype;
  const origPlay = P.play;
  const mutedDesc = Object.getOwnPropertyDescriptor(P, 'muted');
  const volDesc = Object.getOwnPropertyDescriptor(P, 'volume');
  const autoDesc = Object.getOwnPropertyDescriptor(P, 'autoplay');
  const loopDesc = Object.getOwnPropertyDescriptor(P, 'loop');
  // Remember the audio state our own writes leave, so the volumechange they cause is never taken for the
  // user's (a video we had to mute before the first click stayed muted for good that way).
  const mine = new WeakMap();
  const note = el => mine.set(el, [mutedDesc.get.call(el), volDesc.get.call(el)]);
  const isMine = el => { const m = mine.get(el); return !!m && m[0] === el.muted && Math.abs(m[1] - el.volume) < 0.01; };
  const setMuted = (el, v) => { mutedDesc.set.call(el, v); note(el); };
  const setVol = (el, v) => { volDesc.set.call(el, v); note(el); };
  const activated = () => !!navigator.userActivation?.hasBeenActive;
  // May this video make sound now? Unmuting a playing video that may not makes the browser pause it, and
  // Instagram then restarts it with sound still refused: play, stop, play silent.
  const canSound = el => { try { if (navigator.getAutoplayPolicy) return navigator.getAutoplayPolicy(el) === 'allowed'; } catch {} return activated(); };

  let lastGesture = 0, lastTarget = null;
  const gesture = () => Date.now() - lastGesture < 1200;
  // A recent click/key on this video's own player (the video, its controls, or Instagram's buttons
  // around it). Clicking "Reels" in the sidebar is a gesture too, but Instagram's mute right after
  // it is not the user's choice.
  const userOn = el => {
    if (!gesture() || !lastTarget) return false;
    if (lastTarget === el || lastTarget === document.body) return lastTarget === el || document.activeElement === el;
    let p = el;
    for (let i = 0; i < 7 && p; i++, p = p.parentElement) if (p.contains(lastTarget)) return true;
    return false;
  };

  // Parse the settings attribute only when it changes (the setters below run on every volume/mute write)
  let cfg = {};
  const readCfg = () => { try { cfg = JSON.parse(root.dataset.igbVideo || '{}'); } catch { cfg = {}; } };
  readCfg();
  new MutationObserver(readCfg).observe(root, { attributes: true, attributeFilter: ['data-igb-video'] });

  const ours = el => !!el.closest?.('.igb-root');
  // Grid tiles (explore, profile, reels tab) play silent previews inside a link; chat/comment GIFs
  // (picker tiles, Giphy/Tenor, small inline animations) are silent loops too: leave them alone.
  // Feed videos sit inside a link too, but within an <article>.
  const gifSrc = el => /\b(giphy|tenor)\.com\b/i.test(el.currentSrc || el.src || '');
  const small = el => { const r = el.getBoundingClientRect?.(); return !!r && r.width > 0 && (r.width < 200 || r.height < 80); };
  const tile = el =>
    (!!el.closest?.('a[href]') && !el.closest('article, [role="dialog"]')) ||
    !!el.closest?.('button, [role="option"], [role="gridcell"]') ||
    gifSrc(el) ||
    small(el);
  const active = el => {
    const m = cfg.mode;
    return !!m && m !== 'default' && el instanceof HTMLVideoElement && !ours(el) && !tile(el);
  };

  const getSessionVol = () => {
    const s = root.dataset.bbSessionVol;
    if (!s) return null;
    const n = +s;
    return Number.isFinite(n) && n > 0 && n <= 1 ? n : null;
  };
  const setSessionVol = v => {
    if (Number.isFinite(v) && v > 0 && v <= 1) root.dataset.bbSessionVol = String(v);
  };
  const level = () => getSessionVol() ?? Math.max(0, Math.min(1, (cfg.volume || 0) / 100));

  // Videos that had to start muted because the browser blocked audible autoplay; unmute on first interaction.
  const waiting = new Set();
  const onGesture = e => {
    lastGesture = Date.now();
    lastTarget = e.type === 'keydown' ? (document.activeElement || e.target) : e.target;
    const vol = level();
    if (cfg.mode !== 'volume' || !vol || !activated()) return;
    for (const v of waiting) {
      if (!v.isConnected) { waiting.delete(v); continue; }
      if (v.paused) continue;   // the playing handler unmutes it when it starts again
      if (!v.dataset.igbUserAudio) { setVol(v, vol); setMuted(v, false); }
      waiting.delete(v);
    }
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach(t => window.addEventListener(t, onGesture, true));

  function applyAudio(el) {
    if (el.dataset.igbUserAudio) return;
    if (cfg.mode === 'muted') setMuted(el, true);
    else if (cfg.mode === 'volume' || cfg.mode === 'off') {
      const vol = level();
      setVol(el, vol);
      // a playing muted video stays muted until it may make sound: unmuting it now would pause it
      if (vol && el.muted && !el.paused && !canSound(el)) { waiting.add(el); return; }
      setMuted(el, !vol);
    }
  }

  // Backstop for playback that skips play() (autoplay attribute, resume after buffering)
  document.addEventListener('play', e => {
    const v = e.target;
    if (root.hasAttribute('data-igb-lb') && v instanceof HTMLVideoElement && !ours(v)) v.pause();
  }, true);

  const isStory = () => location.pathname.startsWith('/stories/');
  function applyLoop(el) {
    if (!loopDesc || !(el instanceof HTMLVideoElement) || ours(el) || tile(el) || isStory()) return;
    if (cfg.autoScroll) { if (loopDesc.get.call(el)) loopDesc.set.call(el, false); }
    else if (cfg.loop) { if (!loopDesc.get.call(el)) loopDesc.set.call(el, true); }
  }

  P.play = function () {
    if (root.hasAttribute('data-igb-lb') && this instanceof HTMLVideoElement && !ours(this)) return Promise.resolve();
    applyLoop(this);
    if (!active(this)) return origPlay.apply(this, arguments);
    const user = gesture();
    if (cfg.mode === 'off' && !user && !this.dataset.igbAllowed) return Promise.resolve(); // swallow autoplay
    if (user) this.dataset.igbAllowed = '1';
    applyAudio(this);
    const el = this;
    return origPlay.call(this).catch(err => {
      if (err && err.name === 'NotAllowedError' && !el.muted) {
        setMuted(el, true); // browser refuses sound before the first click: start muted, unmute on first gesture
        waiting.add(el);
        return origPlay.call(el).catch(e => { if (e?.name !== 'AbortError') throw e; });
      }
      throw err;
    });
  };

  // Instagram mutes every new video and keeps its own mute state. Page-initiated changes are
  // ignored; ones from a click/key on that video's player are the user's and stick.
  // With browser controls on (not on stories), Instagram's own mute/volume buttons are hidden, so a
  // write from the page is never the user's: Instagram mutes a reel when you click it to resume, and
  // that used to stick. The user's changes come from the browser controls (volumechange below).
  const nativeOn = () => root.classList.contains('igb-native') && !location.pathname.startsWith('/stories/');
  const userWrite = el => {
    if (!active(el)) return true;
    if (el.hasAttribute('data-bb-vol-write')) { el.dataset.igbUserAudio = '1'; waiting.delete(el); return true; }
    if (nativeOn() || !userOn(el)) return false;
    el._igbPageWrite = performance.now();
    el.dataset.igbUserAudio = '1';
    waiting.delete(el);
    return true;
  };
  Object.defineProperty(P, 'muted', {
    configurable: true, enumerable: true,
    get() { return mutedDesc.get.call(this); },
    set(v) { if (userWrite(this)) setMuted(this, v); }
  });
  Object.defineProperty(P, 'volume', {
    configurable: true, enumerable: true,
    get() { return volDesc.get.call(this); },
    set(v) {
      if (userWrite(this)) {
        setVol(this, v);
        if (active(this) && v > 0 && cfg.mode !== 'muted') setSessionVol(v);
      }
    }
  });
  // The autoplay attribute bypasses play(); neuter it when autoplay is off.
  Object.defineProperty(P, 'autoplay', {
    configurable: true, enumerable: true,
    get() { return autoDesc.get.call(this); },
    set(v) { if (v && active(this) && cfg.mode === 'off') return; autoDesc.set.call(this, v); }
  });
  if (loopDesc) Object.defineProperty(P, 'loop', {
    configurable: true, enumerable: true,
    get() { return loopDesc.get.call(this); },
    set(v) {
      if (this instanceof HTMLVideoElement && !ours(this) && !tile(this) && !isStory() && !this.hasAttribute('data-igb-loop-set')) {
        if (cfg.autoScroll && v) return;
        if (cfg.loop && !cfg.autoScroll && !v) return;
      }
      loopDesc.set.call(this, v);
    }
  });

  // React sets `muted` as a property on mount, before play(); re-apply our level when playback starts.
  // A video still waiting for a click is fine to unmute once the browser would let it make sound.
  document.addEventListener('playing', e => {
    const v = e.target;
    applyLoop(v);
    if (!active(v)) return;
    if (waiting.has(v) && canSound(v)) waiting.delete(v);
    if (!waiting.has(v)) applyAudio(v);
  }, true);

  // Safety net (Reels kept coming up muted): a playing video that is muted though the user never
  // muted it gets our level back. Only where the browser would let it make sound: unmuting before
  // that makes the browser pause the video.
  setInterval(() => {
    const vol = level();
    if (cfg.mode !== 'volume' || !vol || document.hidden) return;
    for (const v of document.querySelectorAll('video')) {
      if (v.paused || !v.muted || v.dataset.igbUserAudio || !active(v) || !canSound(v)) continue;
      waiting.delete(v);
      setVol(v, vol);
      setMuted(v, false);
    }
  }, 600);
  // The browser's own controls change volume/mute without going through the setters above.
  // A change on this player that differs from our level is the user's: keep it for this page load.
  document.addEventListener('volumechange', e => {
    const v = e.target;
    if (!active(v) || isMine(v) || !mine.has(v)) return;
    if (performance.now() - (v._igbPageWrite || 0) < 100) return;
    if (!v.dataset.igbUserAudio) {
      const want = cfg.mode === 'muted' ? null : level();
      const isOurs = want === null ? v.muted : v.muted === (want === 0) && Math.abs(v.volume - want) < 0.01;
      if (isOurs) return;
      v.dataset.igbUserAudio = '1';
      waiting.delete(v);
    }
    if (!v.muted && v.volume > 0 && cfg.mode !== 'muted') setSessionVol(v.volume);
  }, true);

  // Page-world bridge for Instagram Relay GraphQL auth tokens (fb_dtsg, lsd).
  // Runs only on demand when the content script asks; JSON string detail crosses Firefox Xray wrappers.
  document.addEventListener('igb-gql-tokens', () => {
    let dtsg = '', lsd = '';
    try { dtsg = window.require?.('DTSGInitialData')?.token || ''; } catch {}
    try { lsd = window.require?.('LSD')?.token || ''; } catch {}
    document.dispatchEvent(new CustomEvent('igb-gql-tokens-res', { detail: JSON.stringify({ dtsg, lsd }) }));
  });
})();
