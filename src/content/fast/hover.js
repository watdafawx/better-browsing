/* Reddit Fast UI: the hover cards Reddit shows on a community or a user name. Same request as Reddit's own page
   (captured 2026-12-11): its <faceplate-hovercard> holds <faceplate-partial loading="programmatic"
   src="/svc/shreddit/community-hover-card/<sub>"> or ".../user-hover-card/<name>[?subredditName=<sub>]">, loaded
   after the pointer rests 500 ms (enter-delay), mouse only, gone 150 ms after it leaves (leave-delay). We read that
   partial into a few fields and draw our own card; nothing from it goes in as markup.
     RBE.fast.hover.attach(root, { sub: () => current sub name or '', joined: name => true|false|null, subId: name => 't5_…' or '',
                                   join: (card, on) => Promise<boolean> })
     RBE.fast.hover.parseCommunity(html) / parseUser(html)   (exported for the offline test) */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const h = (...a) => RBE.h(...a);
  const pageFetch = (typeof content !== 'undefined' && content && content.fetch) ? content.fetch.bind(content) : fetch.bind(globalThis);
  const ENTER = 500, LEAVE = 150;
  const img = u => (u && /^https:\/\/[^/]*(redd\.it|redditstatic\.com|redditmedia\.com)\//.test(u) ? u : '');
  const txt = el => (el && el.textContent || '').replace(/\s+/g, ' ').trim();
  const doc = html => new DOMParser().parseFromString(String(html || ''), 'text/html');

  function parseCommunity(html) {
    const d = doc(html);
    const a = d.querySelector('a[href^="/r/"]');
    if (!a) return null;
    const join = d.querySelector('shreddit-join-button');
    const banner = [...d.querySelectorAll('img')].find(i => /bannerBackgroundImage|banner/i.test(i.getAttribute('src') || '') || /banner/i.test(i.getAttribute('alt') || ''));
    const iconEl = d.querySelector('[avatar] img') || [...d.querySelectorAll('img')].find(i => i !== banner);
    const stats = [...d.querySelectorAll('faceplate-number[number]')].map(n => {
      const box = n.parentElement && n.parentElement.parentElement;
      const label = box ? txt(box).replace(txt(n.parentElement), '').trim() : '';
      return { n: Number(n.getAttribute('number')) || 0, label };
    }).filter(s => s.label).slice(0, 3);
    return {
      kind: 'sub', name: txt(a).replace(/^r\//i, ''), id: join ? join.getAttribute('subreddit-id') || '' : '',
      banner: img(banner && banner.getAttribute('src')), icon: img(iconEl && iconEl.getAttribute('src')),
      about: txt(d.querySelector('p')).slice(0, 400), stats
    };
  }

  function parseUser(html) {
    const d = doc(html);
    const root = d.querySelector('[data-testid="user-hover-card"]');
    if (!root) return null;
    const nameEl = [...root.querySelectorAll('span[dir="auto"]')].map(txt).find(t => /^u\//.test(t));
    const av = root.querySelector('img[alt$="avatar"]') || root.querySelector('[avatar] img');
    const cake = root.querySelector('time[data-testid="cake-day"]');
    const bio = root.querySelector('span.whitespace-normal');
    const karma = [...root.querySelectorAll('[data-testid="karma-number"]')].map(k => ({ n: txt(k), label: txt(k.nextElementSibling) })).filter(k => k.label);
    const chat = root.querySelector('a[data-testid="private-chat-button"]');
    const fb = root.querySelector('follow-button');
    const unf = fb && fb.querySelector('[slot="button-unfollow"]');
    return {
      kind: 'user', name: (nameEl || '').replace(/^u\//, ''), display: txt(root.querySelector('[data-testid="nameplate"]')),
      avatar: img(av && av.getAttribute('src')), cake: txt(cake), cakeTitle: cake ? cake.getAttribute('title') || '' : '',
      bio: txt(bio).slice(0, 300), karma: karma.slice(0, 3),
      chat: chat && /^https:\/\/chat\.reddit\.com\//.test(chat.getAttribute('href') || '') ? chat.getAttribute('href') : '',
      following: !!(unf && !unf.hasAttribute('hidden'))
    };
  }

  // one request per name per page; a failed one may be retried on the next hover
  const cache = new Map();
  function load(kind, name, sub) {
    const key = kind + ':' + name.toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const path = kind === 'sub' ? '/svc/shreddit/community-hover-card/' + encodeURIComponent(name)
      : '/svc/shreddit/user-hover-card/' + encodeURIComponent(name) + (sub ? '?subredditName=' + encodeURIComponent(sub) : '');
    const p = pageFetch(location.origin + path, { credentials: 'include', headers: { accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' } })
      .then(r => (r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(t => (kind === 'sub' ? parseCommunity(t) : parseUser(t)) || Promise.reject(new Error('shape')))
      .catch(e => { cache.delete(key); RBE.log && RBE.log('hovercard', kind, name, e.message); return null; });
    cache.set(key, p);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return p;
  }

  // a link that is exactly /r/<name>/ or /user/<name>/ (not a post, not a sort, not the rail)
  function target(a) {
    if (!a || a.closest('.rail, .hc, .tabs, .top, .ntf')) return null;
    let u;
    try { u = new URL(a.getAttribute('href') || '', location.origin); } catch { return null; }
    if (u.origin !== location.origin) return null;
    let m = /^\/r\/([A-Za-z0-9_]{2,21})\/?$/.exec(u.pathname);
    if (m && !/^(popular|all)$/i.test(m[1])) return { kind: 'sub', name: m[1] };
    m = /^\/(?:user|u)\/([A-Za-z0-9_-]{3,20})\/?$/.exec(u.pathname);
    if (m && !/^\[deleted\]$/.test(m[1])) return { kind: 'user', name: m[1] };
    return null;
  }

  function attach(root, opts = {}) {
    let enterT = 0, leaveT = 0, anchor = null, card = null, seq = 0;
    const close = () => { clearTimeout(enterT); clearTimeout(leaveT); seq++; anchor = null; if (card) { card.remove(); card = null; } };
    const leaveSoon = () => { clearTimeout(leaveT); leaveT = setTimeout(close, LEAVE); };
    const place = el => {
      const r = anchor.getBoundingClientRect();
      const w = 320, gap = 6;
      let left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
      el.style.left = left + 'px';
      el.style.width = w + 'px';
      const below = r.bottom + gap;
      el.style.top = below + 'px';
      requestAnimationFrame(() => {
        if (!el.isConnected) return;
        const ch = el.offsetHeight;
        if (below + ch > innerHeight - 8 && r.top - gap - ch > 8) el.style.top = (r.top - gap - ch) + 'px';
      });
    };
    function show(t, a) {
      const my = ++seq;
      anchor = a;
      card = h('div', { class: 'hc', role: 'dialog', 'aria-label': (t.kind === 'sub' ? 'r/' : 'u/') + t.name + ' details' }, h('div', { class: 'spin' }));
      card.addEventListener('pointerenter', () => clearTimeout(leaveT));
      card.addEventListener('pointerleave', leaveSoon);
      (root.host ? root : document.body).append(card);
      place(card);
      load(t.kind, t.name, opts.sub ? opts.sub() : '').then(m => {
        if (my !== seq || !card) return;
        if (!m) { close(); return; }
        card.replaceChildren(...(m.kind === 'sub' ? subCard(m) : userCard(m)));
        place(card);
      });
    }
    function subCard(m) {
      const R = fast.render;
      const joined = opts.joined ? opts.joined(m.name) : null;
      // Reddit leaves its join button (and so the id) out of the card of a community you are in: the rail's list has it
      if (!m.id && opts.subId) m.id = opts.subId(m.name) || '';
      const btn = joined === null || !m.id || !opts.join ? null
        : h('button', { class: 'hc-btn' + (joined ? ' on' : ''), type: 'button' }, joined ? 'Joined' : 'Join');
      if (btn) btn.addEventListener('click', async e => {
        e.preventDefault(); e.stopPropagation();
        btn.disabled = true;
        const ok = await opts.join(m, !(btn.classList.contains('on')));
        btn.disabled = false;
        if (ok) { const on = !btn.classList.contains('on'); btn.classList.toggle('on', on); btn.textContent = on ? 'Joined' : 'Join'; }
      });
      return [
        m.banner ? h('div', { class: 'hc-ban', style: { backgroundImage: `url("${m.banner.replace(/"/g, '%22')}")` } }) : null,
        h('div', { class: 'hc-hd' }, R.icon(m.name, m.icon, 40),
          h('a', { class: 'hc-n', href: R.subPath(m.name), 'data-go': '' }, 'r/' + m.name), btn),
        m.about ? h('p', { class: 'hc-tx', dir: 'auto' }, m.about) : null,
        m.stats.length ? h('div', { class: 'hc-st' }, ...m.stats.map(s => h('div', null, h('b', null, RBE.num(s.n)), h('span', null, s.label)))) : null
      ].filter(Boolean);
    }
    function userCard(m) {
      const R = fast.render;
      return [
        h('div', { class: 'hc-hd' }, R.icon(m.name, m.avatar, 48),
          h('div', { class: 'hc-who' },
            h('a', { class: 'hc-n', href: R.userPath(m.name), 'data-go': '' }, m.display || m.name),
            h('span', { class: 'hc-sub' }, 'u/' + m.name),
            m.cake ? h('span', { class: 'hc-sub', title: m.cakeTitle }, '🎂 ' + m.cake) : null)),
        m.bio ? h('p', { class: 'hc-tx', dir: 'auto' }, m.bio) : null,
        m.karma.length ? h('div', { class: 'hc-st' }, ...m.karma.map(k => h('div', null, h('b', null, k.n), h('span', null, k.label)))) : null,
        h('div', { class: 'hc-act' },
          h('a', { class: 'hc-btn', href: R.userPath(m.name), 'data-go': '' }, 'Profile'),
          m.following ? h('span', { class: 'hc-tag' }, 'Following') : null,
          m.chat ? h('a', { class: 'hc-btn', href: m.chat, target: '_blank', rel: 'noopener noreferrer' }, 'Chat') : null)
      ].filter(Boolean);
    }
    root.addEventListener('pointerover', e => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      if (card && card.contains(e.target)) { clearTimeout(leaveT); return; }
      const a = e.target.closest && e.target.closest('a[href]');
      const t = target(a);
      if (!t) return;
      if (a === anchor) { clearTimeout(leaveT); return; }
      clearTimeout(enterT);
      enterT = setTimeout(() => { if (a.isConnected && a.matches(':hover')) { close(); show(t, a); } }, ENTER);
    });
    root.addEventListener('pointerout', e => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (a && !a.contains(e.relatedTarget)) clearTimeout(enterT);
      if (anchor && (a === anchor || (card && card.contains(e.target))) && !(e.relatedTarget && (anchor.contains(e.relatedTarget) || (card && card.contains(e.relatedTarget))))) leaveSoon();
    });
    // any click but the card's Join closes it (after the shell has handled a link in it)
    root.addEventListener('click', e => { if (card && !(e.target.closest && e.target.closest('.hc button'))) setTimeout(close); }, true);
    addEventListener('scroll', () => { if (card) close(); }, { passive: true });
    addEventListener('keydown', e => { if (e.key === 'Escape' && card) close(); }, true);
    return { close };
  }

  fast.hover = { attach, parseCommunity, parseUser };
})();
