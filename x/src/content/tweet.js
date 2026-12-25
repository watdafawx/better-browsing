/* Tweet action bar: copy link for Discord, Like + Retweet, and one-click retweet.
   Found by data-testid (X's class names are generated): article[data-testid=tweet], its role=group
   action bar, and buttons like / unlike / retweet / unretweet / bookmark. */
(() => {
  const { h } = XBB;
  const root = document.documentElement;

  // ---------- tweet link ----------
  const embedHost = () => (XBB.settings.embedHost || 'vxtwitter.com').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'vxtwitter.com';
  // The tweet's own permalink: the date link in its header. A quoted tweet inside it has no such link,
  // and links to other tweets (replies shown above it) belong to a different article.
  function tweetPath(article) {
    for (const t of article.querySelectorAll('a[href*="/status/"] time')) {
      const a = t.closest('a');
      if (a.closest('article') !== article) continue;
      const m = a.getAttribute('href').match(/^\/([^/]+)\/status\/(\d+)/);
      if (m) return `/${m[1]}/status/${m[2]}`;
    }
    const m = location.pathname.match(/^\/([^/]+)\/status\/(\d+)/);   // a tweet's own page, no date link found
    return m ? `/${m[1]}/status/${m[2]}` : null;
  }
  // XBB.embedUrl('/alice/status/1') or XBB.embedUrl('alice', '1'): the link for Discord, on the embed host
  // the user picked (Fast UI's copy button uses the same one)
  XBB.embedUrl = (a, id) => id ? `https://${embedHost()}/${String(a).replace(/^@/, '')}/status/${id}` : `https://${embedHost()}${a}`;
  // the fox button: always fix.kyuubi.dev (the user's own embed fixer, X:\Dev\embed-fixer\API.md)
  XBB.foxUrl = (a, id) => bbFox.url(id ? `https://fix.kyuubi.dev/${String(a).replace(/^@/, '')}/status/${id}` : `https://fix.kyuubi.dev${a}`);

  // ---------- upload to fix.kyuubi.dev (extension only, with an upload key: XBB.ext.pushAfterCopy) ----------
  // The tweet as this browser sees it: Fast UI's store (X's own GraphQL answer: every MP4) or, on X's page, the
  // article's text and photos. A video on X's page without the store has no file link here: nothing is uploaded and
  // the server reads the tweet itself.
  const okX = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)twimg\.com$/i.test(x.hostname); } catch { return false; } };
  XBB.pushBody = t => {
    if (!t || !t.id) return null;
    const a = t.author || {}, st = t.stats || {}, media = [];
    for (const m of t.media || []) {
      if (m.type === 'photo') media.push({ kind: 'image', url: m.url, alt: m.alt || undefined });
      else if (m.type === 'video' || m.type === 'gif') media.push({ kind: m.type, url: m.url || m.hls || '' });
    }
    return {
      url: 'https://x.com/' + (a.screenName || 'i') + '/status/' + t.id,
      author: { name: a.name || a.screenName || '', handle: a.screenName || '', avatar: okX(a.avatar) ? a.avatar : undefined },
      text: String(t.text || '').slice(0, 8000), createdAt: t.createdAt || undefined,
      counts: { likes: st.likes || 0, replies: st.replies || 0, reposts: st.retweets || 0, views: st.views || undefined },
      sensitive: !!t.sensitive, media: media.filter(m => okX(m.url)).slice(0, 20)
    };
  };
  function articleBody(article, path) {
    const id = path.split('/')[3], store = XBB.fast && XBB.fast.store;
    const t = store && store.tweet(id);
    if (t) return XBB.pushBody(t);
    if (article.querySelector('[data-testid="videoPlayer"], video')) return null;
    const own = el => el.closest('article') === article && !el.closest('[role="link"][tabindex]');
    const media = [...article.querySelectorAll('[data-testid="tweetPhoto"] img[src*="pbs.twimg.com/media/"]')].filter(own).map(img => {
      const u = new URL(img.src); u.searchParams.set('name', 'orig');
      return { kind: 'image', url: u.href };
    });
    const textEl = [...article.querySelectorAll('[data-testid="tweetText"]')].find(own);
    const avatar = (article.querySelector('[data-testid="Tweet-User-Avatar"] img') || {}).src || '';
    const name = article.querySelector('[data-testid="User-Name"] span');
    const time = article.querySelector('a[href*="/status/"] time');
    return {
      url: 'https://x.com' + path,
      author: { name: name ? name.textContent : '', handle: path.split('/')[1], avatar: okX(avatar) ? avatar : undefined },
      text: textEl ? textEl.innerText.slice(0, 8000) : '', createdAt: (time && time.getAttribute('datetime')) || undefined,
      media: media.slice(0, 20)
    };
  }
  // t: a model tweet, or { article, path } on X's own page
  XBB.pushAfterCopy = (url, t) => {
    const ext = XBB.ext;
    if (!ext || !ext.pushAfterCopy) return;
    const toast = (XBB.fast && XBB.fast.toast) || (() => {});
    ext.pushAfterCopy(url, async () => (t && t.article ? articleBody(t.article, t.path) : XBB.pushBody(t)), toast);
  };

  XBB.copyText = copy;
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }

  // ---------- like + retweet ----------
  const q = (a, id) => a.querySelector(`[data-testid="${id}"]`);
  function likeAndRetweet(article) {
    const liked = !!q(article, 'unlike'), retweeted = !!q(article, 'unretweet');
    if (liked && retweeted) { q(article, 'unlike').click(); q(article, 'unretweet').click(); return; }
    if (!liked) q(article, 'like')?.click();
    if (!retweeted) setTimeout(() => q(article, 'retweet')?.click(), 120);   // let the like register first
  }
  const bothDone = a => !!q(a, 'unlike') && !!q(a, 'unretweet');

  // ---------- one-click retweet ----------
  // Clicking Retweet opens a menu (Repost / Quote); click the confirm entry ourselves, with the menu
  // hidden meanwhile. Shift+click shows the menu, for Quote. Undoing a repost is the same.
  const CONFIRM = '[data-testid="retweetConfirm"], [data-testid="unretweetConfirm"]';
  let confirming = false;
  function autoConfirm() {
    if (confirming) return;
    confirming = true;
    root.classList.add('xbb-rt');
    const t0 = performance.now();
    const done = () => { confirming = false; setTimeout(() => root.classList.remove('xbb-rt'), 150); };
    const tick = () => {
      const el = document.querySelector(CONFIRM);
      if (el) { el.click(); done(); }
      else if (performance.now() - t0 > 1500) done();
      else setTimeout(tick, 16);
    };
    tick();
  }
  addEventListener('click', e => {
    if (!XBB.settings.quickRetweet || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest?.('[data-testid="retweet"], [data-testid="unretweet"]')) autoConfirm();
  }, true);

  // ---------- buttons in the action bar ----------
  function button(cls, icon, title, onclick) {
    return h('button', { class: 'xbb-act ' + cls, type: 'button', title, 'aria-label': title, onclick }, XBB.icon(icon));
  }
  function foxButton(article) {
    return button('xbb-fox', 'fox', 'Copy a fix.kyuubi.dev link (our own embed fixer)', async e => {
      e.preventDefault(); e.stopPropagation();
      const path = tweetPath(article), btn = e.currentTarget;
      if (!path) return;
      const url = XBB.foxUrl(path);
      if (!(await copy(url))) return;
      XBB.pushAfterCopy(url, { article, path });
      btn.replaceChildren(XBB.icon('check')); btn.classList.add('done');
      setTimeout(() => { btn.replaceChildren(XBB.icon('fox')); btn.classList.remove('done'); }, 1400);
    });
  }
  function addButtons(article) {
    const s = XBB.settings;
    const group = article.querySelector('[role="group"]');
    if (!group || !q(group, 'reply')) return;
    let box = group.querySelector(':scope > .xbb-acts');
    const want = ((s.embedLink || s.foxLink !== false) && tweetPath(article)) || s.likeRetweet;
    if (!want) { box?.remove(); return; }
    if (!box) {
      box = h('div', { class: 'xbb-acts xbb-root' });
      // before the last entry (Share), so the bar keeps its look
      group.insertBefore(box, group.lastElementChild);
      const ref = group.querySelector('[data-testid="bookmark"] svg, [data-testid="reply"] svg');   // X's grey for icons, light or dark theme
      if (ref) box.style.color = getComputedStyle(ref).color;
    }

    const link = box.querySelector('.xbb-copy');
    if (s.embedLink && tweetPath(article)) {
      if (!link) box.prepend(button('xbb-copy', 'link', 'Copy link for Discord (shows the tweet and its video in the chat)', async e => {
        e.preventDefault(); e.stopPropagation();
        const path = tweetPath(article), btn = e.currentTarget;
        if (!path || !(await copy(XBB.embedUrl(path)))) return;
        XBB.pushAfterCopy(XBB.embedUrl(path), { article, path });
        btn.replaceChildren(XBB.icon('check')); btn.classList.add('done');
        setTimeout(() => { btn.replaceChildren(XBB.icon('link')); btn.classList.remove('done'); }, 1400);
      }));
    } else link?.remove();

    const fox = box.querySelector('.xbb-fox');
    if (s.foxLink !== false && tweetPath(article)) {
      if (!fox) box.querySelector('.xbb-copy') ? box.querySelector('.xbb-copy').after(foxButton(article)) : box.prepend(foxButton(article));
    } else fox?.remove();

    const lr = box.querySelector('.xbb-lr');
    if (s.likeRetweet) {
      if (!lr) box.append(button('xbb-lr', 'likeRetweet', 'Like and retweet', e => { e.preventDefault(); e.stopPropagation(); likeAndRetweet(article); }));
      box.querySelector('.xbb-lr').classList.toggle('on', bothDone(article));
      box.querySelector('.xbb-lr').title = bothDone(article) ? 'Undo like and retweet' : 'Like and retweet';
    } else lr?.remove();
  }
  const fastOwned = () => { const a = document.documentElement.getAttribute('data-xbb-fast'); return !!a && a !== 'native'; };
  function scan() {
    if (fastOwned()) return;
    document.querySelectorAll('article[data-testid="tweet"]').forEach(addButtons);
  }
  XBB.onSettings(() => { document.querySelectorAll('.xbb-acts').forEach(b => b.remove()); scan(); });
  XBB.onDomChange(scan, 200);
})();
