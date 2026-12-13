/* X Fast UI: the posts you have seen (setting fastSeenTab, off by default). Fast UI hides X's own page, so X never
   learns what you have read and serves it again in "For you" after a reload. With the setting on, a post that stayed
   on screen for a second (half of it, or half the screen) is remembered here: Home's "For you" skips it from then on
   and the "Seen" tab lists it. Kept in this browser only (x.com's localStorage), no request of ours.
     XBB.fast.seen.on() / has(id) / mark(id) / list() (newest first) / clear() / flush()
     XBB.fast.seen.watch(node, id) / unwatch(node)     the virtual list's rows */
(() => {
  const fast = XBB.fast, store = fast.store;
  const IDS = 'xbb-fast-seen', POSTS = 'xbb-fast-seen-posts';
  const MAX_IDS = 5000, MAX_POSTS = 200, DWELL = 1000;

  const read = k => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const okId = x => typeof x === 'string' && x.length > 0;
  const okPost = t => !!(t && typeof t === 'object' && okId(t.id) && t.type === 'tweet' && t.author);

  let ids = null, posts = null;                  // oldest first
  const addedIds = new Set(), addedPosts = new Map();   // since the last save: another tab's saves (or Clear) stay
  let saveT = 0;

  function load() {
    if (ids) return;
    ids = new Set(read(IDS).filter(okId));
    posts = new Map(read(POSTS).filter(okPost).map(t => [t.id, t]));
  }
  function flush() {
    clearTimeout(saveT); saveT = 0;
    if (!addedIds.size) return;
    const all = new Set(read(IDS).filter(okId));
    for (const id of addedIds) { all.delete(id); all.add(id); }
    const map = new Map(read(POSTS).filter(okPost).map(t => [t.id, t]));
    for (const [id, t] of addedPosts) { map.delete(id); map.set(id, t); }
    addedIds.clear(); addedPosts.clear();
    ids = new Set([...all].slice(-MAX_IDS));
    let keep = [...map.values()].slice(-MAX_POSTS);
    posts = new Map(keep.map(t => [t.id, t]));
    try { localStorage.setItem(IDS, JSON.stringify([...ids])); } catch {}
    // full storage (X keeps its own things there): half the posts, the ids matter more
    for (let i = 0; i < 3; i++) {
      try { localStorage.setItem(POSTS, JSON.stringify(keep)); break; } catch { keep = keep.slice(Math.ceil(keep.length / 2)); }
    }
  }

  const on = () => XBB.settings.fastSeenTab === true;
  const has = id => { load(); return ids.has(id); };
  function mark(id) {
    load();
    if (!id || ids.has(id)) return;
    const t = store.tweet(id);
    if (!okPost(t) || t.unavailable) return;
    ids.add(id); posts.set(id, t);
    addedIds.add(id); addedPosts.set(id, t);
    if (!saveT) saveT = setTimeout(flush, 2000);
  }
  function clear() {
    clearTimeout(saveT); saveT = 0;
    ids = new Set(); posts = new Map();
    addedIds.clear(); addedPosts.clear();
    try { localStorage.removeItem(IDS); localStorage.removeItem(POSTS); } catch {}
  }

  // ---------- what is on screen ----------
  const watched = new Map();                    // node -> { id, t }
  let io = null;
  const stop = w => { clearTimeout(w.t); w.t = 0; };
  function onSee(entries) {
    for (const e of entries) {
      const w = watched.get(e.target);
      if (!w) continue;
      // a post taller than the screen never shows half of itself: half the screen full of it counts too
      const read = e.isIntersecting && (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= (innerHeight || 800) * 0.5);
      if (!read) stop(w);
      else if (!w.t) w.t = setTimeout(() => { w.t = 0; if (!document.hidden) mark(w.id); }, DWELL);
    }
  }
  function watch(node, id) {
    if (typeof IntersectionObserver !== 'function' || !id || has(id)) return;
    io = io || new IntersectionObserver(onSee, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] });
    unwatch(node);
    watched.set(node, { id, t: 0 });
    io.observe(node);
  }
  function unwatch(node) {
    const w = watched.get(node);
    if (!w) return;
    stop(w);
    watched.delete(node);
    if (io) io.unobserve(node);
  }

  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { flush(); return; }
    for (const node of watched.keys()) { io.unobserve(node); io.observe(node); }   // back: ask again what is on screen
  });

  fast.seen = { on, has, mark, clear, flush, watch, unwatch, list: () => { load(); return [...posts.values()].reverse(); } };
})();
