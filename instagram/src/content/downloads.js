/* Download / open-in-tab buttons: a small bar over the media under the mouse (feed, post and reel
   pages, stories), the same buttons in the lightbox, and Alt+S for whatever is current. */
(() => {
  const h = IGB.h;

  // ---------- saving ----------
  const pad = n => String(n).padStart(2, '0');
  function fileName(d, i) {
    const item = d.items[i];
    const ext = (new URL(item.src).pathname.match(/\.(jpe?g|png|webp|heic|mp4|mov)$/i)?.[1] || (item.type === 'video' ? 'mp4' : 'jpg')).toLowerCase();
    const t = new Date((d.taken || 0) * 1000);
    const date = d.taken ? `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}` : '';
    const base = (IGB.settings.downloadName || '{user}_{code}_{n}')
      .replace(/\{user\}/g, d.user).replace(/\{code\}/g, d.code).replace(/\{n\}/g, i + 1).replace(/\{date\}/g, date)
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^[._ ]+|[. ]+$/g, '') || 'instagram';
    return `${base}.${ext}`;
  }
  // Extension build: use browser.downloads API (no CORS / Blob RAM spike); userscript or fallback: fetch Blob.
  async function save(url, name) {
    if (IGB.ext && IGB.ext.isExt && IGB.ext.send) {
      try {
        const res = await IGB.ext.send({ type: 'bb-download', url, filename: name });
        if (res && res.ok) return;
      } catch {}
    }
    try {
      const r = await fetch(url, { credentials: 'omit' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const u = URL.createObjectURL(await r.blob());
      const a = h('a', { href: u, download: name, style: { display: 'none' } });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    } catch (e) {
      console.warn('[IGB] download failed, opening instead', e);
      window.open(url, '_blank', 'noopener');
    }
  }
  IGB.downloadItems = async (d, idxs) => {
    for (const i of idxs) if (d.items[i]?.src) await save(d.items[i].src, fileName(d, i));
  };
  const openItem = (d, i) => d.items[i]?.src && window.open(d.items[i].src, '_blank', 'noopener');

  // ---------- link for Discord ----------
  // Discord shows no preview for instagram.com links; an embed-fixer domain serves the same path with
  // the tags Discord reads (OGInstagram and its kin). The domain is a setting because they come and go.
  const embedHost = () => (IGB.settings.embedHost || 'oginstagram.com').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'oginstagram.com';
  IGB.postUrl = (code, reel) => `https://www.instagram.com/${reel ? 'reel' : 'p'}/${code}/`;
  IGB.embedUrl = (code, reel) => `https://${embedHost()}/${reel ? 'reel' : 'p'}/${code}/`;
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return; } catch {}
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
    document.body.append(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('clipboard blocked');
  }
  const copyLinkButton = post => h('button', {
    class: 'igb-tool igb-copy-btn', type: 'button', title: 'Copy Instagram link', 'aria-label': 'Copy Instagram link',
    onclick: async e => {
      e.preventDefault(); e.stopPropagation();
      const code = post.code();
      if (!code) return;
      const url = IGB.postUrl(code, post.reel);
      try { await copyText(url); IGB.toast?.('Copied ' + url); }
      catch (err) { IGB.toast?.('Could not copy: ' + url); }
    }
  }, IGB.icon('copy'));
  // the fox button: always fix.kyuubi.dev (the user's own embed fixer, X:\Dev\embed-fixer\API.md)
  IGB.foxUrl = (code, reel) => bbFox.url(`https://fix.kyuubi.dev/${reel ? 'reel' : 'p'}/${code}/`);
  const embedButton = (post, fox) => h('button', {
    class: 'igb-tool ' + (fox ? 'igb-fox-btn' : 'igb-embed-btn'), type: 'button',
    title: fox ? 'Copy a fix.kyuubi.dev link (our own embed fixer)' : 'Copy link for Discord (shows the post or video in the chat)', 'aria-label': fox ? 'Copy fix.kyuubi.dev link' : 'Copy link for Discord',
    onclick: async e => {
      e.preventDefault(); e.stopPropagation();
      const code = post.code();
      if (!code) return;
      const url = fox ? IGB.foxUrl(code, post.reel) : IGB.embedUrl(code, post.reel);
      try { await copyText(url); IGB.toast?.('Copied ' + url); }
      catch (err) { IGB.toast?.('Could not copy: ' + url); return; }
      pushAfterCopy(url, code, post.reel);
    }
  }, IGB.icon(fox ? 'fox' : 'link'));

  // ---------- upload to fix.kyuubi.dev (extension only, with an upload key: IGB.ext.pushAfterCopy) ----------
  // The post as this logged-in browser sees it (the same /info/ answer the lightbox and downloads use, cached)
  const okIg = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i.test(x.hostname); } catch { return false; } };
  IGB.pushBody = (d, code, reel) => ({
    url: IGB.postUrl(code, reel),
    author: { name: d.name || d.user, handle: d.user, avatar: okIg(d.avatar) ? d.avatar : undefined },
    text: String(d.caption || '').slice(0, 8000),
    createdAt: d.taken ? new Date(d.taken * 1000).toISOString() : undefined,
    counts: { likes: d.likes || 0, replies: d.comments || 0 },
    media: d.items.map(it => ({ kind: it.type === 'video' ? 'video' : 'image', url: it.src })).filter(m => okIg(m.url)).slice(0, 20)
  });
  function pushAfterCopy(url, code, reel) {
    const ext = IGB.ext;
    if (ext && ext.pushAfterCopy) ext.pushAfterCopy(url, async () => IGB.pushBody(await IGB.getPost(code), code, reel), t => IGB.toast?.(t));
  }

  // Buttons for one post. getIdx() is read at click time (carousels move).
  // post: { code(), art(), reel } for the link and "Not interested" buttons, or null (stories).
  function buttons(getData, getIdx, multi, post) {
    const s = IGB.settings;
    const run = fn => async e => {
      e.preventDefault(); e.stopPropagation();
      const b = e.currentTarget; b.classList.add('busy');
      try { const d = await getData(); await fn(d, Math.min(getIdx(), d.items.length - 1)); }
      catch (err) { console.warn('[IGB]', err); }
      finally { b.classList.remove('busy'); }
    };
    const tool = (cls, label, icon, onclick) => h('button', { class: 'igb-tool ' + cls, type: 'button', title: label, 'aria-label': label, onclick }, IGB.icon(icon));
    return [
      s.downloadTools ? tool('igb-dl', 'Download (Alt+S)', 'download', run((d, i) => IGB.downloadItems(d, [i]))) : '',
      s.downloadTools && multi ? tool('igb-dl-all', 'Download all in this post', 'downloadAll', run(d => IGB.downloadItems(d, d.items.map((_, i) => i)))) : '',
      s.downloadTools ? tool('igb-open', 'Open in a new tab', 'open', run(openItem)) : '',
      s.quickShare && post && IGB.shareButton ? IGB.shareButton(post) : '',
      (s.downloadTools || s.embedLink) && post ? copyLinkButton(post) : '',
      s.embedLink && post ? embedButton(post) : '',
      s.foxLink !== false && post ? embedButton(post, true) : '',
      s.notInterested && post && IGB.notInterestedButton ? IGB.notInterestedButton(post.code, post.art) : '',
      post?.reelsTab && IGB.autoScrollButton ? IGB.autoScrollButton() : ''
    ].filter(Boolean);
  }
  const anyTools = () => IGB.settings.downloadTools || IGB.settings.notInterested || IGB.settings.embedLink || IGB.settings.foxLink !== false || IGB.settings.quickShare;
  // Lightbox: post data is already loaded
  IGB.mediaTools = (d, getIdx) => anyTools()
    ? h('span', { class: 'igb-tools-inline' }, buttons(() => Promise.resolve(d), getIdx, d.items.length > 1, d.code ? { code: () => d.code, reel: d.items.length === 1 && d.items[0].type === 'video' } : null)) : '';

  // ---------- what's under the mouse ----------
  const onStory = () => location.pathname.startsWith('/stories/');
  const storyId = () => location.pathname.match(/^\/stories\/[^/]+\/(\d+)/)?.[1] || null;
  // Right after a story opens, the URL is /stories/<user>/ and Instagram adds the story id a moment later.
  async function storyPost() {
    for (let i = 0; i < 30 && !storyId(); i++) await new Promise(r => setTimeout(r, 100));
    const id = storyId();
    if (!id) throw new Error('story id not in the URL yet');
    return IGB.getPostById(id);
  }
  const isMedia = e => (e.tagName === 'IMG' || e.tagName === 'VIDEO') && e.getBoundingClientRect().width > 200;
  // If a post modal is open on top of the page (e.g. opened from feed or chat), scope everything
  // to that topmost modal so background feed posts never steal the buttons or confuse Copy Link.
  function activeMediaDialog() {
    const mid = document.elementsFromPoint(innerWidth / 2, innerHeight / 2)
      .find(e => e.matches?.('[role="dialog"]') && !e.closest('.igb-root') && [...e.querySelectorAll('img, video')].some(isMedia));
    if (mid) return mid;
    const dlgs = [...document.querySelectorAll('[role="dialog"]')].filter(d => {
      if (d.closest('.igb-root')) return false;
      const r = d.getBoundingClientRect();
      return r.width > 400 && r.height > 200 && r.bottom > 0 && r.top < innerHeight && [...d.querySelectorAll('img, video')].some(isMedia);
    });
    return dlgs.length ? dlgs[dlgs.length - 1] : null;
  }
  // A non-media modal (e.g. Instagram's own Share dialog, Likes, More options) open in the center
  // of the viewport: hide our floating toolbar so it never floats on top of that dialog.
  function hasBlockingModal() {
    const cx = innerWidth / 2, cy = innerHeight / 2;
    const isNonMediaDlg = d => {
      if (!d || d.closest('.igb-root')) return false;
      const r = d.getBoundingClientRect();
      if (r.width < 180 || r.height < 120) return false;
      if (r.right < cx - 120 || r.left > cx + 120 || r.bottom < cy - 120 || r.top > cy + 120) return false;
      return ![...d.querySelectorAll('img, video')].some(isMedia);
    };
    const mid = document.elementsFromPoint(cx, cy).find(e => e.matches?.('[role="dialog"]') && !e.closest('.igb-root'));
    if (mid) return isNonMediaDlg(mid);
    return [...document.querySelectorAll('[role="dialog"]')].some(isNonMediaDlg);
  }
  // Find the visible post card (media + comments) inside a [role="dialog"] or standalone /p/ / /reel/ page
  // so the buttons sit cleanly outside the whole card instead of on top of the comments column.
  function modalCard(dlg, media) {
    const art = media.closest('article');
    if (art && dlg.contains(art)) {
      const ar = art.getBoundingClientRect();
      if (ar.width > 0) return art;
    }
    let card = null;
    for (let p = media.parentElement; p && p !== dlg.parentElement; p = p.parentElement) {
      const pr = p.getBoundingClientRect();
      const fullBackdrop = pr.width >= innerWidth - 20 && pr.height >= innerHeight - 10;
      if (pr.width > 0 && pr.height > 0 && !fullBackdrop && pr.height <= innerHeight) card = p;
    }
    return card;
  }
  function postCard(media, r) {
    const stop = media.closest('main') || document.body;
    const maxH = Math.max(r.height + 240, innerHeight * 1.15);
    let card = null, wide = null;
    for (let p = media.parentElement; p && p !== stop && p !== document.body; p = p.parentElement) {
      const pr = p.getBoundingClientRect();
      if (pr.height <= 0 || pr.height > maxH) break;
      if (pr.width > r.width + 100 && pr.left <= r.left + 4 && pr.right >= r.right + 100) {
        if (pr.width < innerWidth - 20) card = p;
        else if (!wide) wide = p;
      }
    }
    return card || wide;
  }
  function buildContext(media) {
    if (!media || media.closest('.igb-root')) return null;
    if (media.closest('a[href]') && !media.closest('article, [role="dialog"]')) return null; // grid tile: lightbox has buttons
    const dlg = media.closest('[role="dialog"]');
    const art = media.closest('article');
    if (dlg) {
      const scope = art && dlg.contains(art) ? art : dlg;
      const code = (art && IGB.articleCode(art)) || IGB.articleCode(dlg) || IGB.codeOf(location.pathname);
      if (!code) return null;
      const reel = (!!scope.querySelector('video') && !scope.querySelector('[aria-current="step"]')) || /^\/reels?\//.test(location.pathname);
      return {
        key: 'dlg:' + code, media, art: null, dlg,
        get: () => IGB.getPost(code),
        idx: () => IGB.activeSlide(scope),
        multi: !!scope.querySelector('[aria-current="step"]'),
        post: { code: () => (art && IGB.articleCode(art)) || IGB.articleCode(dlg) || IGB.codeOf(location.pathname) || code, reel }
      };
    }
    if (art) {
      const code = IGB.articleCode(art) || IGB.codeOf(location.pathname);
      return code && {
        key: code, media, art, dlg: null,
        get: () => IGB.getPost(code),
        idx: () => IGB.activeSlide(art),
        multi: !!art.querySelector('[aria-current="step"]'),
        post: { code: () => code, art: () => art, reel: !!art.querySelector('video') && !art.querySelector('[aria-current="step"]') }
      };
    }
    if (onStory()) return { key: 'story:' + (storyId() || ''), media, dlg: null, get: storyPost, idx: () => 0, multi: false };
    const code = IGB.codeOf(location.pathname);
    const scope = media.closest('main') || document.body;
    // Reels tab: the URL follows the reel on screen
    const reel = /^\/reels?\//.test(location.pathname);
    if (code) return {
      key: code, media, dlg: null,
      get: () => IGB.getPost(code),
      idx: () => IGB.activeSlide(scope),
      multi: !!scope.querySelector('[aria-current="step"]'),
      post: { code: () => IGB.codeOf(location.pathname) || code, reel, reelsTab: location.pathname.startsWith('/reels/') }
    };
    return null;
  }
  function contextAt(x, y) {
    const dlg = activeMediaDialog();
    const els = document.elementsFromPoint(x, y);
    const media = els.find(e => isMedia(e) && (!dlg || dlg.contains(e)));
    return buildContext(media);
  }

  // With the mouse on no post: the post (or reel, or story) in the middle of the window
  function centerContext() {
    const dlg = activeMediaDialog();
    const root = dlg || document;
    const mid = innerHeight / 2;
    const dist = r => (r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid)));
    let best = null, bd = Infinity;
    for (const m of root.querySelectorAll('img, video')) {
      if (!isMedia(m) || m.closest('.igb-root')) continue;
      const r = m.getBoundingClientRect();
      if (r.bottom < 60 || r.top > innerHeight - 60 || r.right < 0 || r.left > innerWidth) continue;
      const d = dist(r);
      if (d < bd) { bd = d; best = m; }
    }
    return buildContext(best);
  }

  // One floating bar beside the post under the mouse, or else the one in the middle of the window
  const GAP = 8;
  let bar = null, cur = null, mx = -1, my = -1, raf = 0, dirty = false;
  // A held button means a drag can be moving the media. Track it from mouse moves themselves
  // (they're what drives place()), so a page that owns the pointer events can't hide a drag from us.
  let held = false, settleAt = 0;
  function place() {
    raf = 0;
    // While a carousel slide is being swiped the media moves; hold the buttons still, and wait for
    // the slide's snap animation to finish before placing them again
    if (held || IGB.dragging() || Date.now() < settleAt) return;
    if (!anyTools() || document.documentElement.hasAttribute('data-igb-lb')) return hide();
    if (IGB.shareOpen?.()) return;
    if (hasBlockingModal()) return hide();
    const openDlg = activeMediaDialog();
    // Mouse on the column: leave it where it is, but redraw it after a settings change (the
    // auto-scroll switch) and drop it after a page or modal change
    if (bar && cur && cur.path === location.pathname && cur.dlg === openDlg && bar.contains(document.elementFromPoint(mx, my))) {
      if (dirty) { dirty = false; bar.replaceChildren(...buttons(cur.get, cur.idx, cur.multi, cur.post)); }
      return;
    }
    let c = mx >= 0 ? contextAt(mx, my) : null;
    // The bar sits just outside the media's right edge: keep it while the mouse crosses the gap
    if (!c && !openDlg && cur?.media.isConnected && cur.path === location.pathname) {
      const r = cur.media.getBoundingClientRect();
      if (mx >= r.left && mx <= r.right + GAP + 40 && my >= r.top && my <= r.bottom) c = cur;
    }
    if (!c) c = centerContext();
    if (!c) return hide();
    if (!bar) { bar = h('div', { class: 'igb-root igb-tools' }); document.body.append(bar); }
    if (dirty || !cur || cur.key !== c.key || cur.media !== c.media || cur.path !== location.pathname) {
      dirty = false;
      bar.replaceChildren(...buttons(c.get, c.idx, c.multi, c.post));
      if (IGB.settings.downloadTools) c.get().catch(() => {}); // warm the data so the click is instant
    }
    cur = c;
    c.path = location.pathname;
    // A column beside the post card's top-right corner, off the picture and off any comments sidebar.
    // On a modal or standalone post page (/p/...), anchor outside the whole card (media + comments)
    // so the buttons never overlap comments or avatars.
    const r = c.media.getBoundingClientRect();
    let boxRect = r;
    if (c.dlg) {
      const card = modalCard(c.dlg, c.media);
      if (card) boxRect = card.getBoundingClientRect();
    } else if (c.art) {
      const ar = c.art.getBoundingClientRect();
      if (ar.width > 0 && ((c.multi && Math.abs(ar.width - r.width) <= 40 && ar.right < innerWidth - 10) || ar.width > r.width + 100)) {
        boxRect = ar;
      }
    } else if (!onStory() && !c.post?.reelsTab) {
      const card = postCard(c.media, r);
      if (card) boxRect = card.getBoundingClientRect();
    }
    bar.hidden = false;
    bar.classList.toggle('igb-on-dark', onStory() || !!c.dlg);
    const w = bar.offsetWidth || 40;
    const hasSidePanel = boxRect.width > r.width + 100;
    let x;
    if (boxRect.right + GAP + w <= innerWidth) x = boxRect.right + GAP;
    else if ((c.dlg || hasSidePanel) && boxRect.left - w - GAP >= 0) x = boxRect.left - w - GAP;
    else x = r.right - w - GAP;
    let y = Math.max(boxRect.top, 0) + GAP;
    if (c.dlg && x > innerWidth - 96 && y < 56) y = 56;
    bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  function hide() { if (bar) bar.hidden = true; cur = null; }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(place); };
  const endPress = () => {
    if (!held) return;
    held = false; settleAt = Date.now() + 350; schedule();
    setTimeout(schedule, 380);   // place again once the snap animation is over (and apply redraws)
  };
  addEventListener('pointerdown', e => { if (e.button === 0) held = true; }, true);
  addEventListener('pointerup', endPress, true);
  addEventListener('pointercancel', endPress, true);
  addEventListener('mouseup', endPress, true);
  addEventListener('blur', endPress);   // released outside the window
  addEventListener('mousemove', e => {
    mx = e.clientX; my = e.clientY;
    if (e.buttons) held = true;
    else if (!IGB.dragging()) held = false;   // a plain hover move, not a press
    if (!raf) raf = requestAnimationFrame(place);
  }, { passive: true });
  addEventListener('scroll', schedule, { passive: true, capture: true });
  addEventListener('resize', schedule, { passive: true });
  addEventListener('mouseleave', () => { mx = my = -1; schedule(); });
  IGB.onDomChange(schedule, 300);
  IGB.onSettings(() => { dirty = true; schedule(); });

  // Alt+S: download what's current (lightbox item, story, or the media under the mouse)
  addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyS') return;
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault(); e.stopPropagation();
    const lb = IGB.lightboxItem?.();
    if (lb) return IGB.downloadItems(lb.data, [lb.ii]);
    if (onStory()) return storyPost().then(d => IGB.downloadItems(d, [0]), err => console.warn('[IGB]', err));
    const c = contextAt(mx, my);
    if (c) c.get().then(d => IGB.downloadItems(d, [Math.min(c.idx(), d.items.length - 1)]), err => console.warn('[IGB]', err));
  }, true);
})();
