/* X Fast UI: the Home view. Two tabs, "For you" (HomeTimeline) and "Following" (HomeLatestTimeline), each a
   timeline in the store with its own rows, cursors, heights and scroll position, shown in one virtual list.
     - With fastSeenTab (seen.js): a third tab "Seen" (local, no request), and "For you" leaves out posts already
       seen: when a page arrives, on coming back to the tab, and on clicking the tab / Home again. A post scrolled
       off the top of "For you" and left there for half a second counts as seen: a small copy flies into the Seen
       tab and the row goes, once scrolling pauses (scrolling back within that time keeps it).
     - A page that adds no new post is not the end: the next one is asked for, five at most in a row.
     - Boot costs no request: X loads its own Home underneath (hidden) and the passive tap hands us that response
       (XBB.gql.getTapped / onTap). Only when nothing arrived after a few seconds does the view ask itself.
     - Later responses X fetches are placed by their cursor: none = a fresh top page (new posts), the tab's bottom
       cursor = the next page, the top cursor = newer posts. New posts while scrolled down wait behind a
       "Show N posts" pill; at the top they go straight in (the scroll anchor keeps the view still either way).
     - Next page: within three screens of the end, the tab's own variables with the bottom cursor, one at a time.
     - Schema guard: a 200 that holds no timeline at all fails the route hard (X gets Home back); a failed page
       load is a soft failure (three in five minutes do the same).
   XBB.fast.views.home(shell) -> { el, bar (top bar), click(e), refresh(id), top(), showPending(), pending(), pause(on), list(), destroy(), debug() } */
