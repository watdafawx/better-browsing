/* Reddit Fast UI: reads Reddit's own feed markup (the landed document, or an HTML fragment / document we fetched)
   into posts. Attributes and media markup only, never class names or English text.
     RBE.fast.parse.html(text, opts)   an HTML string (fragment or whole document) parsed in an inert <template>:
                                       no script runs, no custom element upgrades, no image loads; never inserted
     RBE.fast.parse.root(node, opts)   a Document / DocumentFragment / Element already at hand (the landed page)
       → { posts: [Post | Comment], next, reload, sub, user, counts: { seen, ads, bad, dupes }, hasFeed }
         next   = the `load-after` partial's src (Reddit's own next-page URL, as written), '' at the end
         reload = <shreddit-feed reload-url> (the route's first-page fragment, as written), '' when absent
         sub    = <shreddit-subreddit-header> fields, or null
         user   = a profile's header (data-testid profile-*, karma-number, contribution-count, cake-day), or null
     Profiles list <shreddit-post> and <shreddit-profile-comment> in page order. Search pages have no <shreddit-feed>:
     each result is a [data-testid=search-sdui-post] unit (its tracking context JSON + title link + counter row), and the
     next page is the faceplate-partial whose src is /svc/shreddit/search/…&cursor=.
     RBE.fast.parse.isFeedPage(node)   the node holds a feed we read (shreddit-feed or search results)
       opts.seen: a Set of post ids already listed; duplicates are dropped (and added to it otherwise)
   Text bodies stay raw HTML in `post.text`: views run them through RBE.sanitize before they are shown. */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const M = () => fast.model;

  const https = u => (u && RBE.safeUrl(u, ['https:']) ? u : '');
  const attr = (el, n) => (el && el.getAttribute(n)) || '';
  const intAttr = (el, n) => { const v = parseInt(attr(el, n), 10); return v > 0 ? v : 0; };

  function textOf(el, max = 80) {
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
  }

  function vote(el) {
    // Not set on an unvoted post. Candidate names until a voted post has been seen (FAST-UI-PLAN.md §11).
    const v = (attr(el, 'vote-type') || attr(el, 'vote-state') || '').toLowerCase();
    return v === 'upvote' || v === 'up' || v === '1' ? 1 : v === 'downvote' || v === 'down' || v === '-1' ? -1 : 0;
  }

  function embedSrc(html) {
    if (!html || html.length > 20000) return '';
    const t = document.createElement('template');
    t.innerHTML = html;
    const f = t.content.querySelector('iframe[src]');
    return f ? RBE.safeFrameSrc(f.getAttribute('src')) : '';
  }

  function imageItem(img, full) {
    const srcset = attr(img, 'srcset');
    const preview = https(M().pickSrcset(srcset)) || https(attr(img, 'src'));
    return { type: 'image', url: https(full) || preview, preview, srcset: srcset.length < 8000 ? srcset : '', w: intAttr(img, 'width'), h: intAttr(img, 'height') };
  }

  function media(el, type) {
    const box = el.querySelector('[slot="post-media-container"]');
    if (!box) {
      // a link post has no media box: Reddit's preview of the page is a small picture in the post's own
      // `thumbnail` slot (an external-preview.redd.it URL with its signed size, so it is used as is)
      const th = type === 'link' && el.querySelector('[slot="thumbnail"] img[src]');
      const src = th ? https(attr(th, 'src')) : '';
      return src && !/link-post-fallback/.test(src) ? { ratio: 0, w: 0, h: 0, blurred: false, items: [], video: null, embed: null, thumb: src } : null;
    }
    const blur = box.querySelector('shreddit-blurred-container');
    const scope = (blur && blur.querySelector('[slot="revealed"]')) || box;
    let ratio = 0;
    for (const s of scope.querySelectorAll('[style*="aspect-ratio"]')) { ratio = M().aspect(attr(s, 'style')); if (ratio) break; }
    const m = { ratio, w: 0, h: 0, blurred: !!blur, items: [], video: null, embed: null, thumb: '' };

    const player = scope.querySelector('shreddit-player, shreddit-player-2');
    if (player) {
      const hls = https(attr(player, 'src'));
      // a GIF post's player `src` is a plain MP4 (preview.redd.it/….gif?format=mp4), not an HLS playlist: hls.js would
      // fail on it ("manifestParsingError") and the card / lightbox would never play. Play it as a silent looping MP4.
      const gif = /[?&]format=mp4(?:&|$)|\.mp4(?:[?#]|$)/i.test(hls);
      if (hls) m.video = { hls: gif ? '' : hls, poster: https(attr(player, 'poster')), mp4: gif ? hls : https(attr(player, 'preview')), captions: https(attr(player, 'caption-url')), gif };
    }
    const emb = scope.querySelector('shreddit-embed[html]');
    if (emb) {
      const src = embedSrc(attr(emb, 'html'));
      if (src) m.embed = { src, provider: attr(emb, 'providername') };
    }
    const pages = scope.querySelectorAll('gallery-carousel li[slot^="page-"]');
    if (pages.length) {
      for (const li of pages) {
        const img = li.querySelector('img[width][height]') || li.querySelector('img');
        if (img) { const it = imageItem(img, ''); if (it.url) m.items.push(it); }
      }
    } else if (type === 'image') {
      const img = scope.querySelector('img[width][height][srcset]') || scope.querySelector('img[width][height]');
      const full = attr(scope.querySelector('zoomable-img img'), 'src');
      if (img) { const it = imageItem(img, full); if (it.url) m.items.push(it); }
    }
    if (m.items.length && m.items[0].w && m.items[0].h) { m.w = m.items[0].w; m.h = m.items[0].h; m.ratio = m.w / m.h; }
    if (!m.items.length && !m.video) {
      const th = scope.querySelector('img[slot="poster"], [slot="thumbnail"] img, img[src*="preview.redd.it"], img[src*="external-preview.redd.it"]');
      m.thumb = th ? https(attr(th, 'src')) : '';
    }
    if (m.video && !m.thumb) m.thumb = m.video.poster;
    // Reddit's markup for a YouTube embed has no picture at all (only the oEmbed <iframe>): use the still YouTube's
    // own player shows before it plays
    if (m.embed && !m.thumb) {
      const yt = /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})(?:[?#]|$)/.exec(m.embed.src);
      if (yt) m.thumb = 'https://i.ytimg.com/vi/' + yt[1] + '/hqdefault.jpg';
    }
    return m.items.length || m.video || m.embed || m.thumb || m.ratio ? m : null;
  }

  function text(el) {
    const body = el.querySelector('shreddit-post-text-body');
    if (!body) return '';
    // the Markdown body itself first: an NSFW/spoiler post wraps it in <shreddit-blurred-container> next to a full-card
    // <a class="absolute inset-0"> holding the title, which must not become part of the text (seen 2026-12-10)
    const inner = body.querySelector('[id$="-post-rtjson-content"]') || body.querySelector('a[slot="text-body"] > div') || body.querySelector('[slot="text-body"]') || body;
    const html = inner.innerHTML || '';
    return html.length <= 40000 ? html : '';
  }

  // One <shreddit-post> → a raw record for model.post (null-safe; the model rejects what lacks id/permalink)
  function record(el) {
    const type = attr(el, 'post-type');
    // `icon` is the author's picture; the sub's is in the credit bar (only on feeds of several subs, seen 2026-12-13)
    const authorIcon = https(attr(el, 'icon'));
    const subIcon = https(attr(el.querySelector('[slot="credit-bar"] img.shreddit-subreddit-icon__icon'), 'src')) ||
      (/^u_/.test(attr(el, 'subreddit-name')) ? authorIcon : '');
    return {
      id: attr(el, 'id'), type, authorIcon,
      sub: attr(el, 'subreddit-prefixed-name'), subName: attr(el, 'subreddit-name'), subId: attr(el, 'subreddit-id'), subIcon,
      author: attr(el, 'author'), authorId: attr(el, 'author-id'),
      title: attr(el, 'post-title'), permalink: attr(el, 'permalink'), url: attr(el, 'content-href'), domain: attr(el, 'domain'),
      created: attr(el, 'created-timestamp'), score: attr(el, 'score'), comments: attr(el, 'comment-count'), ratio: attr(el, 'upvote-ratio'),
      nsfw: el.hasAttribute('nsfw'), spoiler: el.hasAttribute('spoiler'), joined: el.hasAttribute('is-subscribed'),
      vote: vote(el), rec: attr(el, 'recommendation-source'), flair: textOf(el.querySelector('shreddit-post-flair'), 64),
      text: text(el), media: media(el, type)
    };
  }

  // One profile comment → a raw record for model.comment
  function commentRecord(el) {
    const bar = el.querySelector('shreddit-comment-action-row');
    const subA = el.querySelector('a[data-testid="location-anchor"][href^="/r/"]');
    const subName = (attr(subA, 'href').match(/^\/r\/([A-Za-z0-9_]+)/) || [])[1] || '';
    const postA = el.querySelector('h2 a[href*="/comments/"]');
    const info = el.querySelector('[id^="poster-info-"]');
    const users = info ? [...info.querySelectorAll('a[href^="/user/"]')].map(a => (attr(a, 'href').match(/^\/user\/([A-Za-z0-9_-]+)/) || [])[1] || '') : [];
    const body = el.querySelector('[id$="-post-rtjson-content"]');
    const html = body ? body.innerHTML : '';
    const vs = (attr(bar, 'vote-state') || '').toUpperCase();
    return {
      id: attr(el, 'comment-id'), permalink: attr(el, 'href') || attr(bar, 'permalink'), postPermalink: attr(postA, 'href'),
      postTitle: textOf(postA, 300), sub: subName ? 'r/' + subName : '', subName, subIcon: https(attr(subA && subA.querySelector('img'), 'src')),
      author: users[0] || '', authorId: attr(el, 'user-id'), replyTo: users[1] || '',
      created: attr(el.querySelector('faceplate-timeago[ts]'), 'ts'), score: attr(bar, 'score'),
      vote: vs === 'UP' ? 1 : vs === 'DOWN' ? -1 : 0, text: html.length <= 40000 ? html : ''
    };
  }

  // One search result unit → a raw record for model.post (lite: Reddit's search page carries no media or vote state)
  function searchRecord(el) {
    let ctx = {};
    try { ctx = JSON.parse(attr(el, 'data-faceplate-tracking-context') || '{}') || {}; } catch {}
    const p = ctx.post || {}, sr = ctx.subreddit || {}, who = ctx.profile || {};
    const a = el.querySelector('a[data-testid="post-title"][href]') || el.querySelector('a[data-testid="post-title-text"][href]');
    const nums = [...el.querySelectorAll('[data-testid="search-counter-row"] faceplate-number[number]')].map(n => attr(n, 'number'));
    const subA = el.querySelector('a[href^="/r/"] img');
    return {
      id: str(p.id) || attr(el, 'data-thingid'), type: 'search', lite: true,
      sub: sr.name ? 'r/' + sr.name : '', subName: str(sr.name), subId: str(sr.id), subIcon: https(attr(subA, 'src')),
      author: str(who.name), authorId: str(who.id),
      title: str(p.title) || attr(a, 'aria-label'), permalink: attr(a, 'href'),
      created: attr(el.querySelector('faceplate-timeago[ts]'), 'ts'), score: nums[0] || 0, comments: nums[1] || 0,
      nsfw: !!(p.nsfw || sr.nsfw), spoiler: !!p.spoiler, media: null, text: ''
    };
  }
  const str = v => (typeof v === 'string' ? v : '');

  function userHeader(node) {
    const name = node.querySelector('[data-testid="profile-display-name"]');
    if (!name) return null;
    const t = id => textOf(node.querySelector('[data-testid="' + id + '"]'), 300);
    const n = id => parseInt(t(id).replace(/[^0-9]/g, ''), 10) || 0;
    return { name: (t('profile-prefixed-name') || '').replace(/^u\//, '') || textOf(name, 60), display: textOf(name, 60),
      icon: https(attr(node.querySelector('img[data-testid="profile-icon"]'), 'src')), description: t('profile-description'),
      karma: n('karma-number'), contributions: n('contribution-count'), cake: attr(node.querySelector('time[data-testid="cake-day"]'), 'datetime') };
  }

  const SEARCH_UNIT = '[data-testid="search-sdui-post"]';
  const isFeedPage = node => !!(node && node.querySelector && node.querySelector('shreddit-feed, search-results-page-tabs, ' + SEARCH_UNIT));

  const isAd = el => el.tagName === 'SHREDDIT-AD-POST' || el.hasAttribute('promoted') || el.hasAttribute('post-promoted') ||
    (el.classList && el.classList.contains('promotedlink'));

  function root(node, opts = {}) {
    const out = { posts: [], next: '', reload: '', sub: null, user: null, counts: { seen: 0, ads: 0, bad: 0, dupes: 0 }, hasFeed: false };
    if (!node || !node.querySelectorAll) return out;
    const feed = node.querySelector('shreddit-feed');
    out.hasFeed = !!feed || isFeedPage(node);
    const scope = feed || node;
    out.reload = attr(feed, 'reload-url');
    const after = scope.querySelector('faceplate-partial[slot="load-after"][src]') || scope.querySelector('faceplate-partial[src*="/feeds/"][src*="after="], faceplate-partial[src*="-more-posts/"][src*="after="]') ||
      node.querySelector('faceplate-partial[src*="/svc/shreddit/search/"][src*="cursor="]');
    out.next = attr(after, 'src');
    const hdr = node.querySelector('shreddit-subreddit-header[name]');
    if (hdr) {
      out.sub = { id: attr(hdr, 'subreddit-id'), name: attr(hdr, 'name'), title: attr(hdr, 'display-name'), prefixed: attr(hdr, 'prefixed-name'),
        description: attr(hdr, 'description').slice(0, 500), weekly: parseInt(attr(hdr, 'weekly-active-users'), 10) || 0,
        contributions: parseInt(attr(hdr, 'weekly-contributions'), 10) || 0, joined: hdr.hasAttribute('is-subscribed') };
      // the sub's own picture: its posts on this page show their authors'
      const pic = node.querySelector('.masthead img.shreddit-subreddit-icon__icon') ||
        [...node.querySelectorAll('img.shreddit-subreddit-icon__icon')].find(i => !i.closest('shreddit-post, aside'));
      const icon = https(attr(pic, 'src'));
      if (icon) out.sub.icon = icon;   // never '': shell.js merges this over what it already knows
    }
    out.user = userHeader(node);
    const seen = opts.seen instanceof Set ? opts.seen : null;
    const units = feed ? [] : [...node.querySelectorAll(SEARCH_UNIT)];
    const els = units.length ? units : scope.querySelectorAll('shreddit-post, shreddit-ad-post, shreddit-profile-comment');
    for (const el of els) {
      // a post nested in another (crosspost preview) is part of its parent, not a feed item
      if (!units.length && el.parentElement && el.parentElement.closest('shreddit-post, shreddit-ad-post, shreddit-profile-comment')) continue;
      out.counts.seen++;
      if (!units.length && isAd(el)) { out.counts.ads++; continue; }
      const p = units.length ? M().post(searchRecord(el)) : el.tagName === 'SHREDDIT-PROFILE-COMMENT' ? M().comment(commentRecord(el)) : M().post(record(el));
      if (!p) { out.counts.bad++; continue; }
      if (seen) { if (seen.has(p.id)) { out.counts.dupes++; continue; } seen.add(p.id); }
      out.posts.push(p);
    }
    return out;
  }

  function html(textIn, opts) {
    const t = document.createElement('template');
    t.innerHTML = typeof textIn === 'string' ? textIn : '';
    // Streamed pages (Home) put their chunks in <template for="s_…"> that Reddit's script swaps in later;
    // a template's content is out of querySelector's reach, so unwrap them (they can nest)
    for (let i = 0, tpl; i < 50 && (tpl = t.content.querySelector('template[for]')); i++) tpl.replaceWith(tpl.content);
    return root(t.content, opts);
  }

  // The left nav partial Reddit's page loads (common-left-nav): the joined communities are JSON on
  // <left-nav-communities-controller initialstatejson="[{id, isFavorite, prefixedName, styles:{icon64}}…]">.
  // → [{ n: 'name', id: 't5_…', fav, i: icon url }] or null when the markup is not there (drift)
  function communities(text) {
    const d = new DOMParser().parseFromString(String(text || ''), 'text/html');
    const el = d.querySelector('left-nav-communities-controller[initialstatejson]');
    if (!el) return null;
    let a;
    try { a = JSON.parse(el.getAttribute('initialstatejson')); } catch { return null; }
    if (!Array.isArray(a)) return null;
    const out = [], seen = new Set();
    for (const x of a) {
      const m = x && typeof x.prefixedName === 'string' && /^r\/([A-Za-z0-9_]{2,30})$/.exec(x.prefixedName);
      if (!m || seen.has(m[1].toLowerCase())) continue;
      seen.add(m[1].toLowerCase());
      const st = x.styles || {};
      out.push({ n: m[1], id: typeof x.id === 'string' && /^t5_[a-z0-9]+$/.test(x.id) ? x.id : '', fav: x.isFavorite === true, i: https(st.icon64 || st.legacyIcon || '') });
    }
    return out;
  }

  // The landed document as we read it. A streamed page (Home) whose chunks Reddit's script has not swapped in yet
  // (seen in Zen; Chrome applies <template for> itself) has no feed in sight: read an unwrapped, inert copy.
  function landedNode(doc) {
    if (isFeedPage(doc) || !doc.body || !doc.querySelector('template[for]')) return doc;
    const t = document.createElement('template');
    t.innerHTML = doc.body.innerHTML;
    for (let i = 0, tpl; i < 50 && (tpl = t.content.querySelector('template[for]')); i++) tpl.replaceWith(tpl.content);
    return isFeedPage(t.content) ? t.content : doc;
  }

  fast.parse = { html, root, record, isFeedPage, landedNode, communities };
})();
