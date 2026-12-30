/* Reddit Fast UI: the shell, the router and the feed view (Home "For you", subreddits, Popular, All).
   Mounted once per page load when flag.js says Fast UI owns the route: <rbe-fast class="rbe-root" data-rbe-ui> in
   <body> with an open shadow root (main.js leaves clicks inside .rbe-root alone; content.css hides the rest of body).
     - The first page is the landed document's own markup (0 requests). An in-app navigation fetches the route's HTML
       document or its learned reload-url (1 request, what a page load costs); paging follows the load-after URL in the
       previous page (the rule in FAST-UI-PLAN.md: only requests Reddit's own page sends).
     - Navigation: pushState entries marked { rbe: 1 }; a window capture popstate listener renders them and keeps them
       from Reddit's hidden router. A route we do not own is a normal page load.
     - Each route keeps its posts, row heights and scrollY for the session: Back is instant, on the same pixel.
     - The post viewer and the image viewer are today's viewer.js / lightbox.js, fed through RBE.feedSource.
     - A comments page (M4, route 'post') is the thread drawer over its base view (the sub, the profile or Home): the
       landed entry becomes the base URL, the drawer's own history entry carries the thread URL, Back/Esc close it
       onto the feed, which loads like an in-app navigation.
     - Escape hatches: the Native button and Alt+Shift+R show Reddit's own page; a failing route hands itself back. */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast;
  if (!fast || !fast.routeOf) return;
  const h = (...a) => RBE.h(...a);
  const R = () => fast.render;
  const log = (...a) => console.info('[RBE fast]', ...a);

  // the landed route in its normalized form (search drops Reddit's cId/iId, /u/ becomes /user/)
  const urlOf = u => { const r = fast.routeOf(u); return r ? r.url : ''; };
  const landedUrl = urlOf() || location.pathname + location.search;
  // a landed comments page is never a feed of ours (its base view is fetched)
  const landedThread = (fast.routeOf() || {}).key === 'post';
  const onLanded = () => !landedThread && (urlOf() || location.pathname + location.search) === landedUrl && fast.parse.isFeedPage(document);
  const state = { saved: new Set(), hidden: new Set(), revealed: new Set(), seen: new Set() };
  const views = new Map();            // route url -> view
  let view = null, route = null, list = null, mounted = false, host = null, sr = null, ui = {}, sel = '';
  let colW = 732, cap = 540;

  // ---------- recent subreddits (rail), kept locally ----------
  const RECENT = 'rbe-fast-subs';
  // A sub's header (id, counts, joined) only comes with its document, not with the community-more-posts partial
  // a learned reload URL fetches; one shared object per sub, kept across loads
  const SUBINFO = 'rbe-fast-subinfo';
  const subInfo = new Map();
  function saveSubs() {
    try { localStorage.setItem(SUBINFO, JSON.stringify([...subInfo.entries()].slice(-40))); } catch {}
  }
  function subOf(name, fresh) {
    if (!name) return null;
    const k = name.toLowerCase();
    if (!subInfo.size) { try { for (const [n, v] of JSON.parse(localStorage.getItem(SUBINFO) || '[]')) if (v && v.id) subInfo.set(n, v); } catch {} }
    if (fresh) {
      const s = subInfo.get(k);
      if (s) Object.assign(s, fresh); else subInfo.set(k, fresh);
      saveSubs();
    }
    return subInfo.get(k) || null;
  }
  // before 1.10.14 an author's picture could be stored as the sub's: drop those
  const recent = () => { try { const a = JSON.parse(localStorage.getItem(RECENT) || '[]'); if (!Array.isArray(a)) return []; const seen = new Set(); return a.filter(x => x && typeof x.n === 'string' && !seen.has(x.n.toLowerCase()) && seen.add(x.n.toLowerCase())).map(x => (/snoovatar|profileIcon|avatars\/defaults/.test(x.i) ? { n: x.n, i: '' } : x)).slice(0, 15); } catch { return []; } };
  function remember(name, icon) {
    if (!name || /^(popular|all)$/i.test(name) || name.includes('+')) return;
    const all = recent(), same = x => x.n.toLowerCase() === name.toLowerCase();
    const old = all.find(same), a = all.filter(x => !same(x));
    a.unshift({ n: name, i: icon || (old && old.i) || '' });
    try { localStorage.setItem(RECENT, JSON.stringify(a.slice(0, 15))); } catch {}
  }

  // the picture of a sub view: from its page header, else from a post of a feed that shows it
  const subPicOf = v => (v.sub && v.sub.icon) || (v.posts.find(p => p.subIcon && p.subName.toLowerCase() === v.route.sub.toLowerCase()) || {}).subIcon || '';

  // ---------- views ----------
  function newView(r) {
    return { url: r.url, route: r, posts: [], byId: new Map(), seen: new Set(), next: '', sub: null, user: null, heights: new Map(), y: 0,
      loading: false, done: false, err: '', started: false };
  }
  function addPosts(v, posts) {
    const hide = RBE.settings.nsfwMode === 'hide';
    const fresh = [];
    for (const p of posts) {
      if (hide && p.nsfw) continue;
      if (p.vote) { /* Reddit's own state wins over ours from an earlier page */ }
      v.posts.push(p); v.byId.set(p.id, p); fresh.push(p);
    }
    if (v === view && list) list.append(fresh.map(p => ({ key: p.id, post: p })));
    return fresh.length;
  }

  // ---------- data ----------
  async function loadFirst(v) {
    if (v.started) return;
    v.started = true;
    v.loading = true; foot();
    // temporary: in Zen the landed Home is fetched again (2026-12-30); record what the choice saw on this load's first view
    const why = document.documentElement.hasAttribute('data-rbe-first') ? null : { url: v.url, landed: landedUrl,
      here: location.pathname + location.search, feed: !!fast.parse.isFeedPage(document), ready: document.readyState };
    if (why) document.documentElement.setAttribute('data-rbe-first', JSON.stringify(why));
    const r = await fast.api.first(v.url, { seen: v.seen, allowLanded: v.url === landedUrl });
    if (why) document.documentElement.setAttribute('data-rbe-first', JSON.stringify(Object.assign(why, { kind: r.kind, posts: r.posts.length })));
    v.loading = false;
    take(v, r, true);
  }
  async function loadMore(v = view) {
    if (!v || v.loading || v.done || !v.next) return false;
    if (fast.api.pausedFor()) { v.err = 'rate'; foot(); setTimeout(() => { v.err = ''; loadMore(v); }, fast.api.pausedFor() + 200); return false; }
    v.loading = true; v.err = ''; foot();
    const r = await fast.api.page(v.next, { seen: v.seen });
    v.loading = false;
    return take(v, r, false);
  }
  function take(v, r, isFirst) {
    if (r.ok) {
      if (isFirst && r.moved) retarget(v, r.moved);
      if (r.sub) v.sub = subOf(r.sub.name, r.sub);
      else if (!v.sub && v.route.key === 'sub') v.sub = subOf(v.route.sub);
      if (r.user) v.user = r.user;
      const n = addPosts(v, r.posts);
      v.next = r.next || '';
      v.done = !v.next;
      if (isFirst && v === view) { header(); if (v.route.key === 'sub') remember(v.route.sub, subPicOf(v)); }
      log(isFirst ? 'first page' : 'page', v.url, '+' + n, 'posts', r.counts ? '(ads dropped ' + r.counts.ads + ')' : '', v.done ? 'end' : '');
      foot();
      // a page whose posts were all dupes/ads: keep going while the list is short
      if (!isFirst && n === 0 && !v.done && v === view) setTimeout(() => list && list.refresh(), 0);
      return n > 0;
    }
    if (r.kind === 'rate' || r.kind === 'paused') {
      v.err = 'rate'; foot();
      setTimeout(() => { if (v.err === 'rate') { v.err = ''; isFirst ? (v.started = false, loadFirst(v)) : loadMore(v); } }, fast.api.pausedFor() + 300);
      return false;
    }
    if (r.kind === 'drift' || r.kind === 'open') { giveBack(v.route, r.why || r.kind); return false; }
    if (r.kind === 'auth') { v.err = 'auth'; foot(); return false; }
    v.err = r.why || r.kind; foot();
    if (isFirst) v.started = false;
    return false;
  }

  // Reddit redirected the route (/r/all/ → /): the view becomes the route it landed on
  function retarget(v, url) {
    const nr = fast.routeOf(url);
    if (!nr) return;
    views.delete(v.url);
    v.route = nr; v.url = nr.url;
    views.set(nr.url, v);
    if (v === view) {
      route = nr;
      try { history.replaceState({ rbe: 1 }, '', nr.url); } catch {}
      document.documentElement.setAttribute('data-rbe-fast', nr.key);
      rail();
    }
  }

  // A route Reddit changed under us: Reddit's own page takes it back for the session
  // Profiles and searches fail one at a time (a suspended or NSFW-gated user, a 404): that page alone goes to Reddit
  // (?rbe=native: this load only), the route stays ours.
  // Reddit's own page for `url` (or this one): with the extension's Zero-JS rules on, this tab is unblocked first
  // (ext/bridge-reddit.js) so Reddit's app loads with it
  function loadNative(url, why) {
    const z = RBE.ext && typeof RBE.ext.nativeLoad === 'function' ? RBE.ext : null;
    if (z && z.nativeLoad(url, why)) return true;
    if (url) location.assign(url); else location.reload();
    return false;
  }
  const zeroJs = () => !!(RBE.ext && typeof RBE.ext.blocking === 'function' && RBE.ext.blocking());

  function giveBack(r, why) {
    const soft = r.key === 'user' || r.key === 'search';
    if (!soft) fast.fail(r.key, why);
    else console.warn('[RBE fast] showing Reddit’s own page for', r.url, '(' + why + ')');
    RBE.toast(soft ? 'Showing Reddit’s own page' : 'Reddit changed something; showing its own page');
    if (!zeroJs() && r.url === landedUrl && (onLanded() || (soft && urlOf() === landedUrl))) { unmountForNative(); if (soft) fast.api.breaker.reset('feed'); return; }
    if (soft) { const u = new URL(r.url, location.origin); u.searchParams.set('rbe', 'native'); loadNative(u.pathname + u.search, 'give-back'); return; }
    loadNative('', 'give-back');
  }

  // ---------- layout numbers ----------
  function measure() {
    const w = ui.list ? ui.list.getBoundingClientRect().width : 0;
    if (w > 100) colW = w;
    const m = +RBE.settings.presets?.maxMediaHeight || 0;
    cap = Math.round(m > 0 ? m : Math.min(640, Math.max(320, innerHeight * 0.7)));
  }
  const ctx = () => ({ colW, cap, state, route });

  // ---------- list ----------
  function mountList() {
    list = fast.vlist({
      el: ui.list,
      overscan: 1.2,
      estimate: row => R().estimate(row.post, ctx()),
      mount(row, node) { node.replaceChildren(R().card(row.post, ctx())); if (row.post.id === sel) node.firstChild.classList.add('sel'); watchAuto(node, row.post); },
      unmount(node) { unwatchAuto(node); const v = node.querySelector('video'); if (v) RBE.destroyVideos(node); },
      onNearEnd: () => loadMore()
    });
  }
  function showView(v, y) {
    view = v;
    route = v.route;
    measure();
    list.setRows(v.posts.map(p => ({ key: p.id, post: p })), v.heights);
    header(); foot(); rail();
    setTitle();
    if (ui.search) ui.search.value = route.key === 'search' ? route.q : '';
    scrollTo({ top: y || 0, behavior: 'instant' });
    list.refresh();
    if (!v.started) loadFirst(v);
  }

  function setTitle() {
    if (!route) return;
    document.title = route.key === 'home' ? 'Reddit' : route.key === 'user' ? 'u/' + route.user + ' - Reddit'
      : route.key === 'search' ? route.q + ' - Reddit search' : 'r/' + route.sub;
  }
  document.addEventListener('rbe-viewer-closed', () => { if (mounted && fast.owns()) setTitle(); });

  // ---------- header, rail, foot ----------
  function header() {
    if (!ui.head) return;
    const r = route, s = view && view.sub;
    const tabs = [['/', 'Home'], ['/r/popular/', 'Popular']];     // /r/all/ now redirects to Home
    ui.tabs.replaceChildren(...tabs.map(([u, t]) => h('a', { class: 'tab' + (activeTab(u) ? ' on' : ''), href: u, 'data-go': '' }, t)));
    if (r.key === 'user') { ui.head.replaceChildren(...userHeader(r, view.user)); return; }
    if (r.key === 'search') { ui.head.replaceChildren(...searchHeader(r)); return; }
    if (r.key !== 'sub') { ui.head.replaceChildren(); return; }
    const name = s && s.name && s.name.toLowerCase() === r.sub.toLowerCase() ? s.name : r.sub;
    const icon = subPicOf(view);
    const meta = s && s.name ? [s.weekly ? RBE.num(s.weekly) + ' weekly visitors' : '', s.contributions ? RBE.num(s.contributions) + ' weekly contributions' : ''].filter(Boolean).join(' · ') : '';
    const special = /^(popular|all)$/i.test(r.sub) || r.sub.includes('+');
    const base = '/r/' + r.sub + '/';
    const sorts = [['', 'Best'], ['hot', 'Hot'], ['new', 'New'], ['top', 'Top'], ['rising', 'Rising']];
    ui.head.replaceChildren(...[         // replaceChildren prints a null as the text "null": filtered below
      special ? null : h('div', { class: 'subhdr' },
        R().icon(name, icon, 56),
        h('div', { class: 'grow' }, h('h1', null, 'r/' + name), meta ? h('div', { class: 'meta' }, meta) : null,
          s && s.title && s.title !== name ? h('div', { class: 'meta' }, s.title) : null),
        s && s.id ? h('button', { class: 'join' + (s.joined ? ' on' : ''), 'data-act': 'join' }, s.joined ? 'Joined' : 'Join') : null),
      h('div', { class: 'sorts' }, ...sorts.filter(([k]) => !(special && k === '')).map(([k, t]) => {
        const on = (r.sort || (special ? 'hot' : '')) === k;
        return h('a', { class: 'chip' + (on ? ' on' : ''), href: base + (k ? k + '/' : ''), 'data-go': '' }, t);
      }))].filter(Boolean));
  }
  function userHeader(r, u) {
    const name = (u && u.name) || r.user;
    const since = u && u.cake ? new Date(u.cake) : null;
    const meta = u ? [u.karma ? RBE.num(u.karma) + ' karma' : '', u.contributions ? RBE.num(u.contributions) + ' contributions' : '',
      since && !isNaN(since) ? 'since ' + since.toLocaleDateString(undefined, { year: 'numeric', month: 'short' }) : ''].filter(Boolean).join(' · ') : '';
    const base = R().userPath(r.user);
    const tabs = [['', 'Overview'], ['submitted', 'Posts'], ['comments', 'Comments']];
    return [
      h('div', { class: 'subhdr' },
        R().icon('u/' + name, u && u.icon, 56),
        h('div', { class: 'grow' },
          h('h1', null, u && u.display && u.display !== name ? u.display : 'u/' + name),
          u && u.display && u.display !== name ? h('div', { class: 'meta' }, 'u/' + name) : null,
          meta ? h('div', { class: 'meta' }, meta) : null,
          u && u.description ? h('div', { class: 'desc' }, u.description) : null)),
      h('div', { class: 'sorts' }, ...tabs.map(([k, t]) => h('a', { class: 'chip' + (r.tab === k ? ' on' : ''), href: base + (k ? k + '/' : ''), 'data-go': '' }, t)))
    ];
  }
  // a search URL from the current one with some params changed
  function searchUrl(r, set) {
    const u = new URL(r.url, location.origin);
    for (const [k, v] of Object.entries(set)) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
    return u.pathname + u.search;
  }
  function searchHeader(r) {
    const sorts = [['', 'Relevance'], ['hot', 'Hot'], ['top', 'Top'], ['new', 'New'], ['comments', 'Comments']];
    const times = [['', 'All time'], ['year', 'Year'], ['month', 'Month'], ['week', 'Week'], ['day', 'Today'], ['hour', 'Hour']];
    // Reddit's other result tabs stay its own pages (a page load)
    const other = [['communities', 'Communities'], ['comments', 'Comments'], ['people', 'People']]
      .map(([t, label]) => h('a', { class: 'chip ext', href: '/search/?' + new URLSearchParams({ q: r.q, type: t }), title: 'Reddit’s own page' }, label + ' ↗'));
    const timed = r.sort === 'top' || r.sort === 'comments' || (!r.sort && r.time);
    return [
      h('div', { class: 'qhdr' }, h('h1', { dir: 'auto' }, 'Results for “' + r.q + '”'),
        h('div', { class: 'meta' }, r.sub ? h('span', null, 'in r/' + r.sub + ' · ', h('a', { class: 'lnk', href: '/search/?' + new URLSearchParams({ q: r.q, type: 'posts' }), 'data-go': '' }, 'search all of Reddit')) : 'Posts')),
      h('div', { class: 'sorts' },
        ...sorts.map(([k, t]) => h('a', { class: 'chip' + (r.sort === k || (!r.sort && k === '') ? ' on' : ''), href: searchUrl(r, { sort: k, t: k === 'top' || k === 'comments' ? r.time : '' }), 'data-go': '' }, t)),
        h('span', { class: 'gap' }), ...other),
      timed ? h('div', { class: 'sorts' }, ...times.map(([k, t]) => h('a', { class: 'chip' + (r.time === k ? ' on' : ''), href: searchUrl(r, { t: k }), 'data-go': '' }, t))) : null
    ].filter(Boolean);
  }
  const activeTab = u => (u === '/' ? route.key === 'home' : route.key === 'sub' && ('/r/' + route.sub.toLowerCase() + '/') === u);
  // joined communities (Reddit's own left-nav partial, cached by fast.api); favourites first, then A–Z
  let comms = null, hover = null;
  const COMM_OPEN = 'rbe-fast-rail-comm';
  const commOpen = () => { try { return localStorage.getItem(COMM_OPEN) !== '0'; } catch { return true; } };
  function loadComms(force) {
    fast.api.communities({ force }).then(l => { if (l) { comms = l; if (mounted) rail(); } });
  }
  function rail() {
    if (!ui.rail) return;
    const item = (u, label, icon, on, fav) => h('a', { class: 'ri' + (on ? ' on' : ''), href: u, 'data-go': '' }, icon, h('span', { class: 'rn' }, label), fav ? h('span', { class: 'fav', title: 'Favourite' }, '★') : null);
    const cur = route.key === 'sub' ? route.sub.toLowerCase() : '';
    const cs = comms ? comms.slice().sort((a, b) => (b.fav - a.fav) || a.n.localeCompare(b.n, undefined, { sensitivity: 'base' })) : [];
    const open = commOpen();
    // replaceChildren writes a null out as the text "null": drop the empty sections
    ui.rail.replaceChildren(...[
      item('/', 'Home', h('span', { class: 'ic' }, RBE.icon('home', '⌂')), route.key === 'home'),
      item('/r/popular/', 'Popular', h('span', { class: 'ic' }, RBE.icon('popular', '↗')), cur === 'popular'),
      recent().length ? h('h4', { class: 'rhd' }, h('span', null, 'Recent'), h('button', { class: 'clr', 'data-act': 'clear-recent', title: 'Clear recent communities' }, 'Clear')) : null,
      // a visit that stored no picture: the joined list may have it
      ...recent().map(x => item('/r/' + x.n + '/', 'r/' + x.n, R().icon(x.n, x.i || ((cs.find(c => c.n.toLowerCase() === x.n.toLowerCase()) || {}).i)), cur === x.n.toLowerCase())),
      cs.length ? h('button', { class: 'rh', 'data-act': 'comms', 'aria-expanded': String(open) }, h('span', null, 'Communities'), h('span', { class: 'cnt' }, cs.length + ' ' + (open ? '▾' : '▸'))) : null,
      ...(open ? cs.map(x => item('/r/' + x.n + '/', 'r/' + x.n, R().icon(x.n, x.i), cur === x.n.toLowerCase(), x.fav)) : [])].filter(Boolean));
  }
  function foot() {
    if (!ui.foot || !view) return;
    const v = view;
    let c;
    if (v.err === 'rate') c = h('div', { class: 'banner' }, 'Reddit is rate-limiting; waiting…', h('div', { class: 'spin' }));
    else if (v.err === 'auth') c = h('div', { class: 'banner' }, 'Signed out.', h('a', { class: 'lnk', href: '/login/' }, 'Sign in on Reddit'));
    else if (v.err) c = h('div', { class: 'banner' }, 'Couldn’t load more (' + v.err + ').', h('button', { class: 'lnk', 'data-act': 'retry' }, 'Retry'));
    else if (v.loading) c = h('div', { class: 'spin' });
    else if (v.done && v.posts.length) c = h('div', null, 'You’ve reached the end.');
    else if (v.done) c = h('div', null, v.route.key === 'search' ? 'No results.' : 'No posts here.');
    else c = null;
    ui.foot.replaceChildren(...[c].filter(Boolean));
  }

  // ---------- navigation ----------
  function go(url, push = true) {
    const r = fast.routeOf(url);
    if (!r || !fast.owns(url)) { loadNative(url, 'not-owned'); return; }
    if (r.key === 'post') { openThread(r); return; }
    if (view) view.y = scrollY;
    closeOverlays();
    if (push) history.pushState({ rbe: 1 }, '', r.url);
    if (push && ui.ntf) ui.ntf.refresh();
    let v = views.get(r.url);
    if (!v) { v = newView(r); views.set(r.url, v); if (views.size > 10) views.delete(views.keys().next().value); }
    document.documentElement.setAttribute('data-rbe-fast', r.key);
    showView(v, push ? 0 : v.y);
  }
  function closeOverlays() {
    try { if (ui.ntf) ui.ntf.close(); } catch {}
    try { if (hover) hover.close(); } catch {}
    try { if (RBE.lightboxOpen && RBE.lightboxOpen()) RBE.closeLightbox(); } catch {}
    try { if (RBE.viewerOpen && RBE.viewerOpen()) RBE.closeViewer(true); } catch {}
  }

  addEventListener('popstate', e => {
    if (!mounted) return;
    const r = fast.routeOf();
    let st = null;
    try { st = history.state; } catch {}
    // a route we do not own: Reddit's router never saw this entry (main-world-api.js keeps navigate events from it
    // while we own the page), so it is a page load
    const a = document.documentElement.getAttribute('data-rbe-fast');
    if (!r || !fast.owns()) { if ((st && st.rbe === 1) || (a && a !== 'native')) { e.stopImmediatePropagation(); loadNative('', 'popstate'); } return; }
    e.stopImmediatePropagation();
    if (r.key === 'post') { if (st && st.rbeViewer && !RBE.viewerOpen()) openThread(r, true); return; }
    if (view && view.url === r.url) return;
    go(r.url, false);
  }, true);

  // ---------- threads (M4) ----------
  // The drawer for a comments-page route; its history entry (viewer.js pushes one) carries the thread URL
  function openThread(r, adopt) {
    const mode = RBE.fastViewerMode();
    pauseOurs();
    closeOverlays();
    RBE.openViewer(r.url, null, mode === 'inline' ? 'side' : mode, { adopt });
    try { if (history.state && history.state.rbeViewer) history.replaceState(Object.assign({}, history.state, { rbe: 1 }), '', r.url); } catch {}
  }

  // ---------- escape hatch ----------
  function toNative() {
    pauseOurs();
    closeOverlays();
    fast.escape(true);
    if (!zeroJs() && onLanded()) { unmountForNative(); return; }
    loadNative('', 'to-native');
  }
  function unmountForNative() {
    if (view) view.y = scrollY;
    document.documentElement.setAttribute('data-rbe-fast', 'native');
    RBE.feedSource = null;
    pill();
  }
  function toFast() {
    fast.escape(false);
    // still on the page Fast UI left (Reddit's own app didn't navigate): show it again, no reload
    const r = fast.routeOf();
    if (mounted && view && r && r.url === view.url && fast.owns()) {
      const b = document.getElementById('rbe-fast-pill'); if (b) b.remove();
      document.documentElement.setAttribute('data-rbe-fast', r.key);
      RBE.feedSource = provider();
      scrollTo({ top: view.y || 0, behavior: 'instant' });
      list && list.refresh();
      return;
    }
    const u = new URL(location.href);
    if (u.searchParams.get('rbe') === 'native') { u.searchParams.delete('rbe'); location.replace(u.href); return; }
    location.reload();
  }
  // a small way back while escaped
  function pill() {
    if (!RBE.settings.fastUi || !fast.isEscaped() || document.getElementById('rbe-fast-pill')) return;
    const b = h('button', { id: 'rbe-fast-pill', class: 'rbe-root', 'data-rbe-ui': '', title: 'Back to Fast UI (Alt+Shift+R)',
      style: { position: 'fixed', right: '16px', bottom: '16px', zIndex: 2147483000, padding: '8px 14px', borderRadius: '999px',
        border: '0', background: '#ff4500', color: '#fff', font: '600 13px system-ui, sans-serif', cursor: 'pointer', boxShadow: '0 4px 16px rgba(0,0,0,.35)' },
      onclick: toFast }, '⚡ Fast UI');
    document.documentElement.append(b);
  }

  // ---------- actions ----------
  const postOf = id => view && view.byId.get(id);
  // comments on a profile: no vote/save/hide shapes learned for them yet
  const isPost = id => { const p = postOf(id); return !!p && p.kind !== 'comment'; };
  function rerenderActions(id) {
    const node = list && list.nodes().find(n => n._key === id);
    const p = postOf(id);
    const old = node && node.querySelector('.act');
    if (old && p) old.replaceWith(R().actions(p, ctx()));
  }
  function rerender(id) {
    const node = list && list.nodes().find(n => n._key === id);
    const p = postOf(id);
    if (node && p) { unwatchAuto(node); RBE.destroyVideos(node); node.replaceChildren(R().card(p, ctx())); if (id === sel) node.firstChild.classList.add('sel'); watchAuto(node, p); }
  }

  // A thread was loaded (viewer, lightbox panel, hover prefetch): image and link posts get their body, which the
  // feed's markup leaves out. Added to the card in place, so a video playing in it keeps playing.
  RBE.onThread = post => {
    const p = mounted && postOf(post.name);
    const body = (post.crosspost_parent_list?.[0] || post).selftext_html;
    if (!p || p.text || !body) return;
    p.text = body;
    const card = list && list.nodes().find(n => n._key === p.id)?.firstChild;
    if (!card || state.hidden.has(p.id)) return;
    const el = R().textEl(p, card.querySelector(':scope > .media'));
    if (el) card.insertBefore(el, card.querySelector(':scope > .linkcard, :scope > .act'));
  };

  // ---------- autoplay: a video / GIF (Reddit-hosted, or a RedGIFs player) starts once it is mostly on screen ----------
  // One at a time: a dwell skips cards scrolled past; video.js pauses ours as they leave (videoPauseOffscreen); a
  // RedGIFs frame that leaves goes back to its poster so frames never pile up in the overscan.
  const autoOn = () => RBE.settings.fastAutoplay !== false && RBE.settings.videoMode !== 'off';
  const autoKind = p => {
    if (p.kind === 'comment' || !p.media) return '';
    if (p.media.video) return 'video';
    const e = R().embedOf(p);
    return e && e.site === 'RedGIFs' ? 'gif' : '';
  };
  // The card nearest the middle of the screen wins once scrolling settles, so one just entering at an edge never
  // takes over from the one being watched.
  let autoIO = null, autoT = 0;
  const autoVis = new Map();   // node → its media box, while ≥60% of it is on screen
  function watchAuto(node, p) {
    if (!autoOn() || typeof IntersectionObserver !== 'function' || !autoKind(p)) return;
    const box = node.querySelector('.media');
    if (!box || box.classList.contains('blur')) return;   // a veiled NSFW / spoiler card waits for its click
    autoIO = autoIO || bbZone.observer(onAuto, { threshold: [0, 0.6, 0.8, 1] });
    node._autoBox = box;
    autoIO.observe(box);
  }
  function unwatchAuto(node) {
    autoVis.delete(node);
    if (autoIO && node._autoBox) autoIO.unobserve(node._autoBox);
    node._autoBox = null;
  }
  const scheduleAuto = () => { clearTimeout(autoT); autoT = setTimeout(pickAuto, 350); };
  addEventListener('scroll', () => { if (autoVis.size > 1) scheduleAuto(); }, { passive: true });
  function onAuto(entries) {
    for (const e of entries) {
      const node = e.target.closest('.card') && e.target.closest('.card').parentNode;
      if (!node || node._autoBox !== e.target || !e.target.isConnected) continue;
      if (e.intersectionRatio >= 0.6) autoVis.set(node, e.target);
      else {
        autoVis.delete(node);
        const p = postOf(node._key);
        if (node._autoPlayed && !e.isIntersecting && p && autoKind(p) === 'gif' && node.querySelector('.media.playing iframe')) {
          node._autoPlayed = false;
          rerender(node._key);   // the frame stops; its poster (and this observer) come back
        }
      }
    }
    scheduleAuto();
  }
  function pickAuto() {
    if (!autoOn() || document.hidden) return;
    if ((RBE.viewerOpen && RBE.viewerOpen()) || (RBE.lightboxOpen && RBE.lightboxOpen())) return;
    const mid = bbZone.mid();
    let best = null, bd = Infinity;
    for (const [node, box] of autoVis) {
      if (!box.isConnected || node._autoBox !== box) { autoVis.delete(node); continue; }
      const r = box.getBoundingClientRect(), d = Math.abs((r.top + r.bottom) / 2 - mid);
      if (d < bd) { bd = d; best = node; }
    }
    if (!best) return;
    // scrolled back to a card we paused on the way out: it plays on
    const was = best.querySelector('.media video');
    if (was && was.dataset.rbeOffPaused && was.paused && !was.ended) { delete was.dataset.rbeOffPaused; was.play().catch(() => {}); }
    if (best.querySelector('.media.playing, .media video')) return;
    const p = postOf(best._key);
    if (!p) return;
    best._autoPlayed = true;
    playInline(best, p, true);
    // a RedGIFs player replaces the box: watch the player instead, so leaving the screen is still seen
    const nb = best.querySelector('.media');
    if (nb && nb !== best._autoBox && autoIO) { autoIO.unobserve(best._autoBox); best._autoBox = nb; autoIO.observe(nb); }
  }
  const unlearned = what => RBE.toast(`${what} once on Reddit's own page (Alt+Shift+R) so Fast UI can learn how`);
  async function vote(id, dir) {
    const p = postOf(id);
    if (!p || p.kind === 'comment') return;
    const prev = p.vote, next = prev === dir ? 0 : dir;
    p.vote = next; p.score += next - prev;
    rerenderActions(id);
    const r = await fast.writes.vote(id, next);
    if (!r.ok) {
      p.vote = prev; p.score -= next - prev; rerenderActions(id);
      if (r.why === 'unlearned') unlearned('Vote'); else RBE.toast('Vote failed: ' + r.why);
    }
  }
  async function save(id) {
    if (!isPost(id)) return;
    const on = !state.saved.has(id);
    on ? state.saved.add(id) : state.saved.delete(id);
    rerenderActions(id);
    const r = await fast.writes.save(id, on);
    if (!r.ok) {
      on ? state.saved.delete(id) : state.saved.add(id); rerenderActions(id);
      if (r.why === 'unlearned') unlearned('Save a post'); else RBE.toast('Save failed: ' + r.why);
    } else RBE.toast(on ? 'Saved' : 'Removed from saved');
  }
  async function hide(id, on) {
    if (!isPost(id)) return;
    on ? state.hidden.add(id) : state.hidden.delete(id);
    rerender(id);
    const r = await fast.writes.hide(id, on);
    if (!r.ok) {
      on ? state.hidden.delete(id) : state.hidden.add(id); rerender(id);
      if (r.why === 'unlearned') unlearned('Hide a post'); else RBE.toast('Hide failed: ' + r.why);
    }
  }
  async function join() {
    const s = view && view.sub;
    if (!s || !s.id) return;
    const on = !s.joined;
    s.joined = on; header();
    const r = await fast.writes.join(s.id, on);
    if (!r.ok) {
      s.joined = !on; header();
      if (r.why === 'unlearned') unlearned('Join a community'); else RBE.toast((on ? 'Join' : 'Leave') + ' failed: ' + r.why);
    } else {
      saveSubs(); RBE.toast(on ? 'Joined r/' + s.name : 'Left r/' + s.name);
      fast.api.setJoined(s, on);
      if (comms) { comms = comms.filter(x => x.n.toLowerCase() !== s.name.toLowerCase()); if (on) comms.push({ n: s.name, id: s.id, fav: false, i: s.icon || '' }); rail(); }
    }
  }

  // Join / Leave from a community hover card: the same learned write as the sub header's button
  async function joinFromCard(m, on) {
    const r = await fast.writes.join(m.id, on);
    if (!r.ok) { if (r.why === 'unlearned') unlearned('Join a community'); else RBE.toast((on ? 'Join' : 'Leave') + ' failed: ' + r.why); return false; }
    RBE.toast((on ? 'Joined r/' : 'Left r/') + m.name);
    const s = subOf(m.name);
    if (s) { s.joined = on; saveSubs(); }
    fast.api.setJoined(s || { name: m.name, id: m.id, icon: m.icon }, on);
    if (view && view.sub && view.sub.name.toLowerCase() === m.name.toLowerCase()) { view.sub.joined = on; header(); }
    if (comms) { comms = comms.filter(x => x.n.toLowerCase() !== m.name.toLowerCase()); if (on) comms.push({ n: m.name, id: m.id, fav: false, i: m.icon || '' }); rail(); }
    return true;
  }

  // pause every video of ours but one; a pending start (hls.js still loading) is dropped too, so it cannot start later
  function pauseOurs(keep) { if (sr) sr.querySelectorAll('video').forEach(v => { if (v === keep) return; delete v.dataset.rbeWantPlay; try { v.pause(); } catch {} }); }

  function openPost(p, context) {
    if (!p) return;
    state.seen.add(p.id);
    select(p.id, false);
    const mode = RBE.fastViewerMode();
    pauseOurs();
    if (p.kind === 'comment') {
      const url = context ? p.permalink.replace(/\?.*$/, '') : p.postPermalink;
      if (mode === 'off') { loadNative(context ? p.permalink : url, 'post'); return; }
      RBE.openViewer(url, null, mode === 'inline' ? 'side' : mode === 'lightbox' ? 'modal' : mode);
      return;
    }
    if (mode === 'off') { loadNative(p.permalink, 'post'); return; }
    if (mode === 'lightbox' && RBE.openLightbox && RBE.settings.lightbox !== false) { openLb(p, 0); return; }
    RBE.openViewer(p.permalink, null, mode === 'lightbox' ? 'modal' : mode);
  }
  function openLb(p, index) {
    if (!RBE.openLightbox || RBE.settings.lightbox === false || p.kind === 'comment') { openPost(p); return; }
    pauseOurs();
    state.seen.add(p.id);
    RBE.openLightbox({ postId: p.id, index: index || 0, scope: 'feed' });
  }
  // A provider player (RedGIFs, YouTube, …) in the card itself; its source stays one click away (new tab)
  function playEmbed(box, p, emb, auto) {
    const src = RBE.safeFrameSrc(emb.src);
    if (!src) { if (!auto) openLb(p, 0); return; }
    pauseOurs();
    let u = src;
    try { const x = new URL(src); if (/youtube(-nocookie)?\.com$/.test(x.hostname)) { x.searchParams.set('autoplay', '1'); u = x.href; } } catch {}
    const frame = h('iframe', { class: 'fg', src: u, title: emb.site || 'Embedded video', allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true, referrerpolicy: 'no-referrer-when-downgrade' });
    const holder = h('div', { class: 'media playing', style: { height: box.style.height } }, frame);
    box.replaceWith(holder);
  }
  function playInline(node, p, auto) {
    const m = p.media && p.media.video;
    const box = node.querySelector('.media');
    if (auto && (!box || box.classList.contains('playing') || box.querySelector('video'))) return;
    const emb = !m && box && R().embedOf(p);
    if (emb && RBE.settings.videoMode !== 'off') { playEmbed(box, p, emb, auto); return; }
    if (!m || !box || RBE.settings.videoMode === 'off') { openLb(p, 0); return; }
    pauseOurs();
    const v = h('video', { class: 'fg', poster: m.poster || null, controls: true, playsinline: true });
    v.dataset.rbeOwn = '1';
    v.addEventListener('playing', () => pauseOurs(v));   // one at a time, whichever started last
    box.replaceChildren(v);
    RBE.attachRedditVideo(v, { type: 'rvideo', hls: m.hls, fallback: m.mp4 || '', poster: m.poster || '', gif: !!m.gif });
    RBE.setupOwnVideo(v);
  }

  function onClick(e) {
    if (e.button !== 0) return;
    const path = e.composedPath();
    const inShadow = n => n && n.getRootNode && n.getRootNode() === sr;
    const el = path.find(n => n.nodeType === 1 && inShadow(n) && (n.hasAttribute('data-act') || n.hasAttribute('data-go')));
    const cardEl = path.find(n => n.nodeType === 1 && inShadow(n) && n.classList && n.classList.contains('card'));
    const id = cardEl && cardEl.getAttribute('data-id');
    const p = id && postOf(id);
    const mod = e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;
    if (el && el.hasAttribute('data-go')) {
      if (mod) return;
      e.preventDefault();
      go(new URL(el.getAttribute('href'), location.origin).pathname + new URL(el.getAttribute('href'), location.origin).search);
      return;
    }
    const act = el && el.getAttribute('data-act');
    if (act === 'out' || ((act === 'open' || act === 'play') && mod && el.tagName === 'A')) return;          // the browser's own link handling
    if (!act && path.some(n => n.nodeType === 1 && inShadow(n) && n.tagName === 'A')) return;   // user links: a page load
    if (!act && !p) return;
    const sel2 = getSelection && String(getSelection());
    if (!act && sel2 && sel2.length > 2) return;
    e.preventDefault();
    switch (act) {
      case 'up': return vote(id, 1);
      case 'down': return vote(id, -1);
      case 'save': return save(id);
      case 'hide': return hide(id, true);
      case 'unhide': return hide(id, false);
      case 'discord': return RBE.copyEmbed(p.permalink, p);
      case 'fox': return RBE.copyFox(p.permalink, p);
      case 'join': return join();
      case 'retry': view.err = ''; return view.started ? loadMore() : loadFirst(view);
      case 'native': return toNative();
      case 'clear-recent': try { localStorage.removeItem(RECENT); } catch {} return rail();
      case 'comms': try { localStorage.setItem(COMM_OPEN, commOpen() ? '0' : '1'); } catch {} return rail();
      case 'settings': return RBE.openSettingsPanel && RBE.openSettingsPanel();
      case 'reveal': state.revealed.add(id); return rerender(id);
      case 'play': return playInline(cardEl.parentElement, p);
      case 'media': {
        if (cardEl.querySelector('.media.blur')) { state.revealed.add(id); return rerender(id); }
        return openLb(p, 0);
      }
      case 'context': return openPost(p, true);
      case 'open': default: return openPost(p);
    }
  }

  // ---------- selection + keys ----------
  function select(id, scroll) {
    if (sel && sel !== id) list.nodes().forEach(n => { if (n._key === sel && n.firstChild) n.firstChild.classList.remove('sel'); });
    sel = id;
    const node = list.nodes().find(n => n._key === id);
    if (node && node.firstChild) node.firstChild.classList.add('sel');
    if (scroll) reveal(id, 'start');
  }
  function reveal(id, how) {
    const off = list.offsetOf(id);
    if (off == null) return;
    const top = ui.list.getBoundingClientRect().top + scrollY + off;
    const y = how === 'center' ? top - innerHeight / 3 : top - (parseInt(getComputedStyle(host).getPropertyValue('--top')) || 52) - 8;
    scrollTo({ top: Math.max(0, y), behavior: 'instant' });
  }
  function current() {
    if (sel && view.byId.has(sel)) {
      const n = list.nodes().find(x => x._key === sel);
      if (n) { const r = n.getBoundingClientRect(); if (r.bottom > 60 && r.top < innerHeight) return sel; }
    }
    // the first card whose top is below the top bar
    const nodes = list.nodes().map(n => [n, n.getBoundingClientRect()]).filter(([, r]) => r.bottom > 70).sort((a, b) => a[1].top - b[1].top);
    return nodes.length ? nodes[0][0]._key : '';
  }
  function step(dir) {
    const rows = view.posts;
    const cur = current();
    let i = rows.findIndex(p => p.id === cur);
    if (!sel || sel !== cur) i = dir > 0 ? i - 1 : i + 1;
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + dir))];
    if (next) select(next.id, true);
    if (dir > 0 && rows.length - i < 6) loadMore();
  }
  function onKey(e) {
    if (!mounted || document.documentElement.getAttribute('data-rbe-fast') === 'native') {
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyR' && fast.isEscaped()) { e.preventDefault(); toFast(); }
      return;
    }
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyR') { e.preventDefault(); e.stopImmediatePropagation(); toNative(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((RBE.viewerOpen && RBE.viewerOpen()) || (RBE.lightboxOpen && RBE.lightboxOpen())) return;
    const t = e.composedPath()[0];
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.getElementById('rbe-settings-panel') || document.querySelector('.rbe-panel-open')) return;
    // the notifications popout: Enter and Esc are its own, no card moves or votes under it
    if (ui.ntf && ui.ntf.isOpen()) { if (/^[a-z]$/i.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); } return; }
    const id = () => current();
    const k = e.key;
    let done = true;
    if (k === 'j') step(1);
    else if (k === 'k') step(-1);
    else if (k === 'o' || k === 'Enter') openPost(postOf(id()));
    else if (k === 'l') { const p = postOf(id()); if (p) openLb(p, 0); }
    else if (k === 'a') { const i = id(); if (i) vote(i, 1); }
    else if (k === 'z') { const i = id(); if (i) vote(i, -1); }
    else if (k === 's') { const i = id(); if (i) save(i); }
    else if (k === 'h') { const i = id(); if (i) hide(i, !state.hidden.has(i)); }
    else if (k === '/') ui.search.focus();
    else if (/^[a-z]$/i.test(k) && !e.shiftKey) done = true;     // other plain letters: never Reddit's hidden hotkeys
    else done = false;
    if (done) { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  // ---------- providers for the viewer and the image viewer ----------
  function provider() {
    const want = () => RBE.settings.lightboxPosts || 'all';
    const keep = p => {
      if (state.hidden.has(p.id)) return false;
      const w = want();
      if (w === 'images') return p.kind === 'image' || p.kind === 'gallery' || (p.kind === 'text' && p.media && p.media.items && p.media.items.length > 0);
      if (w === 'media') return p.kind !== 'text' && p.kind !== 'link' ? true : !!(p.media && (p.media.items.length || p.media.video || p.media.embed));
      return true;
    };
    const entry = (p, force) => {
      let items = R().lbItems(p);
      if (!items.length && force) items = [{ type: 'text', link: null }];
      return { id: p.id, data: R().lbData(p), items: items.length ? items : null, forceText: !!force };
    };
    return {
      entries(includeId) { return view.posts.filter(p => p.kind !== 'comment' && (keep(p) || p.id === includeId)).map(p => entry(p, p.id === includeId && !keep(p))); },
      more: async () => { const before = view.posts.length; await loadMore(); return view.posts.length > before; },
      reveal: id => { state.seen.add(id); select(id, false); reveal(id, 'center'); },
      step(permalink, dir) {
        const posts = view.posts.filter(p => p.kind !== 'comment');
        const i = posts.findIndex(p => p.permalink === permalink);
        const next = posts[(i < 0 ? (dir > 0 ? -1 : posts.length) : i) + dir];
        if (!next) { if (dir > 0) loadMore(); return ''; }
        state.seen.add(next.id);
        select(next.id, false);
        reveal(next.id, 'center');
        return next.permalink;
      },
      topBar: () => ui.top
    };
  }

  // ---------- shell ----------
  function colors() {
    const t = fast.palette();
    host.style.cssText = `--bg:${t.bg};--card:${t.card};--hover:${t.hover};--border:${t.border};--text:${t.text};--weak:${t.weak};--accent:${t.accent};color-scheme:${t.dark ? 'dark' : 'light'};visibility:visible!important;display:block`;
    document.documentElement.style.setProperty('--rbe-fast-bg', t.bg);
  }
  function build() {
    host = document.createElement('rbe-fast');
    host.className = 'rbe-root';
    host.setAttribute('data-rbe-ui', '');
    sr = host.attachShadow({ mode: 'open' });
    const css = RBE.FAST_CSS || '';
    try { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); sr.adoptedStyleSheets = [sheet]; }
    catch { sr.append(h('style', null, css)); }
    ui.search = h('input', { type: 'search', placeholder: 'Search Reddit or go to r/…', spellcheck: 'false', autocomplete: 'off' });
    ui.search.addEventListener('keydown', e => {
      if (e.key === 'Escape') { ui.search.blur(); return; }
      if (e.key !== 'Enter') return;
      const q = ui.search.value.trim();
      if (!q) return;
      const m = /^\/?r\/([A-Za-z0-9_+]{2,200})\/?$/i.exec(q);
      ui.search.blur();
      const um = /^\/?u(?:ser)?\/([A-Za-z0-9_-]{2,40})\/?$/i.exec(q);
      if (m) return go('/r/' + m[1] + '/');
      if (um) return go('/user/' + um[1] + '/');
      // in a subreddit (or a search inside one) the search stays in it, like Reddit's own box
      const inSub = route.key === 'sub' && !/^(popular|all)$/i.test(route.sub) && !route.sub.includes('+') ? route.sub : route.key === 'search' ? route.sub : '';
      const p = new URLSearchParams({ q });
      if (inSub) p.set('restrict_sr', '1');
      p.set('type', 'posts');
      go((inSub ? '/r/' + inSub : '') + '/search/?' + p);
    });
    ui.tabs = h('nav', { class: 'tabs' });
    ui.ntf = fast.notifications && fast.writes.signedIn() ? fast.notifications.attach(sr, { go: url => go(url) }) : null;
    ui.top = h('header', { class: 'top' },
      h('a', { class: 'logo', href: '/', 'data-go': '', title: 'Home' }, 'reddit', h('b', null, '⚡')),
      ui.tabs,
      h('div', { class: 'search' }, ui.search),
      ui.ntf ? ui.ntf.button : null,
      h('button', { class: 'tbtn', 'data-act': 'settings', title: 'Better Browsing settings' }, '⚙', h('span', { class: 'lbl' }, 'Settings')),
      h('button', { class: 'tbtn', 'data-act': 'native', title: 'Show Reddit’s own page (Alt+Shift+R)' }, '↩', h('span', { class: 'lbl' }, 'Native Reddit')));
    ui.rail = h('nav', { class: 'rail' });
    ui.head = h('div');
    ui.list = h('div', { class: 'list' });
    ui.foot = h('div', { class: 'foot' });
    sr.append(ui.top, h('div', { class: 'wrap' }, ui.rail, h('main', { class: 'col' }, ui.head, ui.list, ui.foot)));
    sr.addEventListener('click', onClick);
    hover = fast.hover && fast.hover.attach(sr, {
      sub: () => (route && route.key === 'sub' && !/^(popular|all)$/i.test(route.sub) && !route.sub.includes('+') ? route.sub : ''),
      joined: name => (comms ? comms.some(x => x.n.toLowerCase() === name.toLowerCase()) : null),
      subId: name => { const k = name.toLowerCase(), c = comms && comms.find(x => x.n.toLowerCase() === k); return (c && c.id) || (subOf(name) || {}).id || ''; },
      join: (m, on) => joinFromCard(m, on)
    });
    colors();
    document.body.append(host);
  }

  function mount() {
    if (mounted) return;
    const landed = fast.apply();
    if (!landed) { pill(); return; }
    if (!document.body) return;
    // a comments page: the base view under the thread drawer
    const thread = landed.key === 'post' ? landed : null;
    const r = thread ? fast.routeOf(thread.base) : landed;
    if (!r) return;
    // the comments page's own title is generic; its post carries the real one
    const tp = thread && document.querySelector('shreddit-post[post-title]');
    const threadTitle = tp ? tp.getAttribute('post-title') + ' : ' + (thread.sub ? 'r/' + thread.sub : 'Reddit') : document.title;
    mounted = true;
    try { history.scrollRestoration = 'manual'; } catch {}
    try {
      const st = Object.assign({}, history.state || {}, { rbe: 1 });
      if (thread) history.replaceState(st, '', r.url); else history.replaceState(st, '');
    } catch {}
    if (thread) document.documentElement.setAttribute('data-rbe-fast', r.key);
    build();
    mountList();
    const v = newView(r);
    views.set(r.url, v);
    RBE.feedSource = provider();
    showView(v, 0);
    loadComms();
    if (thread) { log('thread', thread.url, 'over', r.url); openThread(thread); document.title = threadTitle; }
    addEventListener('resize', () => { const w = colW; measure(); if (Math.abs(w - colW) > 1 && list) { list.setRows(view.posts.map(p => ({ key: p.id, post: p })), view.heights); } }, { passive: true });
    RBE.onSettings(() => { if (!host) return; colors(); if (!RBE.settings.fastUi && document.documentElement.getAttribute('data-rbe-fast') !== 'native') { document.documentElement.removeAttribute('data-rbe-fast'); } });
  }

  addEventListener('keydown', onKey, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
  fast.go = go;
  fast.toNative = toNative;
  fast.toFast = toFast;
  fast.state = () => ({ route, url: view && view.url, posts: view ? view.posts.length : 0, next: view ? view.next : '', loading: view && view.loading, err: view && view.err, mounted: list ? list.mounted() : 0, views: views.size });
})();
