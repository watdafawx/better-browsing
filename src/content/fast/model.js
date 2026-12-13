/* Reddit Fast UI: the post model. Pure and defensive: never throws, never touches the network.
   parse.js reads Reddit's markup into these shapes; views render them.
     Post = { id, sub, subName, subId, subIcon, author, authorId, authorIcon, title, permalink, url, domain, kind, type,
              created, score, comments, ratio, nsfw, spoiler, joined, vote, rec, flair, text,
              media: null | { ratio, w, h, blurred, items: [{ type: 'image', url, preview, srcset, w, h }],
                              video: null | { hls, poster, mp4, captions }, embed: null | { src, provider } } }
   kind: text | link | image | gallery | video | embed (a link post with a provider player). `type` keeps Reddit's
   own post-type (multi_media, crosspost, …) for anything not mapped yet.
   lite: a search result (title, sub, author, counts only: no media, no text, vote state unknown).
   Comment (profiles) = the same fields plus { kind: 'comment', postTitle, postPermalink, replyTo }; no media. */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});

  const ID = /^t3_[a-z0-9]{1,16}$/i;
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const str = v => (typeof v === 'string' ? v : '');

  // "2026-12-06T16:56:07.391000+0000" → ms. Date.parse wants at most 3 fraction digits and a colon in the offset.
  function time(v) {
    const s = str(v).trim().replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : 0;
  }

  // "aspect-ratio: 1.7777777777777777; min-height: 220px" → 1.7778 (0 when absent or nonsense)
  function aspect(style) {
    const m = /aspect-ratio\s*:\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/i.exec(str(style));
    if (!m) return 0;
    const r = m[2] ? num(m[1]) / num(m[2]) : num(m[1]);
    return r > 0.05 && r < 20 ? r : 0;
  }

  // Largest srcset candidate at most `max` px wide, else the smallest one; '' when none parse.
  function pickSrcset(srcset, max = 1080) {
    const c = str(srcset).split(',').map(p => {
      const [u, d] = p.trim().split(/\s+/);
      return { u, w: num(String(d || '').replace(/w$/, '')) };
    }).filter(x => x.u && x.w > 0).sort((a, b) => a.w - b.w);
    if (!c.length) return '';
    const fit = c.filter(x => x.w <= max);
    return (fit.length ? fit[fit.length - 1] : c[0]).u;
  }

  const KINDS = { text: 'text', self: 'text', multi_media: 'text', link: 'link', image: 'image', gallery: 'gallery', video: 'video' };

  // Normalize a raw record (from parse.js) into a Post; null when it lacks what every view needs (id, permalink).
  function post(raw) {
    try {
      if (!raw || !ID.test(str(raw.id))) return null;
      const permalink = str(raw.permalink);
      if (!permalink.startsWith('/')) return null;
      const type = str(raw.type) || 'link';
      let kind = KINDS[type] || 'link';
      const media = raw.media && typeof raw.media === 'object' ? raw.media : null;
      if (kind === 'link' && media && media.embed && media.embed.src) kind = 'embed';
      if (kind === 'video' && media && !media.video && media.embed) kind = 'embed';
      const prefixed = str(raw.sub);
      return {
        id: raw.id, type, kind,
        sub: prefixed, subName: str(raw.subName) || prefixed.replace(/^r\//, ''), subId: str(raw.subId), subIcon: str(raw.subIcon),
        author: str(raw.author), authorId: str(raw.authorId), authorIcon: str(raw.authorIcon),
        title: str(raw.title), permalink, url: str(raw.url), domain: str(raw.domain),
        created: time(raw.created), score: num(raw.score), comments: num(raw.comments), ratio: num(raw.ratio),
        nsfw: !!raw.nsfw, spoiler: !!raw.spoiler, joined: !!raw.joined, vote: raw.vote === 1 || raw.vote === -1 ? raw.vote : 0,
        rec: str(raw.rec), flair: str(raw.flair), text: str(raw.text), lite: !!raw.lite,
        media
      };
    } catch { return null; }
  }

  // A profile comment: kind 'comment', listed with posts on a profile. permalink is the comment in its thread
  // (?context=3), postPermalink the thread itself (what the viewer opens).
  const CID = /^t1_[a-z0-9]{1,16}$/i;
  function comment(raw) {
    try {
      if (!raw || !CID.test(str(raw.id))) return null;
      const permalink = str(raw.permalink), postPermalink = str(raw.postPermalink);
      if (!permalink.startsWith('/') || !postPermalink.startsWith('/')) return null;
      return {
        id: raw.id, kind: 'comment', type: 'comment',
        sub: str(raw.sub), subName: str(raw.subName), subIcon: str(raw.subIcon), subId: '', author: str(raw.author), authorId: str(raw.authorId),
        title: str(raw.postTitle), postTitle: str(raw.postTitle), permalink, postPermalink, url: '', domain: '',
        created: time(raw.created), score: num(raw.score), comments: 0, ratio: 0, replyTo: str(raw.replyTo),
        nsfw: false, spoiler: false, joined: false, vote: raw.vote === 1 || raw.vote === -1 ? raw.vote : 0, rec: '', flair: '',
        text: str(raw.text), media: null
      };
    } catch { return null; }
  }

  fast.model = { post, comment, time, aspect, pickSrcset, ID, CID };
})();
