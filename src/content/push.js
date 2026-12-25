/* The 🦊 button and the upload body for fix.kyuubi.dev (the user's own embed fixer, X:\Dev\embed-fixer\API.md).
     RBE.foxUrl(permalink)             → https://fix.kyuubi.dev/<the post's path>
     RBE.copyFox(permalink, post)      copies that link; in the extension with an upload key set
                                       (RBE.ext.pushAfterCopy) it then uploads the post as this browser sees it
     RBE.foxButton(getPermalink, cls, getPost)   the 🦊 button next to the 🔗 Discord one (setting foxLink)
     RBE.pushBody(permalink, post)     { url, author, title, text, createdAt, counts, sensitive, media } or null
   `post` is a Fast UI post (fast/model.js: has .media and .kind) or Reddit's post JSON (has .name); without one the
   post JSON comes from RBE.getPost (cached by the lightbox and viewer). A Reddit video is its DASH manifest's video
   and audio files (CMAF_720.mp4 + CMAF_AUDIO_128.mp4), read without cookies; the HLS playlist when that fails. */
(() => {
  const FOX = 'fix.kyuubi.dev';
  const MEDIA_HOST = /(^|\.)(redd\.it|redditmedia\.com|redditstatic\.com|redgifs\.com|imgur\.com)$/i;
  const okMedia = u => { try { const x = new URL(u); return x.protocol === 'https:' && MEDIA_HOST.test(x.hostname); } catch { return false; } };
  const fix = u => (u || '').replace(/&amp;/g, '&');
  const pathOf = permalink => new URL(permalink, 'https://www.reddit.com').pathname;

  RBE.foxUrl = permalink => bbFox.url(`https://${FOX}${pathOf(permalink)}`);

  RBE.copyFox = async function (permalink, post) {
    if (!permalink) return;
    const url = RBE.foxUrl(permalink);
    try { await RBE.copyText(url); RBE.toast('Copied ' + url); }
    catch { RBE.toast('Could not copy: ' + url); return; }
    RBE.pushAfterCopy(url, permalink, post);
  };
  // after any copy of an embed link (the 🔗 one too when its domain is fix.kyuubi.dev): upload when the extension can
  RBE.pushAfterCopy = (url, permalink, post) => {
    const ext = RBE.ext;
    if (ext && ext.pushAfterCopy) ext.pushAfterCopy(url, () => RBE.pushBody(permalink, post), RBE.toast);
  };

  RBE.foxButton = (getPermalink, cls = 'rbe-btn', getPost) => RBE.settings?.foxLink === false ? null : RBE.h('button', {
    class: cls + ' rbe-fox-btn', type: 'button', title: 'Copy a ' + FOX + ' link (our own embed fixer)', 'aria-label': 'Copy ' + FOX + ' link',
    onclick: e => { e.preventDefault(); e.stopPropagation(); RBE.copyFox(getPermalink(), getPost && getPost()); }
  }, '🦊');

  // Markdown HTML (Reddit's rendered body) → plain text with its line breaks; parsed inert (DOMParser runs nothing)
  function plain(html) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|h\d|blockquote|pre)>/gi, '$&\n'), 'text/html');
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }

  // A v.redd.it video → { url: video mp4, audio: audio mp4 } from its DASH manifest; the HLS playlist (audio inside) when
  // the manifest can't be read. Highest video at most 1080 tall, best audio.
  RBE.redditVideoFiles = async function (any) {
    const id = (/v\.redd\.it\/([a-z0-9]+)/i.exec(any || '') || [])[1];
    if (!id) return null;
    const base = 'https://v.redd.it/' + id + '/';
    try {
      const r = await fetch(base + 'DASHPlaylist.mpd', { credentials: 'omit' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const x = new DOMParser().parseFromString(await r.text(), 'application/xml');
      const reps = [...x.getElementsByTagName('Representation')].map(rep => {
        const set = rep.parentNode && rep.parentNode.getAttribute ? rep.parentNode : null;
        const mime = rep.getAttribute('mimeType') || (set && (set.getAttribute('mimeType') || set.getAttribute('contentType'))) || '';
        const file = ((rep.getElementsByTagName('BaseURL')[0] || {}).textContent || '').trim();
        return { audio: /audio/i.test(mime) || rep.hasAttribute('audioSamplingRate'), h: +rep.getAttribute('height') || 0, bw: +rep.getAttribute('bandwidth') || 0, file };
      }).filter(v => /^[\w.-]+\.mp4$/i.test(v.file));
      const vids = reps.filter(v => !v.audio).sort((a, b) => a.h - b.h || a.bw - b.bw);
      const fit = vids.filter(v => v.h <= 1080);
      const vid = fit[fit.length - 1] || vids[0];
      const aud = reps.filter(v => v.audio).sort((a, b) => b.bw - a.bw)[0];
      if (vid) return aud ? { url: base + vid.file, audio: base + aud.file } : { url: base + vid.file };
    } catch {}
    return { url: base + 'HLSPlaylist.m3u8' };
  };

  async function fromFast(p) {
    const m = p.media || {}, media = [];
    for (const it of m.items || []) if (okMedia(it.url || it.preview)) media.push({ kind: 'image', url: it.url || it.preview });
    if (m.video && m.video.hls) { const v = await RBE.redditVideoFiles(m.video.hls); if (v) media.push(Object.assign({ kind: 'video' }, v)); }
    if (!media.length && okMedia(m.thumb)) media.push({ kind: 'image', url: m.thumb });
    return {
      author: p.author ? { name: p.author, handle: p.author } : undefined,
      title: p.title || '', text: plain(p.text).slice(0, 8000),
      createdAt: p.created ? new Date(p.created).toISOString() : undefined,
      counts: { likes: p.score || 0, replies: p.comments || 0 },
      sensitive: !!p.nsfw, media
    };
  }

  async function fromJson(d) {
    const src = (d.crosspost_parent_list && d.crosspost_parent_list[0]) || d;
    const media = [];
    for (const it of RBE.extractMedia(d).items) {
      if (it.type === 'image') media.push({ kind: 'image', url: it.src });
      else if (it.type === 'mp4') media.push({ kind: it.silent ? 'gif' : 'video', url: it.src });
      else if (it.type === 'rvideo') { const v = await RBE.redditVideoFiles(it.hls || it.fallback || it.dash); if (v) media.push(Object.assign({ kind: it.gif ? 'gif' : 'video' }, v)); }
      if (it.caption && media.length && !media[media.length - 1].alt) media[media.length - 1].alt = String(it.caption);
    }
    const ok = media.filter(x => okMedia(x.url));
    if (!ok.length) {
      const poster = fix(src.preview && src.preview.images && src.preview.images[0] && src.preview.images[0].source && src.preview.images[0].source.url);
      if (okMedia(poster)) ok.push({ kind: 'image', url: poster });
    }
    return {
      author: d.author ? { name: d.author, handle: d.author } : undefined,
      title: d.title || '', text: String(src.selftext || '').slice(0, 8000),
      createdAt: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : undefined,
      counts: { likes: d.score || 0, replies: d.num_comments || 0 },
      sensitive: !!d.over_18, media: ok.slice(0, 20)
    };
  }

  RBE.pushBody = async function (permalink, post) {
    if (!permalink) return null;
    let body;
    if (post && post.media !== undefined && post.kind) body = await fromFast(post);
    else {
      let d = post && post.name ? post : null;
      const id = (/\/comments\/([a-z0-9]+)/i.exec(permalink) || [])[1];
      if (!d && id && RBE.getPost) d = await RBE.getPost('t3_' + id).catch(() => null);
      if (!d) return null;
      body = await fromJson(d);
    }
    body.url = 'https://www.reddit.com' + pathOf(permalink);
    body.media = (body.media || []).filter(x => okMedia(x.url));
    return body;
  };
})();
