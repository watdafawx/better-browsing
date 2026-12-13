/* Reddit Fast UI: the notifications popout (a bell in the top bar), like X Fast UI's. Same requests as Reddit's own
   page (captured 2026-12-13):
     - list:   GET /svc/shreddit/notifications-inbox-content/20/route (what /notifications loads): <notification-item
               notification-id message-type is-viewed>, and <mark-all-notifications-seen last-sent-at>
     - seen:   gql UpdateInboxActivitySeenState, sent once the list is on screen with something new: clears the badge
     - read:   gql MarkNotificationRead, when one is opened
     - badge:  the landed page's inbox button (faceplate-tracker[noun=inbox]); it can lag at 0, so then, and later on
               an in-app navigation or when the tab comes back (at most once a minute),
               GET /svc/shreddit/header-action-item-inbox?render-mode=partial. No repeating timer: an idle page asks for
               nothing.
     RBE.fast.notifications.attach(root, { go: path => void }) → { button, isOpen(), close(), refresh() }
     RBE.fast.notifications.parse(html) / count(node)   (exported for the offline test) */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const h = (...a) => RBE.h(...a);
  const pageFetch = (typeof content !== 'undefined' && content && content.fetch) ? content.fetch.bind(content) : fetch.bind(globalThis);
  const LIST = '/svc/shreddit/notifications-inbox-content/20/route';
  const BADGE = '/svc/shreddit/header-action-item-inbox?render-mode=partial';
  const GAP = 60000, FRESH = 30000;
  const ID = /^[\w-]{8,64}$/;
  const img = u => (u && /^https:\/\/[^/]*(redd\.it|redditstatic\.com|redditmedia\.com)\//.test(u) ? u : '');
  const txt = el => (el && el.textContent || '').replace(/\s+/g, ' ').trim();
  const doc = html => new DOMParser().parseFromString(String(html || ''), 'text/html');

  // the unread count on Reddit's inbox button; null when the button is not there
  function count(node) {
    const t = node && node.querySelector('faceplate-tracker[noun="inbox"]');
    if (!t) return null;
    try {
      const n = Number(JSON.parse(t.getAttribute('data-faceplate-tracking-context')).inbox.badgeCount);
      return n >= 0 ? n : null;
    } catch { return null; }
  }

  // a link of ours only: a path on Reddit, never another site
  function path(href) {
    try {
      const u = new URL(href, location.origin);
      return u.origin === location.origin || u.origin === 'https://www.reddit.com' ? u.pathname + u.search : '';
    } catch { return ''; }
  }

  // → { items, lastSentAt }, or null when the answer is not the inbox
  function parse(html) {
    const d = doc(html);
    const mark = d.querySelector('mark-all-notifications-seen');
    const nodes = [...d.querySelectorAll('notification-item')];
    if (!mark && !nodes.length) return null;
    const items = nodes.map(n => {
      const a = n.querySelector('a[href]');
      const body = n.querySelector('[data-testid="body"]');
      const ts = n.querySelector('faceplate-timeago[ts]');   // inside the body: read before it is cut out
      const time = ts ? Date.parse(ts.getAttribute('ts')) || 0 : 0;
      if (body) body.querySelectorAll('[data-testid="sent-at"]').forEach(x => x.remove());
      const pic = n.querySelector('[slot="leading"] img');
      return {
        id: n.getAttribute('notification-id') || '', unread: n.getAttribute('is-viewed') !== 'true',
        title: txt(n.querySelector('[data-testid="title"]')).slice(0, 300), body: txt(body).slice(0, 300),
        created: time,
        href: a ? path(a.getAttribute('href')) : '', icon: img(pic && pic.getAttribute('src'))
      };
    }).filter(x => ID.test(x.id) && x.title);
    if (nodes.length && !items.length) return null;
    return { items, lastSentAt: mark ? mark.getAttribute('last-sent-at') || '' : '' };
  }

  const get = url => pageFetch(location.origin + url, { credentials: 'include', headers: { accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' } })
    .then(r => (r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))));

  function ago(ms) {
    if (!ms) return '';
    const s = Math.max(0, (Date.now() - ms) / 1000);
    for (const [sec, u] of [[31536000, 'y'], [2592000, 'mo'], [604800, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm']]) if (s >= sec) return Math.floor(s / sec) + u;
    return 'now';
  }

  function attach(root, ctx) {
    const landed = count(document);
    let unread = landed || 0, asked = 0;
    let data = null, at = 0, loading = false, failed = false, sent = '', closedAt = 0;
    const read = new Set();
    const badge = h('span', { class: 'n' });
    const button = h('button', { class: 'tbtn bell', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, RBE.icon('notifications', '🔔'), badge);
    const body = h('div');
    const pop = h('div', { class: 'ntf', popover: 'auto', role: 'dialog', 'aria-label': 'Notifications' },
      h('div', { class: 'ntf-top' }, h('b', null, 'Notifications'), h('a', { class: 'lnk', href: '/notifications', 'data-nt': 'inbox' }, 'Open inbox on Reddit')),
      body);
    root.append(pop);

    const isOpen = () => { try { return pop.matches(':popover-open'); } catch { return false; } };
    function paintBadge() {
      badge.textContent = unread > 9 ? '9+' : String(unread);
      badge.hidden = !unread;
      button.title = 'Notifications' + (unread ? ' (' + unread + ' new)' : '');
      button.setAttribute('aria-label', button.title);
    }
    function row(x) {
      const pic = h('span', { class: 'ic', 'aria-hidden': 'true' });
      if (x.icon) pic.style.backgroundImage = `url("${x.icon.replace(/"/g, '%22')}")`;
      return h(x.href ? 'a' : 'div', { class: 'ni' + (x.unread ? ' unread' : ''), href: x.href || null, 'data-id': x.id }, pic,
        h('span', { class: 'ni-tx' },
          h('span', { class: 'ni-t', dir: 'auto' }, x.title),
          x.body ? h('span', { class: 'ni-b', dir: 'auto' }, x.body) : null,
          h('span', { class: 'ni-w' }, ago(x.created))));
    }
    function paint() {
      const kids = data ? data.items.map(row) : [];
      if (failed) kids.unshift(h('div', { class: 'ntf-note' }, 'Couldn’t load notifications. ', h('button', { class: 'lnk', type: 'button', 'data-nt': 'retry' }, 'Retry')));
      else if (loading && !data) kids.push(h('div', { class: 'ntf-note' }, 'Loading…'));
      else if (data && !data.items.length) kids.push(h('div', { class: 'ntf-note' }, 'No notifications.'));
      body.replaceChildren(...kids);
    }

    // the list is on screen: tell Reddit, like opening its inbox does
    async function markSeen() {
      if (!isOpen() || document.hidden || !data || !data.lastSentAt || sent === data.lastSentAt) return;
      if (!unread && !data.items.some(x => x.unread)) return;
      const was = unread;
      sent = data.lastSentAt;
      unread = 0; paintBadge();
      const r = await fast.writes.seen(sent);
      if (!r.ok) { sent = ''; unread = was; paintBadge(); console.warn('[RBE] notifications: not marked seen:', r.why); }
    }
    async function load() {
      if (loading) return;
      loading = true; failed = false; paint();
      try {
        const next = parse(await get(LIST));
        if (!next) throw new Error('shape');
        // what was new when the popout opened stays marked until it closes
        const fresh = new Set(data ? data.items.filter(x => x.unread).map(x => x.id) : []);
        next.items.forEach(x => { if (fresh.has(x.id)) x.unread = true; });
        data = next; at = Date.now();
      } catch (e) { failed = true; console.warn('[RBE] notifications:', e.message); }
      loading = false; paint();
      if (!failed) markSeen();
    }
    async function refresh() {
      if (isOpen() || document.hidden || Date.now() - asked < GAP || (fast.api && fast.api.pausedFor())) return;
      asked = Date.now();
      try {
        const n = count(doc(await get(BADGE)));
        if (n !== null && !isOpen()) { unread = n; paintBadge(); }
      } catch (e) { console.warn('[RBE] notification count:', e.message); }
    }
    function open() {
      try { pop.showPopover(); } catch { ctx.go('/notifications'); return; }
      button.setAttribute('aria-expanded', 'true');
      pop.scrollTop = 0;
      if (!data || unread || Date.now() - at > FRESH) load();
      else { paint(); markSeen(); }
    }
    const close = () => { if (isOpen()) pop.hidePopover(); };

    // light dismiss closes on pointerdown: the click on the bell right after must not open it again
    button.addEventListener('click', e => { e.stopPropagation(); if (isOpen()) close(); else if (Date.now() - closedAt > 300) open(); });
    pop.addEventListener('toggle', e => {
      if (e.newState !== 'closed') return;
      closedAt = Date.now();
      button.setAttribute('aria-expanded', 'false');
      if (data) data.items.forEach(x => { x.unread = false; });
    });
    const onPick = e => {
      e.stopPropagation();
      const b = e.target.closest('[data-nt]');
      const n = e.target.closest('.ni');
      const plain = e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
      if (n && !read.has(n.getAttribute('data-id'))) {
        const id = n.getAttribute('data-id');
        read.add(id);
        fast.writes.nread(id).then(r => { if (!r.ok) { read.delete(id); console.warn('[RBE] notifications: not marked read:', r.why); } });
      }
      if (!plain) return;                 // a new tab: the browser's own
      if (b && b.getAttribute('data-nt') === 'retry') { e.preventDefault(); load(); return; }
      const href = n ? n.getAttribute('href') : b && b.getAttribute('href');
      if (!href) return;
      e.preventDefault();
      close();
      ctx.go(href);
    };
    pop.addEventListener('click', onPick);
    pop.addEventListener('auxclick', e => { if (e.button === 1) onPick(e); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    paintBadge();
    if (!unread) setTimeout(refresh, 1500);   // the loaded page can still say 0 (seen 2026-12-13): ask once
    return { button, isOpen, close, refresh };
  }

  fast.notifications = { attach, parse, count };
})();
