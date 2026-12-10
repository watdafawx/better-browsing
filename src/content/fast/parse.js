/* Reddit Fast UI: reads Reddit's own feed markup (the landed document, or an HTML fragment / document we fetched)
   into posts. Attributes and media markup only, never class names or English text.
     RBE.fast.parse.html(text, opts)   an HTML string (fragment or whole document) parsed in an inert <template>:
                                       no script runs, no custom element upgrades, no image loads; never inserted
     RBE.fast.parse.root(node, opts)   a Document / DocumentFragment / Element already at hand (the landed page)
       → { posts: [Post], next, reload, sub, counts: { seen, ads, bad, dupes }, hasFeed }
         next   = the `load-after` partial's src (Reddit's own next-page URL, as written), '' at the end
         reload = <shreddit-feed reload-url> (the route's first-page fragment, as written), '' when absent
         sub    = <shreddit-subreddit-header> fields, or null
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
    if (!box) return null;
    const blur = box.querySelector('shreddit-blurred-container');
    const scope = (blur && blur.querySelector('[slot="revealed"]')) || box;
    let ratio = 0;
    for (const s of scope.querySelectorAll('[style*="aspect-ratio"]')) { ratio = M().aspect(attr(s, 'style')); if (ratio) break; }
    const m = { ratio, w: 0, h: 0, blurred: !!blur, items: [], video: null, embed: null, thumb: '' };

    const player = scope.querySelector('shreddit-player, shreddit-player-2');
    if (player) {
      const hls = https(attr(player, 'src'));
      if (hls) m.video = { hls, poster: https(attr(player, 'poster')), mp4: https(attr(player, 'preview')), captions: https(attr(player, 'caption-url')) };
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
    return m.items.length || m.video || m.embed || m.thumb || m.ratio ? m : null;
  }

  function text(el) {
    const body = el.querySelector('shreddit-post-text-body');
    if (!body) return '';
    const inner = body.querySelector('a[slot="text-body"] > div') || body.querySelector('[slot="text-body"]') || body;
    const html = inner.innerHTML || '';
    return html.length <= 40000 ? html : '';
  }

  // One <shreddit-post> → a raw record for model.post (null-safe; the model rejects what lacks id/permalink)
  function record(el) {
    const type = attr(el, 'post-type');
    return {
      id: attr(el, 'id'), type,
      sub: attr(el, 'subreddit-prefixed-name'), subName: attr(el, 'subreddit-name'), subId: attr(el, 'subreddit-id'), subIcon: https(attr(el, 'icon')),
      author: attr(el, 'author'), authorId: attr(el, 'author-id'),
      title: attr(el, 'post-title'), permalink: attr(el, 'permalink'), url: attr(el, 'content-href'), domain: attr(el, 'domain'),
      created: attr(el, 'created-timestamp'), score: attr(el, 'score'), comments: attr(el, 'comment-count'), ratio: attr(el, 'upvote-ratio'),
      nsfw: el.hasAttribute('nsfw'), spoiler: el.hasAttribute('spoiler'), joined: el.hasAttribute('is-subscribed'),
      vote: vote(el), rec: attr(el, 'recommendation-source'), flair: textOf(el.querySelector('shreddit-post-flair'), 64),
      text: text(el), media: media(el, type)
    };
  }

  const isAd = el => el.tagName === 'SHREDDIT-AD-POST' || el.hasAttribute('promoted') || el.hasAttribute('post-promoted') ||
    (el.classList && el.classList.contains('promotedlink'));

  function root(node, opts = {}) {
    const out = { posts: [], next: '', reload: '', sub: null, counts: { seen: 0, ads: 0, bad: 0, dupes: 0 }, hasFeed: false };
    if (!node || !node.querySelectorAll) return out;
    const feed = node.querySelector('shreddit-feed');
    out.hasFeed = !!feed;
    const scope = feed || node;
    out.reload = attr(feed, 'reload-url');
    const after = scope.querySelector('faceplate-partial[slot="load-after"][src]') || scope.querySelector('faceplate-partial[src*="/feeds/"][src*="after="], faceplate-partial[src*="-more-posts/"][src*="after="]');
    out.next = attr(after, 'src');
    const hdr = node.querySelector('shreddit-subreddit-header[name]');
    if (hdr) {
      out.sub = { id: attr(hdr, 'subreddit-id'), name: attr(hdr, 'name'), title: attr(hdr, 'display-name'), prefixed: attr(hdr, 'prefixed-name'),
        description: attr(hdr, 'description').slice(0, 500), weekly: parseInt(attr(hdr, 'weekly-active-users'), 10) || 0,
        contributions: parseInt(attr(hdr, 'weekly-contributions'), 10) || 0, joined: hdr.hasAttribute('is-subscribed') };
    }
    const seen = opts.seen instanceof Set ? opts.seen : null;
    for (const el of scope.querySelectorAll('shreddit-post, shreddit-ad-post')) {
      // a post nested in another (crosspost preview) is part of its parent, not a feed item
      if (el.parentElement && el.parentElement.closest('shreddit-post, shreddit-ad-post')) continue;
      out.counts.seen++;
      if (isAd(el)) { out.counts.ads++; continue; }
      const p = M().post(record(el));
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

  fast.parse = { html, root, record };
})();