(() => {
  const { h } = XBB;
  const fast = XBB.fast, store = fast.store, render = fast.render, seen = fast.seen;
  const DRY_MAX = 5;
  const LEAVE_MS = 500, IDLE_MS = 180, GHOSTS = 3;
  const TABS = {
    foryou: { op: 'HomeTimeline', label: 'For you' },
    following: { op: 'HomeLatestTimeline', label: 'Following' }
  };
  const TAB_KEY = 'xbb-fast-home-tab';
  const FALLBACK_MS = 1800;
  const BASE_VARS = { count: 20, includePromotedContent: true, latestControlAvailable: true, withCommunity: true };
  const stripVars = v => { const o = Object.assign({}, v || {}); delete o.cursor; delete o.seenTweetIds; delete o.requestContext; return o; };

  fast.views = fast.views || {};
  fast.views.home = function home(shell) {
    let tab = 'foryou';
    try { const t = sessionStorage.getItem(TAB_KEY); if (TABS[t] || (t === 'seen' && seen.on())) tab = t; } catch {}
    const lists = {};
    for (const k in TABS) {
      const l = lists[k] = store.list('home:' + k);
      l.pending = l.pending || [];
      l.loading = false;
      l.error = '';
      l.done = false;
      l.dry = 0;              // pages in a row that added nothing
    }
    // the Seen tab: a local snapshot, rebuilt each time it is opened
    lists.seen = { rows: [], keys: new Set(), heights: new Map(), cursors: { top: null, bottom: null }, pending: [], loading: false, error: '', done: true, dry: 0, scroll: 0 };
    let dead = false, paused = false;
    const skip = (name, id) => name === 'foryou' && seen.on() && seen.has(id);

    // ---------- DOM ----------
    const tabBtns = {};
    const tabBadges = {};
    const lastPending = {};
    const tabButton = (k, label) => {
      const badge = TABS[k] ? (tabBadges[k] = h('span', { class: 'tab-badge', hidden: true, 'aria-live': 'polite' })) : null;
      if (TABS[k]) lastPending[k] = 0;
      return tabBtns[k] = h('button', { type: 'button', role: 'tab', 'data-tab': k, 'aria-selected': String(k === tab) }, label, badge);
    };
    const tabs = h('div', { class: 'tabs', role: 'tablist' }, Object.keys(TABS).map(k => tabButton(k, TABS[k].label)));
    tabButton('seen', 'Seen');          // in the bar only while the setting is on
    const clearSeen = h('button', { class: 'new-pill', type: 'button', hidden: true, 'data-seen-clear': '' }, 'Clear seen posts');
    const bar = h('div', { class: 'bar-view' }, tabs);
    const listEl = h('div', { class: 'vlist', role: 'feed', 'aria-busy': 'false' });
    const stateEl = h('div', { class: 'state' });
    const el = h('div', { class: 'home' }, clearSeen, listEl, stateEl);
    shell.main.replaceChildren(el);

    const vl = fast.vlist({
      el: listEl,
      overscan: 1,
      estimate: render.estimate,
      mount(row, node) { node.append(render.tweet(store.tweet(row.id), row)); },
      attached: node => { render.attach(node); if (fast.keys) fast.keys.mark(node); if (tab !== 'seen' && seen.on()) { seen.watch(node, node._key); watchPass(node); } },
      unmount: node => { seen.unwatch(node); if (passIo) passIo.unobserve(node); render.release(node); },
      onNearEnd: () => loadMore(),
      onError: e => fast.fail('home', 'render: ' + (e && e.message), false)
    });

    // ---------- For you: what is scrolled past leaves for the Seen tab ----------
    const leaving = new Map();          // key -> timer: off the top, can still be called back
    const gone = new Set();             // flown: taken out at the next pause in scrolling
    const shown = new WeakSet();        // row nodes that have been on screen
    let passIo = null, idleT = 0, scrolledAt = 0, ghosts = 0;
    const onScrolled = () => { scrolledAt = Date.now(); };
    addEventListener('scroll', onScrolled, { passive: true });
    function watchPass(node) {
      if (tab !== 'foryou' || typeof IntersectionObserver !== 'function') return;
      // "off the top" is under the top bar
      passIo = passIo || new IntersectionObserver(onPass, { rootMargin: `-${Math.round(shell.barBottom())}px 0px 0px 0px` });
      shown.delete(node);
      passIo.observe(node);
    }
    function onPass(entries) {
      for (const e of entries) {
        const node = e.target, key = node._key;
        if (!key) continue;
        if (e.isIntersecting) { shown.add(node); stay(key); }
        else if (shown.has(node) && e.boundingClientRect.height && e.rootBounds && e.boundingClientRect.bottom <= e.rootBounds.top + 1 && !leaving.has(key) && !gone.has(key))
          leaving.set(key, setTimeout(() => leave(key), LEAVE_MS));
      }
    }
    function stay(key) { clearTimeout(leaving.get(key)); leaving.delete(key); gone.delete(key); }
    function stayAll() { for (const t of leaving.values()) clearTimeout(t); leaving.clear(); gone.clear(); clearTimeout(idleT); idleT = 0; }
    function leave(key) {
      leaving.delete(key);
      if (dead || paused || tab !== 'foryou' || !seen.on() || document.hidden) return;
      seen.mark(key);
      if (!seen.has(key)) return;       // a row without a post
      gone.add(key);
      fly(store.tweet(key));
      if (!idleT) idleT = setTimeout(takeOut, IDLE_MS);
    }
    // moving rows above the viewport scrolls the page: never in the middle of the user's own scroll
    function takeOut() {
      idleT = 0;
      if (dead || paused || tab !== 'foryou' || !gone.size) return;
      if (Date.now() - scrolledAt < IDLE_MS) { idleT = setTimeout(takeOut, IDLE_MS); return; }
      const out = new Set(gone);
      gone.clear();
      const list = lists.foryou;
      // the post under a removed one loses the thread line that led to it
      const orphans = [];
      list.rows.forEach((r, i) => { if (i && r.threadPrev && out.has(list.rows[i - 1].key) && !out.has(r.key)) { r.threadPrev = undefined; orphans.push(r.id); } });
      list.rows = list.rows.filter(r => !out.has(r.key));
      vl.remove(out);
      orphans.forEach(refresh);
      sync();
      if (!list.rows.length) fill('foryou');
    }
    // a small copy of the post goes from the top of the column into the Seen tab
    function fly(t) {
      if (!t || !t.author || ghosts >= GHOSTS || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
      const tabEl = tabBtns.seen, from = listEl.getBoundingClientRect(), to = tabEl.getBoundingClientRect(), top = shell.barBottom();
      const g = h('div', { class: 'seen-fly', 'aria-hidden': 'true' }, render.avatar(t.author, 'sm'),
        h('b', null, t.author.name || t.author.screenName), h('span', null, String(t.text || '').slice(0, 90)));
      g.style.left = from.left + 'px';
      g.style.top = top + 'px';
      g.style.width = from.width + 'px';
      g.style.setProperty('--dx', (to.left + to.width / 2 - (from.left + from.width / 2)) + 'px');
      g.style.setProperty('--dy', (to.top + to.height / 2 - top - 24) + 'px');
      ghosts++;
      let done = false;
      const end = () => {
        if (done) return;
        done = true; ghosts--; g.remove();
        tabEl.classList.remove('bump'); void tabEl.offsetWidth; tabEl.classList.add('bump');
      };
      g.addEventListener('animationend', end);
      setTimeout(end, 900);             // no animation (hidden tab): still cleaned up
      shell.root.append(g);             // not in <main>: its backdrop-filter (see-through themes) would trap a fixed box
    }

    // ---------- rows from a timeline response ----------
    function rowsOf(items, list, name) {
      const out = [];
      const taken = new Set();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind !== 'tweet' || !it.tweet || !it.tweet.id) continue;
        const t = store.put(it.tweet);
        if (list.keys.has(t.id) || taken.has(t.id) || skip(name, t.id)) continue;
        taken.add(t.id);
        const prev = items[i - 1], next = items[i + 1];
        const inMod = x => x && x.kind === 'tweet' && it.moduleId && x.moduleId === it.moduleId && !(x.tweet && skip(name, x.tweet.id));
        out.push({ key: t.id, id: t.id, threadPrev: inMod(prev) || undefined, threadNext: inMod(next) || undefined });
      }
      return out;
    }
    // where: 'replace' | 'bottom' | 'top'. Returns how many rows came in, or -1 when the response is not a timeline.
    function ingest(name, data, where) {
      const list = lists[name];
      const tl = XBB.model.extractTimeline(data);
      if (!tl.rawEntryCount && !tl.cursors.top && !tl.cursors.bottom) {
        // Alert-only or clear-cache instructions are valid empty responses from X (e.g. background polls): ignore them.
        if (tl.hasInstructions) {
          console.warn('[XBB fast] empty instructions:', { op: TABS[name].op, types: tl.instructionTypes, dataKeys: data && data.data ? Object.keys(data.data) : [] });
          return 0;
        }
        const topKeys = data && typeof data === 'object' ? Object.keys(data) : [];
        const dataKeys = data && data.data && typeof data.data === 'object' ? Object.keys(data.data) : [];
        console.warn('[XBB fast] schema detail:', { op: TABS[name].op, topKeys, dataKeys, errors: data && data.errors });
        fast.fail('home', `schema: no timeline in ${TABS[name].op}`, true);
        return -1;
      }
      const rows = rowsOf(tl.items, list, name);
      const posts = tl.items.filter(it => it.kind === 'tweet' && it.tweet && it.tweet.id).length;
      if (rows.length) list.dry = 0; else if (posts) list.dry++;
      if (where === 'replace' || (!list.rows.length && where !== 'bottom')) {
        list.rows = rows; list.keys = new Set(rows.map(r => r.key));
        list.cursors.top = tl.cursors.top; list.cursors.bottom = tl.cursors.bottom;
        list.loadedAt = Date.now();
        if (name === tab) vl.setRows(list.rows, list.heights);
        if (!rows.length && posts) setTimeout(() => fill(name), 0);
      } else if (where === 'bottom') {
        for (const r of rows) { list.rows.push(r); list.keys.add(r.key); }
        // no new cursor, the same cursor again, or a page without posts: the end of this timeline
        const sent = list.cursors.bottom;
        list.cursors.bottom = tl.cursors.bottom || null;
        if (!tl.cursors.bottom || tl.cursors.bottom === sent || !posts) list.done = true;
        if (name === tab) vl.append(rows);
        if (!rows.length && !list.done) setTimeout(() => fill(name), 0);
      } else {
        if (tl.cursors.top) list.cursors.top = tl.cursors.top;
        if (rows.length) {
          for (const r of rows) list.keys.add(r.key);
          if (name === tab && atTop() && !list.pending.length) { list.rows = rows.concat(list.rows); vl.prepend(rows); }
          else list.pending = rows.concat(list.pending);
        }
      }
      sync();
      return rows.length;
    }

    // ---------- the passive tap ----------
    const tabOf = op => { for (const k in TABS) if (TABS[k].op === op) return k; return null; };
    function onTap(t) {
      if (dead || !t || !(t.status >= 200 && t.status < 300) || !t.data) return;
      const name = tabOf(t.op);
      if (!name) return;
      const list = lists[name], cur = t.variables && t.variables.cursor;
      list.vars = stripVars(t.variables);
      if (!list.rows.length) ingest(name, t.data, 'replace');
      else if (!cur) ingest(name, t.data, 'top');
      else if (cur === list.cursors.bottom) ingest(name, t.data, 'bottom');
      else if (cur === list.cursors.top) ingest(name, t.data, 'top');
      // another cursor: a page of X's own list we never showed; its posts would land out of order, so skip it
    }
    const offTaps = Object.values(TABS).map(T => XBB.gql.onTap(T.op, onTap));
    for (const T of Object.values(TABS)) for (const t of XBB.gql.getTapped(T.op, { all: true })) onTap(t);

    // ---------- our own requests ----------
    const varsFor = name => {
      const l = lists[name];
      if (l.vars) return Object.assign({}, l.vars);
      const other = lists[name === 'foryou' ? 'following' : 'foryou'].vars;
      return Object.assign({}, BASE_VARS, stripVars(other));
    };
    async function request(name, where) {
      const list = lists[name];
      if (list.loading || dead) return;
      list.loading = true; list.error = '';
      sync();
      const vars = varsFor(name);
      if (where === 'bottom') vars.cursor = list.cursors.bottom;
      fast.extraRequests = (fast.extraRequests || 0) + 1;
      const r = await XBB.gql.call(TABS[name].op, vars);
      list.loading = false;
      if (dead) return;
      if (r.ok) { if (!list.vars) list.vars = stripVars(vars); ingest(name, r.data, list.rows.length ? where : 'replace'); return; }
      console.warn('[XBB fast] request failed:', TABS[name].op, { kind: r.kind, status: r.status, error: r.error, txid: r.txid });
      if (name === 'following' && (r.kind === 'missing-op' || r.kind === 'breaker-open')) {
        list.error = 'Following feed not learned yet. Open Native X → Following once, or switch to For you.';
        sync();
        return;
      }
      list.error = r.kind === 'rate-limit' ? 'X is rate limiting requests. Try again in a minute.' : 'Could not load posts from X.';
      // drift / missing-op opened the API breaker: flag.js hands the route to X. Everything else counts as soft.
      if (r.kind !== 'drift' && r.kind !== 'missing-op' && r.kind !== 'breaker-open') fast.fail('home', `load ${TABS[name].op}: ${r.kind}`, false);
      sync();
    }
    function loadMore() {
      const list = lists[tab];
      if (paused || list.loading || list.done || !list.cursors.bottom || !list.rows.length) return;
      request(tab, 'bottom');
    }
    // the last page added nothing (all seen, or repeats): the list would not ask again by itself
    function fill(name) {
      const list = lists[name];
      if (dead || paused || name !== tab || list.loading || list.done || !list.cursors.bottom || list.dry >= DRY_MAX) { sync(); return; }
      request(name, 'bottom');
    }
    // Nothing tapped yet: when the MV3 extension is blocking X's JS (Zero-JS mode), X will never make a
    // passive tap, so fetch immediately at 0 ms. Otherwise give X a brief head start to tap its boot call.
    let fallbackT = 0;
    function ensure(name) {
      clearTimeout(fallbackT);
      const list = lists[name];
      if (name === 'seen' || list.rows.length || list.loading) return;
      if (list.cursors.bottom) { fill(name); return; }     // loaded, but nothing left to show
      if (name === 'foryou' && !(XBB.ext && XBB.ext.blocking())) {
        fallbackT = setTimeout(() => { if (!dead && !lists.foryou.rows.length) request('foryou', 'replace'); }, FALLBACK_MS);
      } else request(name, 'replace');
    }

    // ---------- state ----------
    const atTop = () => listEl.getBoundingClientRect().top >= -40;
    function sync() {
      if (dead) return;
      const list = lists[tab];
      for (const k in tabBtns) tabBtns[k].setAttribute('aria-selected', String(k === tab));
      clearSeen.hidden = !(tab === 'seen' && list.rows.length);
      for (const k in TABS) {
        const b = tabBadges[k];
        const pn = lists[k].pending.length;
        const prev = lastPending[k] || 0;
        lastPending[k] = pn;
        b.hidden = !pn;
        if (k === tab) b.setAttribute('data-pill', '');
        else b.removeAttribute('data-pill');
        if (pn) {
          b.textContent = `+${pn}`;
          b.title = `Show ${pn} new post${pn === 1 ? '' : 's'}`;
          b.setAttribute('aria-label', `${pn} new post${pn === 1 ? '' : 's'}`);
          if (prev > 0 && pn > prev) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
        } else {
          b.textContent = '';
          b.classList.remove('pop');
          b.removeAttribute('title');
          b.removeAttribute('aria-label');
        }
      }
      listEl.setAttribute('aria-busy', String(!!list.loading));
      let st = null;
      const retry = () => h('div', null, h('button', { class: 'btn', type: 'button', 'data-retry': '' }, 'Retry'));
      if (tab === 'seen') st = list.rows.length ? null : h('div', null, 'Posts you have had on screen show up here.');
      else if (list.error) st = h('div', null, list.error, retry());
      else if (!list.loading && list.dry >= DRY_MAX) st = h('div', null, 'Only posts you have already seen for now.', retry());
      else if (list.loading || (!list.rows.length && !list.done)) st = h('div', { class: 'spinner', role: 'progressbar', 'aria-label': 'Loading' });
      else if (list.done || !list.cursors.bottom) st = list.rows.length ? null : h('div', null, 'Nothing to see here yet.');
      stateEl.replaceChildren(...(st ? [st] : []));
      shell.setStat(`⚡ ${list.rows.length} posts · ${fast.extraRequests || 0} extra requests`);
    }

    // For you without what has been seen since it was shown (their keys stay, so they do not come back)
    function prune() {
      const l = lists.foryou;
      const rows = l.rows.filter(r => !skip('foryou', r.id));
      if (rows.length === l.rows.length) return false;
      l.rows = rows; l.scroll = 0; l.dry = 0;
      return true;
    }
    function select(name) {
      if (!(TABS[name] || (name === 'seen' && seen.on())) || name === tab) return;
      stayAll();
      lists[tab].scroll = scrollY;
      tab = name;
      try { sessionStorage.setItem(TAB_KEY, name); } catch {}
      if (name === 'seen') {
        const l = lists.seen;
        l.rows = seen.list().map(t => { if (!store.tweet(t.id)) store.put(t); return { key: t.id, id: t.id }; });
        l.scroll = 0;
      } else if (name === 'foryou') prune();
      vl.setRows(lists[name].rows, lists[name].heights);
      scrollTo(0, lists[name].scroll || 0);
      vl.layoutNow();
      ensure(name);
      sync();
    }
    function showPending() {
      const list = lists[tab];
      const rows = list.pending.filter(r => !skip(tab, r.id));
      list.pending = [];
      list.rows = rows.concat(list.rows);
      vl.setRows(list.rows, list.heights);
      top();
      sync();
    }
    // to the top (the tab or Home clicked again, new posts): For you starts fresh
    function top() {
      if (tab === 'foryou' && prune()) { vl.setRows(lists.foryou.rows, lists.foryou.heights); sync(); }
      scrollTo(0, 0); vl.layoutNow();
      ensure(tab);
    }

    function refresh(id) {
      for (const node of vl.nodes()) {
        if (node._key !== id) continue;
        render.release(node);
        const row = vl.rows()[node._i] || { id };
        node.replaceChildren(render.tweet(store.tweet(id), row));
        render.attach(node);
      }
    }
    function click(e) {
      const p = e.composedPath ? e.composedPath() : [e.target];
      const t = p[0] && p[0].nodeType === 1 ? p[0] : e.target;
      const pb = t.closest('[data-pill]');
      if (pb) { e.preventDefault(); showPending(); return true; }
      const tb = t.closest('[data-tab]');
      if (tb) {
        e.preventDefault();
        if (tb.dataset.tab === tab) { if (lists[tab].pending.length) showPending(); else top(); }
        else select(tb.dataset.tab);
        return true;
      }
      if (t.closest('[data-seen-clear]')) { e.preventDefault(); seen.clear(); lists.seen.rows = []; if (tab === 'seen') { vl.setRows([], lists.seen.heights); scrollTo(0, 0); } sync(); return true; }
      if (t.closest('[data-retry]')) { e.preventDefault(); const l = lists[tab]; l.error = ''; l.dry = 0; request(tab, l.cursors.bottom ? 'bottom' : 'replace'); return true; }
      return false;
    }

    // the setting can change while the page is open
    const offSettings = XBB.onSettings(() => {
      if (seen.on()) { if (!tabBtns.seen.isConnected) { tabs.append(tabBtns.seen); for (const n of vl.nodes()) if (tab !== 'seen') { seen.watch(n, n._key); watchPass(n); } } }
      else { stayAll(); if (tab === 'seen') select('foryou'); tabBtns.seen.remove(); for (const n of vl.nodes()) { seen.unwatch(n); if (passIo) passIo.unobserve(n); } }
    });

    // first paint: whatever is already here (tapped before we mounted, or kept from an earlier visit)
    if (tab === 'seen') lists.seen.rows = seen.list().map(t => { if (!store.tweet(t.id)) store.put(t); return { key: t.id, id: t.id }; });
    vl.setRows(lists[tab].rows, lists[tab].heights);
    ensure(tab);
    sync();

    return {
      el, bar, click, refresh, top, showPending,
      pending: () => lists[tab].pending.length,
      pause(on) {
        paused = !!on;
        if (on) { stayAll(); lists[tab].scroll = scrollY; }
        vl.pause(on);
        if (!on) { scrollTo(0, lists[tab].scroll || 0); vl.layoutNow(); sync(); }
      },
      tab: () => tab,
      select,
      list: () => vl,
      destroy() {
        dead = true;
        clearTimeout(fallbackT);
        offTaps.forEach(f => f());
        offSettings();
        stayAll();
        if (passIo) passIo.disconnect();
        removeEventListener('scroll', onScrolled);
        seen.flush();
        vl.destroy();
        el.remove();
      },
      debug: () => ({ tab, mounted: vl.mounted(), rows: lists[tab].rows.length, pending: lists[tab].pending.length, cursors: Object.assign({}, lists[tab].cursors), loading: lists[tab].loading, total: vl.total() })
    };
  };
})();
