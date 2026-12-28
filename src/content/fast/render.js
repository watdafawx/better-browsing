/* Reddit Fast UI: one post card. Everything from Reddit goes in as text nodes or checked URLs; the text preview is
   RBE.sanitize'd. Every media box has its height before paint, from the sizes in Reddit's markup (no layout shift).
     RBE.fast.render.card(post, ctx)     → <article class="card" data-id>; ctx = { colW, cap, state }
     RBE.fast.render.actions(post, ctx)  → the action row alone (re-rendered after a vote / save)
     RBE.fast.render.mediaH(post, ctx)   → px of the media box (0 when none)
     RBE.fast.render.estimate(post, ctx) → a first guess at the card's height (the list corrects it once mounted)
   ctx.state: { saved: Set, hidden: Set, revealed: Set, seen: Set } kept by the shell for the session. */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const h = (...a) => RBE.h(...a);

  const userPath = name => '/user/' + encodeURIComponent(String(name || '').replace(/^u\//i, '')) + '/';
  const subPath = name => '/r/' + encodeURIComponent(String(name || '').replace(/^r\//i, '')) + '/';
  const hue = s => { let n = 0; for (const ch of s || '') n = (n * 31 + ch.charCodeAt(0)) >>> 0; return n % 360; };
  const httpsImg = u => (u && /^https:\/\/[^/]*(redd\.it|redditstatic\.com|redditmedia\.com)\//.test(u) ? u : '');

  function icon(name, url, size) {
    const clean = String(name || '?').replace(/^(r|u)\//i, '');
    const el = h('span', { class: 'ic', 'aria-hidden': 'true', style: { background: `hsl(${hue(clean)} 45% 42%)` } }, clean.charAt(0).toUpperCase());
    if (size) Object.assign(el.style, { width: size + 'px', height: size + 'px' });
    const u = httpsImg(url);   // a user's default avatar too: Reddit shows it
    if (u) { el.style.backgroundImage = `url("${u.replace(/"/g, '%22')}")`; el.style.backgroundSize = 'cover'; el.textContent = ''; }
    return el;
  }

  function ago(ms) {
    if (!ms) return '';
    const s = Math.max(0, (Date.now() - ms) / 1000);
    for (const [sec, u] of [[31536000, 'y'], [2592000, 'mo'], [604800, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm']]) if (s >= sec) return Math.floor(s / sec) + u;
    return 'now';
  }

  // the first picture: its ratio and the srcset/preview to show
  const first = p => (p.media && p.media.items && p.media.items[0]) || null;
  function ratioOf(p) {
    const m = p.media;
    if (!m) return 0;
    const it = first(p);
    if (it && it.w && it.h) return it.w / it.h;
    return m.ratio || 0;
  }
  function hasBigMedia(p) {
    const m = p.media;
    if (!m) return false;
    if (p.kind === 'image' || p.kind === 'gallery') return !!(m.items && m.items.length);
    if (p.kind === 'video') return !!(m.video || m.embed || m.thumb);
    if (p.kind === 'embed') return true;
    if (p.kind === 'text') return !!(m.items && m.items.length);   // multi_media: a text post with a picture
    if (p.kind === 'link') return !!(m.video || m.embed);
    return false;
  }
  function mediaH(p, ctx) {
    if (!hasBigMedia(p)) return 0;
    const r = ratioOf(p) || (p.kind === 'video' || p.kind === 'embed' ? 16 / 9 : 0);
    const w = ctx.colW - 28;
    return Math.round(r ? Math.min(w / r, ctx.cap) : ctx.cap);
  }
  const fullText = () => RBE.settings.fastFullText !== false;
  // the source page of a provider player (RedGIFs watch page, the YouTube video, the post's link): middle-click target
  function embedOf(p) {
    const m = p.media || {};
    const e = p.url && RBE.embedFromUrl ? RBE.embedFromUrl(p.url) : null;
    if (e && e.type === 'embed') return { src: e.src, url: e.url || p.url, site: e.site };
    if (!m.embed || !m.embed.src) return null;
    const ext = p.url && !/^\/|reddit\.com\//.test(p.url) && RBE.safeUrl(p.url, ['http:', 'https:']) ? p.url : '';
    return { src: m.embed.src, url: ext || m.embed.src, site: m.embed.provider || p.domain };
  }
  function estimate(p, ctx) {
    if (ctx.state.hidden.has(p.id)) return 56;
    if (p.kind === 'comment') return 70 + Math.min(9.2 * 21, Math.ceil(p.text.replace(/<[^>]+>/g, '').length / Math.max(20, (ctx.colW - 28) / 8)) * 21) + 40;
    const perLine = Math.max(20, Math.floor((ctx.colW - 28) / 9.5));
    const lines = Math.min(6, Math.ceil((p.title.length || 1) / perLine));
    const media = mediaH(p, ctx);
    const tl = p.text ? p.text.replace(/<[^>]+>/g, '').length : 0;
    const text = !p.text || (media && !fullText()) ? 0 : fullText() ? 20 + Math.ceil(tl / Math.max(20, (ctx.colW - 28) / 7.5)) * 21 : 130;
    const link = !media && p.kind === 'link' ? (p.media && p.media.thumb ? 118 : 60) : 0;   // the link card: 88 px preview + padding, or one line
    return 20 + 22 + lines * 23.4 + 10 + (media ? media + 10 : 0) + text + link + 42;
  }

  const blurred = (p, s, ctx) => {
    if (ctx.state.revealed.has(p.id)) return '';
    if (p.spoiler && !s.revealSpoilers) return 'Spoiler';
    if (p.nsfw && (s.nsfwMode === 'blur' || (s.nsfwMode === 'reddit' && p.media && p.media.blurred))) return 'NSFW';
    return '';
  };

  function img(it, w, cls) {
    // eager: the list only mounts cards within ~1 screen of the view, and Firefox starts a lazy image only once it
    // is nearly on screen (seen 2026-12-11: every picture ~1.8 s late while scrolling)
    const el = h('img', { class: cls || null, alt: '', decoding: 'async', loading: 'eager', referrerpolicy: 'no-referrer' });
    if (it.srcset) { el.srcset = it.srcset; el.sizes = Math.round(w) + 'px'; }
    el.src = it.preview || it.url;
    return el;
  }

  function media(p, ctx) {
    const H = mediaH(p, ctx);
    if (!H) return null;
    const m = p.media, s = RBE.settings, veil = blurred(p, s, ctx);
    const emb = !m.video && !first(p) ? embedOf(p) : null;
    // a provider player is a link to its source until it plays: middle-click opens it in a new tab
    const box = emb && !veil && RBE.safeUrl(emb.url, ['http:', 'https:'])
      ? h('a', { class: 'media emb', href: emb.url, target: '_blank', rel: 'noopener noreferrer', 'data-act': 'play', title: (emb.site || 'Video') + ' — click to play, middle-click for a new tab', style: { height: H + 'px' } })
      : h('div', { class: 'media' + (veil ? ' blur' : ''), 'data-act': 'media', style: { height: H + 'px' } });
    const w = ctx.colW - 28;
    const it = first(p);
    if (it) {
      box.append(img(it, w, 'bg'), img(it, w, 'fg'));
      if (p.kind === 'gallery' && m.items.length > 1) box.append(h('span', { class: 'badge' }, '1 / ' + m.items.length));
    } else if (m.thumb || (m.video && m.video.poster)) {
      const u = (m.video && m.video.poster) || m.thumb;
      box.append(img({ url: u }, w, 'bg'), img({ url: u }, w, 'fg'));
    }
    if (m.video || m.embed || p.kind === 'embed') {
      box.append(h('span', { class: 'play', 'data-act': m.video || emb ? 'play' : 'media', title: 'Play', 'aria-label': 'Play', role: 'button' }, '▶'));
      if (!m.video) box.append(h('span', { class: 'prov' }, (m.embed && m.embed.provider) || p.domain || 'video'));
    }
    if (veil) box.append(h('div', { class: 'veil', 'data-act': 'reveal' }, h('span', null, veil + ' · click to show')));
    return box;
  }

  function linkCard(p) {
    if (p.kind !== 'link' || !p.url || /^\/|reddit\.com\//.test(p.url)) return null;
    let host = p.domain;
    try { host = new URL(p.url).hostname.replace(/^www\./, ''); } catch { return null; }
    if (!RBE.safeUrl(p.url, ['http:', 'https:'])) return null;
    const th = p.media && (p.media.thumb || (first(p) && (first(p).preview || first(p).url)));
    let rest = '';
    try { const u = new URL(p.url); rest = (u.pathname === '/' ? '' : u.pathname) + u.search; } catch {}
    // like Reddit's own link post: the site and the address on the left, the page's preview picture on the right
    return h('a', { class: 'linkcard', href: p.url, target: '_blank', rel: 'noopener noreferrer', 'data-act': 'out' },
      h('div', { class: 'lc-t' }, h('div', { class: 'dom' }, host + ' ↗'), rest ? h('div', { class: 'url' }, rest) : null),
      th ? h('img', { src: th, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : null);
  }

  // a provider player's source (a playing iframe takes every click, middle-click too): a plain new-tab link
  function srcPill(p) {
    const e = p.kind !== 'comment' && hasBigMedia(p) && !(p.media && (p.media.video || first(p))) ? embedOf(p) : null;
    if (!e || !RBE.safeUrl(e.url, ['http:', 'https:'])) return null;
    return h('a', { class: 'pill srcout', href: e.url, target: '_blank', rel: 'noopener noreferrer', 'data-act': 'out', title: 'Open in a new tab' }, (e.site || 'Source') + ' ↗');
  }
  function actions(p, ctx) {
    const st = ctx.state;
    const v = p.vote;
    return h('div', { class: 'act' },
      h('span', { class: 'pill vote' + (v === 1 ? ' up' : v === -1 ? ' down' : '') },
        h('button', { 'data-act': 'up', title: 'Upvote (A)', 'aria-label': 'Upvote', 'aria-pressed': String(v === 1) }, RBE.icon(v === 1 ? 'upvote-fill' : 'upvote', '⇧')),
        h('span', { class: 'n' }, RBE.num(p.score)),
        h('button', { 'data-act': 'down', title: 'Downvote (Z)', 'aria-label': 'Downvote', 'aria-pressed': String(v === -1) }, RBE.icon(v === -1 ? 'downvote-fill' : 'downvote', '⇩'))),
      h('a', { class: 'pill', href: p.permalink, 'data-act': 'open', title: 'Comments (O)' }, RBE.icon('comment', '💬'), RBE.num(p.comments)),
      h('button', { class: 'pill' + (st.saved.has(p.id) ? ' on' : ''), 'data-act': 'save', title: 'Save (S)' }, RBE.icon('save'), st.saved.has(p.id) ? 'Saved' : 'Save'),
      h('button', { class: 'pill', 'data-act': 'hide', title: 'Hide (H)' }, RBE.icon('hide'), 'Hide'),
      RBE.settings.embedLink !== false ? h('button', { class: 'pill', 'data-act': 'discord', title: 'Copy link for Discord' }, RBE.icon('share', '🔗'), 'Discord') : null,
      RBE.settings.foxLink !== false ? h('button', { class: 'pill fox', 'data-act': 'fox', title: 'Copy a fix.kyuubi.dev link (our own embed fixer)', 'aria-label': 'Copy fix.kyuubi.dev link' }, h('span', { class: 'rbe-ic-t' }, '🦊')) : null,
      srcPill(p));
  }

  // A profile comment: where it was said, the body, its score; the card opens the thread, Context the comment in it
  function commentCard(c, ctx) {
    const tx = h('div', { class: 'tx' });
    tx.innerHTML = RBE.sanitize(c.text);
    const user = n => h('a', { href: userPath(n), 'data-go': '' }, 'u/' + n);
    return h('article', { class: 'card cmt' + (ctx.state.seen.has(c.id) ? ' seen' : ''), 'data-id': c.id },
      h('div', { class: 'hd' },
        c.subName ? icon(c.subName, c.subIcon) : null,
        c.subName ? h('a', { class: 'sub', href: subPath(c.subName), 'data-go': '' }, c.sub) : null,
        c.subName ? h('span', { class: 'dot' }) : null,
        h('a', { class: 'pt', href: c.postPermalink, 'data-act': 'open', dir: 'auto' }, c.postTitle || 'thread')),
      h('div', { class: 'hd by' },
        c.author ? user(c.author) : null,
        c.replyTo ? h('span', null, 'replied to') : null,
        c.replyTo ? user(c.replyTo) : null,
        h('span', { class: 'dot' }),
        h('time', { title: c.created ? new Date(c.created).toLocaleString() : '' }, ago(c.created))),
      tx,
      h('div', { class: 'act' },
        h('span', { class: 'pill' }, RBE.num(c.score) + (Math.abs(c.score) === 1 ? ' point' : ' points')),
        h('a', { class: 'pill', href: c.permalink, 'data-act': 'context', title: 'This comment in its thread' }, 'Context')));
  }

  // the post's body under its title and media (a clamped preview only without media, unless fastFullText)
  function textEl(p, big) {
    if (!p.text || (big && !fullText())) return null;
    const el = h('div', { class: 'tx' + (fullText() ? ' full' : '') });
    el.innerHTML = RBE.sanitize(p.text);
    return el;
  }

  function card(p, ctx) {
    if (p.kind === 'comment') return commentCard(p, ctx);
    if (ctx.state.hidden.has(p.id)) {
      return h('article', { class: 'card', 'data-id': p.id },
        h('div', { class: 'hiddenrow' }, h('span', null, 'Post hidden'), h('button', { class: 'pill', 'data-act': 'unhide' }, 'Undo')));
    }
    const onSub = ctx.route && ctx.route.key === 'sub' && ctx.route.sub.toLowerCase() === p.subName.toLowerCase();
    const head = h('div', { class: 'hd' },
      onSub ? null : icon(p.subName, p.subIcon),
      onSub ? null : h('a', { class: 'sub', href: subPath(p.subName), 'data-go': '' }, p.sub || 'r/' + p.subName),
      onSub ? null : h('span', { class: 'dot' }),
      p.author ? h('a', { class: 'au', href: userPath(p.author), 'data-go': '' }, httpsImg(p.authorIcon) ? icon(p.author, p.authorIcon) : null, 'u/' + p.author) : null,
      h('span', { class: 'dot' }),
      h('time', { title: p.created ? new Date(p.created).toLocaleString() : '' }, ago(p.created)),
      p.nsfw ? h('span', { class: 'tag nsfw' }, 'NSFW') : null,
      p.spoiler ? h('span', { class: 'tag spoil' }, 'Spoiler') : null);
    const big = media(p, ctx);
    const text = textEl(p, big);
    return h('article', { class: 'card' + (ctx.state.seen.has(p.id) ? ' seen' : ''), 'data-id': p.id },
      head,
      h('a', { class: 'ti', href: p.permalink, 'data-act': 'open', dir: 'auto' }, p.title),
      p.flair ? h('div', { style: { margin: '-2px 0 6px' } }, h('span', { class: 'flair' }, p.flair)) : null,
      big, text, big ? null : linkCard(p),
      actions(p, ctx));
  }

  // Lightbox entries from our model (no request: the lightbox would otherwise fetch each post's JSON)
  const fullRes = u => { const m = /^https?:\/\/preview\.redd\.it\/([^?]+\.(?:jpe?g|png|webp|gif))/i.exec(u || ''); return m ? 'https://i.redd.it/' + m[1] : u; };
  function lbItems(p) {
    const m = p.media || {};
    const want = RBE.settings.lightboxPosts || 'all';
    const out = [];
    const emb = p.url && RBE.embedFromUrl ? RBE.embedFromUrl(p.url) : null;
    if (emb && want !== 'images') out.push(emb);
    else if (m.video && want !== 'images') out.push({ type: 'rvideo', hls: m.video.hls, fallback: m.video.mp4 || '', poster: m.video.poster || '', gif: !!m.video.gif });
    else if (m.embed && want !== 'images') out.push({ type: 'embed', src: m.embed.src, site: m.embed.provider || p.domain });
    else for (const it of m.items || []) out.push({ type: 'image', src: fullRes(it.url), thumb: it.preview || it.url, w: it.w, h: it.h });
    if (out.length || want !== 'all') return out;
    const ext = p.url && !/^\/|reddit\.com\//.test(p.url) && RBE.safeUrl(p.url, ['http:', 'https:']) ? p.url : '';
    let domain = '';
    try { domain = ext ? new URL(ext).hostname : ''; } catch {}
    return [{ type: 'text', link: ext ? { type: 'link', url: ext, domain } : null }];
  }
  function lbData(p) {
    return { name: p.id, id: p.id.replace(/^t3_/, ''), title: p.title, permalink: p.permalink, subreddit: p.subName,
      subreddit_name_prefixed: p.sub || 'r/' + p.subName, author: p.author, author_fullname: p.authorId,
      created_utc: p.created / 1000, score: p.score, num_comments: p.comments, link_flair_text: p.flair || null,
      over_18: p.nsfw, spoiler: p.spoiler, selftext_html: p.text || '', url: p.url, domain: p.domain };
  }

  fast.render = { card, textEl, actions, mediaH, estimate, icon, ago, lbItems, lbData, subPath, userPath, embedOf };
})();
