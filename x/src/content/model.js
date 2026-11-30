/* X Fast UI: the domain model. Pure functions that turn X's raw GraphQL payloads into flat records.
   X changes these shapes without notice (fields move, get renamed, disappear), so nothing here trusts anything:
   every read goes through a safe getter, a missing or odd field becomes an empty value, and no function throws
   (a record we cannot make sense of comes back as null or as { unavailable: true }).
     XBB.model.normalizeTweet(raw, opts)   Tweet / TweetWithVisibilityResults / TweetTombstone / TweetUnavailable
     XBB.model.normalizeUser(raw)          User / UserUnavailable
     XBB.model.extractTimeline(data, opts) instructions -> { items, cursors, rawEntryCount, skippedPromoted }
     XBB.model.extractUser(data)           the user of a UserByScreenName-like response
   Tweet record: { type:'tweet', id, conversationId, url, createdAt (ISO), createdAtMs, text, lang, isLongform,
     author, entities:{urls,mentions,hashtags}, media[], quote, retweetedBy, replyTo, card, communityNote, stats,
     viewer, source, sensitive, interstitial }. A retweet is the ORIGINAL tweet with `retweetedBy` set. */
(() => {
  const isObj = v => v !== null && typeof v === 'object';
  const isArr = Array.isArray;
  const arr = v => isArr(v) ? v : [];
  const str = v => typeof v === 'string' ? v : (typeof v === 'number' && isFinite(v) ? String(v) : '');
  const num = v => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && isFinite(n) ? n : 0; };
  const has = v => v !== undefined && v !== null && v !== '';
  const seenTr = new Set();
  const get = (o, ...path) => { let c = o; for (const k of path) { if (!isObj(c)) return undefined; c = c[k]; } return c; };
  const idx = v => isArr(v) && v.length >= 2 ? [num(v[0]), num(v[1])] : null;
  const MAX_DEPTH = 3;

  const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" };
  const unescapeHtml = s => s.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, m => ENT[m]);

  // "Wed Oct 10 20:19:24 +0000 2018" (what X sends) or anything Date.parse takes -> ms, or null. The first form is
  // parsed by hand: browsers disagree on it.
  const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  const toMs = v => {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v !== 'string' || !v) return null;
    const m = /^\w{3} (\w{3}) (\d{1,2}) (\d\d):(\d\d):(\d\d) ([+-])(\d\d)(\d\d) (\d{4})$/.exec(v);
    if (m && m[1] in MONTHS) {
      const off = (m[6] === '-' ? -1 : 1) * (+m[7] * 60 + +m[8]) * 60000;
      return Date.UTC(+m[9], MONTHS[m[1]], +m[2], +m[3], +m[4], +m[5]) - off;
    }
    const p = Date.parse(v);
    return isFinite(p) ? p : null;
  };
  const iso = ms => { try { return ms === null ? null : new Date(ms).toISOString(); } catch { return null; } };

  // ---------- users ----------
  // `result` wrappers: user_results / user_result / { result: {...} }
  function unwrap(raw) {
    let r = raw;
    for (let i = 0; i < 4 && isObj(r); i++) {
      if (isObj(r.result)) { r = r.result; continue; }
      if (r.__typename || r.rest_id || r.legacy || r.details) break;
      if (isObj(r.user_results)) r = r.user_results;
      else if (isObj(r.user_result)) r = r.user_result;
      else if (isObj(r.tweet_results)) r = r.tweet_results;
      else break;
    }
    return isObj(r) ? r : null;
  }

  function normalizeUser(raw) {
    try {
      const u = unwrap(raw);
      if (!u) return null;
      if (u.__typename === 'UserUnavailable') return { type: 'user', unavailable: true, id: str(u.rest_id) || null, reason: str(u.reason) || str(get(u, 'unavailable_message', 'text')) || 'unavailable' };
      const l = isObj(u.legacy) ? u.legacy : {};
      const core = isObj(u.core) ? u.core : {};
      const vt = str(get(u, 'verification', 'verified_type')) || str(l.verified_type) || '';
      const blue = u.is_blue_verified === true || get(u, 'verification', 'is_blue_verified') === true || get(u, 'verification', 'verified') === true || l.verified === true || !!vt;
      const rel = isObj(u.relationship_perspectives) ? u.relationship_perspectives : {};
      const rcnt = isObj(u.relationship_counts) ? u.relationship_counts : {};
      const tcnt = isObj(u.tweet_counts) ? u.tweet_counts : {};
      const following = rel.following ?? u.is_following ?? l.following;
      const requested = rel.follow_request_sent ?? u.follow_request_sent ?? l.follow_request_sent;
      const ms = toMs(core.created_at ?? l.created_at);
      const urlEnt = get(l, 'entities', 'url', 'urls', 0);
      return {
        type: 'user',
        id: str(u.rest_id) || str(l.id_str),
        name: str(core.name ?? l.name),
        screenName: str(core.screen_name ?? l.screen_name),
        bio: unescapeHtml(str(l.description ?? get(u, 'profile_bio', 'description'))),
        avatar: str(get(u, 'avatar', 'image_url') ?? l.profile_image_url_https),
        banner: str(l.profile_banner_url ?? u.profile_banner_url ?? get(u, 'banner', 'image_url') ?? get(u, 'profile_banner', 'image_url')),
        followers: num(rcnt.followers ?? l.followers_count ?? l.normal_followers_count),
        following: num(rcnt.following ?? l.friends_count),
        tweetsCount: num(tcnt.tweets ?? l.statuses_count),
        likesCount: num(l.favourites_count),
        mediaCount: num(l.media_count),
        verified: blue,
        verifiedType: vt || (u.is_blue_verified === true ? 'Blue' : (l.verified === true ? 'Legacy' : null)),
        createdAt: iso(ms),
        createdAtMs: ms,
        followingState: following === true ? 'following' : requested === true ? 'requested' : 'none',
        followedBy: (rel.followed_by ?? l.followed_by) === true,
        blocking: (rel.blocking ?? l.blocking) === true,
        muting: (rel.muting ?? l.muting) === true,
        protected: (get(u, 'privacy', 'protected') ?? l.protected) === true,
        location: str(get(u, 'location', 'location') ?? l.location),
        url: str(get(urlEnt, 'expanded_url') ?? l.url),
        pinnedTweetIds: arr(l.pinned_tweet_ids_str).map(str).filter(Boolean)
      };
    } catch { return null; }
  }

  // The user fields a tweet carries about its author (plus bio/counts when present for instant hovercards)
  function authorOf(u) {
    const n = normalizeUser(u);
    if (!n) return { id: '', name: '', screenName: '', avatar: '', verified: false, verifiedType: null };
    return {
      id: n.id, name: n.name, screenName: n.screenName, avatar: n.avatar,
      verified: !!n.verified, verifiedType: n.verifiedType || null,
      bio: n.bio, followers: n.followers, following: n.following,
      followingState: n.followingState, followedBy: n.followedBy,
      protected: n.protected, blocking: n.blocking
    };
  }

  // ---------- tweets ----------
  function entitiesOf(e) {
    e = isObj(e) ? e : {};
    return {
      urls: arr(e.urls).filter(isObj).map(u => ({ url: str(u.url), expandedUrl: str(u.expanded_url) || str(u.url), displayUrl: str(u.display_url), indices: idx(u.indices) })),
      mentions: arr(e.user_mentions).filter(isObj).map(m => ({ id: str(m.id_str), screenName: str(m.screen_name), name: str(m.name), indices: idx(m.indices) })),
      hashtags: arr(e.hashtags).filter(isObj).map(h => ({ text: str(h.text), indices: idx(h.indices) }))
    };
  }

  function mediaOf(m) {
    const type = str(m.type);
    const oi = isObj(m.original_info) ? m.original_info : {};
    const base = { id: str(m.id_str), tcoUrl: str(m.url), width: num(oi.width), height: num(oi.height), alt: str(m.ext_alt_text) || null };
    if (type === 'video' || type === 'animated_gif') {
      const vi = isObj(m.video_info) ? m.video_info : {};
      const vars = arr(vi.variants).filter(v => isObj(v) && typeof v.url === 'string');
      const mp4 = vars.filter(v => v.content_type === 'video/mp4').sort((a, b) => num(b.bitrate) - num(a.bitrate));
      const hls = vars.find(v => /mpegurl/i.test(str(v.content_type)));
      const ar = isArr(vi.aspect_ratio) && num(vi.aspect_ratio[1]) > 0 ? num(vi.aspect_ratio[0]) / num(vi.aspect_ratio[1]) : (base.height ? base.width / base.height : null);
      return Object.assign(base, {
        type: type === 'video' ? 'video' : 'gif',
        url: mp4.length ? mp4[0].url : null,
        bitrate: mp4.length ? num(mp4[0].bitrate) : 0,
        variants: mp4.map(v => ({ url: v.url, bitrate: num(v.bitrate) })),   // every MP4, best first
        hls: hls ? hls.url : null,
        duration: num(vi.duration_millis),
        poster: str(m.media_url_https),
        aspectRatio: ar
      });
    }
    return Object.assign(base, { type: type === 'photo' ? 'photo' : (type || 'unknown'), url: str(m.media_url_https) });
  }

  // Card binding values: [{ key, value: { string_value | boolean_value | image_value, type } }] (or a key->value map)
  function bindingsOf(bv) {
    const out = {};
    const put = (k, v) => {
      if (typeof k !== 'string' || !isObj(v)) return;
      out[k] = has(v.string_value) ? v.string_value : v.boolean_value !== undefined ? v.boolean_value : (v.image_value ?? v.user_value ?? null);
    };
    if (isArr(bv)) for (const b of bv) { if (isObj(b)) put(b.key, b.value); }
    else if (isObj(bv)) for (const k of Object.keys(bv)) put(k, bv[k]);
    return out;
  }
  const IMG_KEYS = ['thumbnail_image_original', 'thumbnail_image_large', 'summary_photo_image_original', 'photo_image_full_size_original',
    'thumbnail_image', 'summary_photo_image', 'player_image_original', 'player_image'];
  function cardOf(c) {
    if (!isObj(c)) return null;
    const leg = isObj(c.legacy) ? c.legacy : c;
    const name = str(leg.name ?? c.name);
    const b = bindingsOf(leg.binding_values ?? c.binding_values);
    const poll = /^poll(\d)choice/.exec(name);
    if (poll) {
      const choices = [];
      for (let i = 1; i <= +poll[1]; i++) choices.push({ label: str(b['choice' + i + '_label']), count: num(b['choice' + i + '_count']) });
      const end = toMs(b.end_datetime_utc);
      return { kind: 'poll', name, choices, total: choices.reduce((n, x) => n + x.count, 0), endTime: iso(end), endTimeMs: end, final: b.counts_are_final === true };
    }
    let thumb = null;
    for (const k of IMG_KEYS) { if (isObj(b[k]) && str(b[k].url)) { thumb = { url: str(b[k].url), width: num(b[k].width), height: num(b[k].height) }; break; } }
    const title = str(b.title), url = str(b.card_url) || str(leg.url);
    if (title || url) return { kind: 'link', name, title, description: str(b.description), domain: str(b.vanity_url) || str(b.domain), url, thumb };
    return { kind: 'other', name };
  }

  function communityNoteOf(bw) {
    if (!isObj(bw)) return null;
    return { noteId: str(get(bw, 'note', 'rest_id')), title: str(bw.title), shortTitle: str(bw.shorttitle), text: unescapeHtml(str(get(bw, 'subtitle', 'text'))), url: str(bw.destinationUrl), visualStyle: str(bw.visualStyle) };
  }

  const unavailable = (reason, kind, id) => ({ type: 'unavailable', unavailable: true, id: id || null, kind, reason: reason || 'This post is unavailable.' });

  // `raw` may be a tweet_results wrapper ({ result }), the result itself, a TweetWithVisibilityResults ({ tweet }),
  // or a tombstone. Nothing here throws.
  function normalizeTweet(raw, opts) {
    try { return tweetRecord(raw, (opts && opts._d) || 0); } catch { return null; }
  }

  function tweetRecord(raw, depth) {
    if (depth > MAX_DEPTH) return null;
    let t = unwrap(raw), interstitial = null;
    if (!t) return null;
    // TweetWithVisibilityResults wraps the real tweet one level down
    for (let i = 0; i < 3 && t && !t.legacy && (t.__typename === 'TweetWithVisibilityResults' || isObj(t.tweet)); i++) {
      interstitial = str(get(t, 'tweetInterstitial', 'text', 'text')) || interstitial;
      t = unwrap(t.tweet);
    }
    if (!t) return null;
    if (t.__typename === 'TweetTombstone' || (!t.legacy && isObj(t.tombstone))) return unavailable(str(get(t, 'tombstone', 'text', 'text')), 'tombstone');
    if (t.__typename === 'TweetUnavailable') return unavailable(str(t.reason) || 'Unavailable', 'unavailable');
    const l = isObj(t.legacy) ? t.legacy : null;
    const det = isObj(t.details) ? t.details : {};
    const cnt = isObj(t.counts) ? t.counts : {};
    const per = isObj(t.perspective) ? t.perspective : {};
    const id = str(t.rest_id) || str(get(l, 'id_str'));
    if (!l && !id) return null;
    const lg = l || {};

    // A retweet is the retweeter's tweet pointing at the original: return the original, say who retweeted it
    const rtRaw = get(t, 'retweeted_status_result') ?? get(lg, 'retweeted_status_result');
    if (rtRaw && depth < MAX_DEPTH) {
      const inner = tweetRecord(rtRaw, depth + 1);
      if (inner) {
        const who = authorOf(get(t, 'core', 'user_results'));
        const rms = toMs(det.created_at_ms ?? lg.created_at);
        inner.retweetedBy = { id: who.id, name: who.name, screenName: who.screenName, tweetId: id, createdAt: iso(rms), createdAtMs: rms };
        return inner;
      }
    }

    const author = authorOf(get(t, 'core', 'user_results'));
    // X's own auto-translate (Grok) can hand us the post already translated, with the other version in a field
    // whose name mentions "transl": log where (once per key path) and keep that text as altText.
    const trStrings = [];
    try {
      const walk = (o, path, d, inTr) => {
        if (!isObj(o) || d > 4) return;
        for (const k of Object.keys(o)) {
          if (k === 'core' || k === 'quoted_status_result' || k === 'retweeted_status_result') continue;
          const v = o[k], p2 = path ? path + '.' + k : k, here = inTr || /transl/i.test(k);
          if (here && typeof v === 'string' && v.length >= 8) trStrings.push(v);
          if (/transl/i.test(k) && v != null && v !== false && !seenTr.has(p2)) { seenTr.add(p2); try { console.info('[XBB fast] translation field', p2, JSON.stringify(v).slice(0, 300)); } catch {} }
          if (isObj(v)) walk(v, p2, d + 1, here);
        }
      };
      walk(t, '', 0, false);
    } catch {}
    const note = get(t, 'note_tweet', 'note_tweet_results', 'result');
    const isLong = isObj(note) && typeof note.text === 'string' && note.text.length > 0;
    let text, ents;
    if (isLong) { text = unescapeHtml(note.text); ents = note.entity_set; }
    else {
      text = unescapeHtml(str(det.full_text ?? lg.full_text ?? lg.text));
      ents = (isArr(t.url_entities) || isArr(t.mention_entities) || isArr(det.hashtag_entities))
        ? { urls: t.url_entities, user_mentions: t.mention_entities, hashtags: det.hashtag_entities }
        : lg.entities;
      // What X shows: without the reply mentions in front and the media link behind (positions count code points)
      const r = idx(det.display_text_range ?? lg.display_text_range);
      if (r && r[1] > r[0]) { const cps = Array.from(text); if (r[1] <= cps.length) text = cps.slice(r[0], r[1]).join(''); }
    }
    // the other version of the text, and whether it is the original (the post's own language)
    let altText = '', altIsOriginal = false;
    {
      const cur = text.trim();
      const alt = trStrings.map(x => unescapeHtml(x).trim()).filter(x => x && x !== cur).sort((x, y) => y.length - x.length)[0];
      if (alt) {
        altText = alt;
        const lang0 = str(det.lang ?? lg.lang).toLowerCase().split('-')[0];
        const NONLATIN = /^(ja|zh|ko|ar|ru|uk|hi|th|he|fa|el|bn|ta|te|ur)$/.test(lang0);
        const nl = x => { let n = 0, m = 0; for (const c of x) { if (/[\s0-9.,!?'"\-:;()]/.test(c)) continue; m++; if (!/[A-Za-z\u00C0-\u024F]/.test(c)) n++; } return m ? n / m : 0; };
        altIsOriginal = NONLATIN ? nl(alt) > nl(cur) : true;
      }
    }
    const mediaRaw = isArr(t.media_entities2) ? t.media_entities2 : isArr(get(lg, 'extended_entities', 'media')) ? lg.extended_entities.media : get(lg, 'entities', 'media');
    const ms = toMs(det.created_at_ms ?? lg.created_at);
    const sn = author.screenName;
    const views = get(t, 'views', 'count');

    const quoteRaw = get(t, 'quoted_status_result');
    const replyId = str(lg.in_reply_to_status_id_str ?? det.in_reply_to_status_id_str);
    return {
      type: 'tweet',
      id,
      conversationId: str(lg.conversation_id_str) || id,
      url: 'https://x.com/' + (sn || 'i') + '/status/' + id,
      createdAt: iso(ms),
      createdAtMs: ms,
      text: text.trim(),
      lang: str(det.lang ?? lg.lang),
      translatable: t.is_translatable === true || det.is_translatable === true || lg.is_translatable === true,
      isLongform: isLong,
      author,
      entities: entitiesOf(ents),
      media: arr(mediaRaw).filter(isObj).map(mediaOf),
      quote: quoteRaw ? tweetRecord(quoteRaw, depth + 1) : null,
      retweetedBy: null,
      replyTo: replyId || str(lg.in_reply_to_screen_name) ? { tweetId: replyId || null, userId: str(lg.in_reply_to_user_id_str) || null, screenName: str(lg.in_reply_to_screen_name) || null } : null,
      card: cardOf(t.card),
      communityNote: communityNoteOf(t.birdwatch_pivot),
      stats: {
        replies: num(cnt.reply_count ?? lg.reply_count),
        retweets: num(cnt.retweet_count ?? lg.retweet_count),
        quotes: num(cnt.quote_count ?? lg.quote_count),
        likes: num(cnt.favorite_count ?? lg.favorite_count),
        bookmarks: num(cnt.bookmark_count ?? lg.bookmark_count),
        views: has(views) ? num(views) : null
      },
      viewer: {
        liked: (per.favorited ?? lg.favorited) === true,
        retweeted: (per.retweeted ?? lg.retweeted) === true,
        bookmarked: (per.bookmarked ?? lg.bookmarked) === true
      },
      source: str(t.source).replace(/<[^>]*>/g, '').trim(),
      sensitive: lg.possibly_sensitive === true,
      interstitial
    };
  }

  // ---------- timelines ----------
  // `instructions` sits at a different depth in every response (home_timeline_urt, threaded_conversation_with_
  // injections_v2, user.result.timeline.timeline, search_by_raw_query.search_timeline.timeline, bookmark_timeline_v2.
  // timeline, ...): find it instead of naming the path. Breadth first, bounded.
  function findInstructions(root) {
    if (isArr(root)) return root;
    const q = [root];
    let empty = null;
    for (let n = 0; q.length && n < 3000; n++) {
      const c = q.shift();
      if (!isObj(c)) continue;
      if (isArr(c.instructions)) {
        if (c.instructions.length) return c.instructions;
        if (!empty) empty = c.instructions;
      }
      for (const k in c) { const v = c[k]; if (isObj(v) && !isArr(v)) q.push(v); }
    }
    return empty;
  }

  const isPromoted = (ic, entryId) => !!(ic && (ic.promotedMetadata || ic.promoted_metadata || get(ic, 'tweet_results', 'result', 'promotedMetadata') || get(ic, 'tweet_results', 'result', 'promoted_metadata'))) || /(^|-)(promoted|ad)-|promotedtweet/i.test(entryId || '');

  function extractTimeline(data, opts) {
    const keepPromoted = !!(opts && opts.keepPromoted);
    const out = { items: [], cursors: { top: null, bottom: null, showMore: [] }, rawEntryCount: 0, skippedPromoted: 0, hasInstructions: false, instructionTypes: [] };
    try {
      const ins = findInstructions(data);
      if (!ins) return out;
      out.hasInstructions = true;
      // feedback actions (Not interested, Show fewer…) sit in response_objects.feedback_actions, keyed; an entry names its keys
      const fbActions = new Map();
      {
        const q = [data];
        for (let n = 0; q.length && n < 3000; n++) {
          const o = q.shift();
          if (!isObj(o)) continue;
          const acts = o.feedback_actions ?? o.feedbackActions;
          if (isArr(acts)) {
            for (const a of acts) {
              const v = isObj(a) && isObj(a.value) ? a.value : null;
              if (v) fbActions.set(str(a.key), { type: str(v.feedback_type ?? v.feedbackType), url: str(v.feedback_url ?? v.feedbackUrl), child: arr(v.child_keys ?? v.childKeys).map(str) });
            }
            continue;
          }
          for (const k in o) { const v = o[k]; if (isObj(v)) q.push(v); }
        }
      }
      const dontLikeUrl = keys => {
        for (const k of arr(keys)) { const a = fbActions.get(str(k)); if (a && a.type === 'DontLike' && /^\/?2\/timeline\/feedback\.json\?/.test(a.url)) return a.url; }
        return '';
      };
      const cursor = (c, entryId) => {
        const v = str(c.value);
        if (!v) return;
        const type = str(c.cursorType ?? c.cursor_type) || (/^cursor-top/.test(entryId || '') ? 'Top' : /^cursor-bottom/.test(entryId || '') ? 'Bottom' : '');
        if (type === 'Top') out.cursors.top = v;
        else if (type === 'Bottom') out.cursors.bottom = v;
        else if (/^ShowMore/.test(type)) out.cursors.showMore.push({ type, value: v });
      };
      const item = (ic, meta) => {
        if (!isObj(ic)) return;
        const kind = str(ic.itemType) || str(ic.__typename);
        if (kind === 'TimelineTweet') {
          const promoted = isPromoted(ic, meta.entryId);
          if (promoted && !keepPromoted) { out.skippedPromoted++; return; }
          const tweet = normalizeTweet(ic.tweet_results);
          if (!tweet) return;
          if (fbActions.size) {
            const fk = get(ic, 'feedback_info', 'feedback_keys') ?? get(ic, 'feedbackInfo', 'feedbackKeys') ?? meta.feedbackKeys;
            const u = dontLikeUrl(fk);
            if (u) tweet.notInterestedUrl = u;
          }
          out.items.push({ kind: 'tweet', entryId: meta.entryId, sortIndex: meta.sortIndex, tweet, promoted, display: str(ic.tweetDisplayType ?? ic.display_type) || null,
            pinned: !!meta.pinned, moduleId: meta.moduleId || null, moduleIndex: meta.moduleIndex ?? null });
        } else if (kind === 'TimelineUser') {
          const user = normalizeUser(ic.user_results);
          if (user) out.items.push({ kind: 'user', entryId: meta.entryId, sortIndex: meta.sortIndex, user, promoted: isPromoted(ic, meta.entryId), moduleId: meta.moduleId || null, moduleIndex: meta.moduleIndex ?? null });
        } else if (kind === 'TimelineTimelineCursor') cursor(ic, meta.entryId);
      };
      const moduleItems = (items, moduleId, sortIndex) => {
        arr(items).forEach((it, i) => {
          out.rawEntryCount++;
          if (!isObj(it)) return;
          const ic = get(it, 'item', 'itemContent') ?? get(it, 'item', 'content') ?? it.itemContent ?? it.content;
          item(ic, { entryId: str(it.entryId ?? it.entry_id) || moduleId, sortIndex, moduleId, moduleIndex: i });
        });
      };
      const entry = (e, pinned) => {
        out.rawEntryCount++;
        if (!isObj(e) || !isObj(e.content)) return;
        const c = e.content, entryId = str(e.entryId ?? e.entry_id), sortIndex = str(e.sortIndex ?? e.sort_index) || null;
        const type = str(c.entryType) || str(c.__typename);
        if (type === 'TimelineTimelineCursor' || has(c.cursorType) || has(c.cursor_type)) cursor(c, entryId);
        else if (type === 'TimelineTimelineModule' || isArr(c.items)) {
          if (isPromoted(null, entryId) && !keepPromoted) { out.skippedPromoted++; return; }
          moduleItems(c.items, entryId, sortIndex);
        } else item(c.itemContent ?? c.content, { entryId, sortIndex, pinned, feedbackKeys: get(c, 'feedback_info', 'feedback_keys') ?? get(c, 'feedbackInfo', 'feedbackKeys') });
      };
      for (const i of ins) {
        if (!isObj(i)) continue;
        const t = i.type || i.__typename;
        if (t) out.instructionTypes.push(t);
        if (t === 'TimelineAddEntries' || (!t && isArr(i.entries)) || (isArr(i.entries) && !t.includes('Remove'))) {
          for (const e of arr(i.entries)) entry(e, false);
        } else if (t === 'TimelineReplaceEntry') {
          entry(i.entry, false);
        } else if (t === 'TimelinePinEntry') {
          entry(i.entry, true);
        } else if (t === 'TimelineAddToModule' || isArr(i.moduleItems)) {
          moduleItems(i.moduleItems, str(i.moduleEntryId), null);
        }
      }
    } catch {}
    return out;
  }

  // The user in a UserByScreenName-like response: the first `User` object under `data`
  function extractUser(data) {
    try {
      const q = [data];
      for (let n = 0; q.length && n < 3000; n++) {
        const c = q.shift();
        if (!isObj(c) || isArr(c)) { if (isArr(c)) for (const v of c) if (isObj(v)) q.push(v); continue; }
        if ((c.__typename === 'User' || c.__typename === 'UserUnavailable') && (c.rest_id || c.reason)) return normalizeUser(c);
        for (const k in c) { const v = c[k]; if (isObj(v)) q.push(v); }
      }
    } catch {}
    return null;
  }

  // pbs.twimg.com avatars come as `_normal` (48 px); `_bigger`, `_200x200`, `_400x400` are the other sizes
  const avatarSize = (url, size) => typeof url === 'string' ? url.replace(/_(?:normal|bigger|mini|200x200|400x400|reasonably_small)(\.\w+)$/, '_' + size + '$1') : '';

  // ---------- REST (1.1 / 2) shapes: flat legacy objects, keyed by id ----------
  // A v1.1 user ({ id_str, screen_name, ... }) or tweet ({ id_str, full_text, user_id_str, ... }) wrapped the way
  // GraphQL sends them, so the normalizers above read them like any other.
  const legacyUser = (u, id) => !isObj(u) ? null : (u.legacy || u.core || u.__typename) ? u : { __typename: 'User', rest_id: str(u.id_str) || str(id) || str(u.id), legacy: u };
  function legacyTweet(t, users) {
    if (!isObj(t)) return null;
    if (t.legacy || t.__typename) return normalizeTweet(t);
    const uid = str(t.user_id_str) || str(get(t, 'user', 'id_str'));
    const u = (isObj(users) && users[uid]) || t.user;
    return normalizeTweet({ __typename: 'Tweet', rest_id: str(t.id_str) || str(t.id), legacy: t, core: { user_results: { result: legacyUser(u, uid) } } });
  }
  // sortIndex values are big decimal strings: longer is larger, else compare as text
  const cmpSort = (a, b) => a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0;
  const ICON_KIND = [[/heart|like|favorite/i, 'like'], [/retweet|repost/i, 'rt'], [/person|follow/i, 'follow'], [/reply|comment|conversation/i, 'reply'],
    [/mention|at_?sign/i, 'mention'], [/milestone|bird|bell|recommend|spaces|live|safety|security|alert/i, 'bell']];
  const iconKind = s => { for (const [re, k] of ICON_KIND) if (re.test(s || '')) return k; return 'bell'; };

  // Notifications, from either shape X has served them in:
  //   REST /i/api/2/notifications/{all,mentions}.json: globalObjects { notifications, tweets, users } + timeline.instructions
  //     ({ addEntries: { entries } }, { markEntriesUnreadGreaterThanSortIndex: { sortIndex } }, cursors under content.operation)
  //   GraphQL NotificationsTimeline (Relay era): TimelineNotification items { rich_message, notification_icon, template:
  //     { from_users, target_objects }, timestamp_ms, notification_url } and TimelineTweet items (mentions, replies)
  // -> { ok, items: [{ kind: 'notification'|'tweet', id, icon, text, users: [user], tweet, tweetId, url, timeMs, unread }], cursors }
  function extractNotifications(data) {
    const out = { ok: false, items: [], cursors: { top: null, bottom: null } };
    try {
      const g = isObj(data) && isObj(data.globalObjects) ? data.globalObjects : null;
      if (g) {
        out.ok = true;
        const users = isObj(g.users) ? g.users : {}, tweets = isObj(g.tweets) ? g.tweets : {}, notes = isObj(g.notifications) ? g.notifications : {};
        const tw = id => tweets[id] ? legacyTweet(tweets[id], users) : null;
        const usr = id => users[id] ? normalizeUser(legacyUser(users[id], id)) : null;
        const note = (n, id, sort, unread, ref) => {
          const tpl = get(n, 'template', 'aggregateUserActionsV1') || {};
          const us = arr(tpl.fromUsers).map(x => usr(str(get(x, 'user', 'id')))).filter(Boolean);
          if (!us.length && ref) for (const uid of arr(ref.fromUsers)) { const u = usr(str(uid)); if (u) us.push(u); }
          const tweetId = arr(tpl.targetObjects).map(x => str(get(x, 'tweet', 'id'))).filter(Boolean)[0] || null;
          return { kind: 'notification', id: str(n.id) || id, icon: iconKind(str(get(n, 'icon', 'id'))), text: unescapeHtml(str(get(n, 'message', 'text'))), users: us,
            tweet: tweetId ? tw(tweetId) : null, tweetId, url: str(get(ref, 'url', 'url')), timeMs: num(n.timestampMs) || null, unread, sortIndex: sort };
        };
        const entries = [];
        let unreadAbove = '';
        for (const i of arr(get(data, 'timeline', 'instructions'))) {
          if (!isObj(i)) continue;
          const ae = i.addEntries || (isArr(i.entries) ? i : null);
          if (ae) for (const e of arr(ae.entries)) entries.push(e);
          if (isObj(i.markEntriesUnreadGreaterThanSortIndex)) unreadAbove = str(i.markEntriesUnreadGreaterThanSortIndex.sortIndex);
        }
        const seen = new Set();
        for (const e of entries) {
          if (!isObj(e)) continue;
          const sort = str(e.sortIndex ?? e.sort_index), c = isObj(e.content) ? e.content : {};
          const cur = get(c, 'operation', 'cursor');
          if (isObj(cur)) { const t = str(cur.cursorType); if (t === 'Top') out.cursors.top = str(cur.value); else if (t === 'Bottom') out.cursors.bottom = str(cur.value); continue; }
          const ic = get(c, 'item', 'content') || {};
          const unread = !!(unreadAbove && sort && cmpSort(sort, unreadAbove) > 0);
          if (isObj(ic.notification)) {
            const id = str(ic.notification.id), n = notes[id];
            if (!isObj(n) || seen.has(id)) continue;
            seen.add(id);
            out.items.push(note(n, id, sort, unread, ic.notification));
          } else if (isObj(ic.tweet)) {
            const id = str(ic.tweet.id), t = tw(id);
            if (!t || t.type !== 'tweet' || seen.has('t' + id)) continue;
            seen.add('t' + id);
            out.items.push({ kind: 'tweet', id: 't' + id, icon: 'reply', text: '', users: [t.author], tweet: t, tweetId: id, url: '', timeMs: t.createdAtMs, unread, sortIndex: sort });
          }
        }
        if (!entries.length) {
          for (const id of Object.keys(notes)) if (isObj(notes[id])) out.items.push(note(notes[id], id, '', false, null));
          out.items.sort((a, b) => (b.timeMs || 0) - (a.timeMs || 0));
        }
        return out;
      }
      const ins = findInstructions(data);
      if (!ins) return out;
      out.ok = true;
      let unreadAbove = '';
      const entries = [];
      for (const i of ins) {
        if (!isObj(i)) continue;
        const t = str(i.type || i.__typename);
        if (/Unread/.test(t)) unreadAbove = str(i.sort_index ?? i.sortIndex) || unreadAbove;
        else if (isArr(i.entries)) for (const e of i.entries) entries.push(e);
        else if (isObj(i.entry)) entries.push(i.entry);
      }
      const seen = new Set();
      for (const e of entries) {
        if (!isObj(e) || !isObj(e.content)) continue;
        const c = e.content, entryId = str(e.entryId ?? e.entry_id), sort = str(e.sortIndex ?? e.sort_index);
        if (has(c.cursorType) || has(c.cursor_type) || /Cursor/.test(str(c.entryType || c.__typename))) {
          const t = str(c.cursorType ?? c.cursor_type), v = str(c.value);
          if (t === 'Top') out.cursors.top = v; else if (t === 'Bottom') out.cursors.bottom = v;
          continue;
        }
        const ic = c.itemContent ?? c.content ?? get(c, 'item', 'itemContent') ?? get(c, 'item', 'content');
        if (!isObj(ic)) continue;
        const kind = str(ic.itemType) || str(ic.__typename);
        const unread = !!(unreadAbove && sort && cmpSort(sort, unreadAbove) > 0);
        if (kind === 'TimelineNotification') {
          const tpl = isObj(ic.template) ? ic.template : {};
          const us = arr(tpl.from_users ?? tpl.fromUsers).map(x => normalizeUser(isObj(x) ? (x.user_results ?? x) : null)).filter(u => u && !u.unavailable && u.id);
          let tweet = null;
          for (const o of arr(tpl.target_objects ?? tpl.targetObjects)) { const r = isObj(o) ? (o.tweet_results ?? get(o, 'tweet', 'tweet_results')) : null; if (r) { tweet = normalizeTweet(r); if (tweet) break; } }
          const id = str(ic.id) || entryId;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          out.items.push({ kind: 'notification', id, icon: iconKind(str(ic.notification_icon ?? get(ic, 'icon', 'id'))), text: unescapeHtml(str(get(ic, 'rich_message', 'text') ?? get(ic, 'message', 'text'))),
            users: us, tweet: tweet && tweet.type === 'tweet' ? tweet : null, tweetId: tweet && tweet.id ? tweet.id : null, url: str(get(ic, 'notification_url', 'url')), timeMs: num(ic.timestamp_ms ?? ic.timestampMs) || null, unread, sortIndex: sort });
        } else if (kind === 'TimelineTweet') {
          const t = normalizeTweet(ic.tweet_results);
          if (!t || t.type !== 'tweet' || seen.has('t' + t.id)) continue;
          seen.add('t' + t.id);
          out.items.push({ kind: 'tweet', id: 't' + t.id, icon: 'reply', text: '', users: [t.author], tweet: t, tweetId: t.id, url: '', timeMs: t.createdAtMs, unread, sortIndex: sort });
        }
      }
    } catch {}
    return out;
  }

  // The unread count in a badge response: REST badge_count.json ({ ntab_unread_count, dm_unread_count, ... }) or the
  // GraphQL fetchNotificationBadgeCountsQuery (the same names somewhere under data). null when none is there.
  function badgeCounts(data) {
    const out = { notifications: null, messages: null };
    try {
      const q = [data];
      for (let n = 0; q.length && n < 500; n++) {
        const c = q.shift();
        if (!isObj(c)) continue;
        for (const k of Object.keys(c)) {
          const v = c[k];
          if (typeof v === 'number' && isFinite(v)) {
            if (out.notifications === null && /ntab.*unread|unread.*ntab|^notifications?_?unread_?count$/i.test(k)) out.notifications = v;
            else if (out.messages === null && /^dm_?unread_?count$/i.test(k)) out.messages = v;
          } else if (isObj(v)) q.push(v);
        }
      }
    } catch {}
    return out;
  }

  // Direct messages from X's REST API (/i/api/1.1/dm/...): inbox_initial_state, inbox_timeline, conversation_timeline,
  // or a new2.json answer ({ entries, users }). Each holds `entries` ([{ message: { id, time, conversation_id,
  // message_data: { sender_id, text, entities, attachment } } }, ...]), `users` (v1.1 users by id) and `conversations`.
  // -> { ok, conversations: [...newest first], messages: [...as given], users: { id: user }, cursor, status, minEntryId }
  function extractDm(data) {
    const out = { ok: false, conversations: [], messages: [], users: {}, cursor: null, status: '', minEntryId: '' };
    try {
      const box = get(data, 'inbox_initial_state') || get(data, 'conversation_timeline') || get(data, 'inbox_timeline') || get(data, 'user_events')
        || (isObj(data) && (isArr(data.entries) || isObj(data.conversations)) ? data : null);
      if (!isObj(box)) return out;
      out.ok = true;
      const users = isObj(box.users) ? box.users : {};
      for (const id of Object.keys(users)) { const u = normalizeUser(legacyUser(users[id], id)); if (u && !u.unavailable) out.users[u.id || id] = u; }
      out.cursor = str(box.cursor) || null;
      out.status = str(box.status);
      out.minEntryId = str(box.min_entry_id);
      for (const e of arr(box.entries)) {
        const m = isObj(e) ? e.message : null;
        if (!isObj(m)) continue;
        const md = isObj(m.message_data) ? m.message_data : {};
        const att = isObj(md.attachment) ? md.attachment : {};
        const pic = att.photo || att.animated_gif || att.video;
        out.messages.push({
          id: str(m.id) || str(md.id), convId: str(m.conversation_id), senderId: str(md.sender_id), time: num(m.time ?? md.time) || null,
          text: unescapeHtml(str(md.text)), entities: entitiesOf(md.entities),
          media: isObj(pic) ? { type: att.photo ? 'photo' : att.video ? 'video' : 'gif', url: str(pic.media_url_https), tcoUrl: str(pic.url), width: num(get(pic, 'original_info', 'width')), height: num(get(pic, 'original_info', 'height')) } : null,
          tweetUrl: str(get(att, 'tweet', 'expanded_url')) || null, requestId: str(m.request_id),
          encrypted: !!(md.encrypted || m.encrypted || md.encrypted_text || m.is_e2ee)
        });
      }
      const convs = isObj(box.conversations) ? box.conversations : {};
      for (const id of Object.keys(convs)) {
        const c = convs[id];
        if (!isObj(c)) continue;
        const type = str(c.type);
        out.conversations.push({
          id: str(c.conversation_id) || id, type, group: /GROUP/i.test(type), name: str(c.name),
          avatar: str(get(c, 'avatar', 'image', 'original_info', 'url') ?? get(c, 'avatar_image_https')),
          participants: arr(c.participants).map(p => str(isObj(p) ? p.user_id : p)).filter(Boolean),
          sortEventId: str(c.sort_event_id), sortTime: num(c.sort_timestamp), lastRead: str(c.last_read_event_id),
          trusted: c.trusted !== false, muted: c.muted === true, readOnly: c.read_only === true, status: str(c.status), minEntryId: str(c.min_entry_id),
          encrypted: c.is_e2ee === true || c.e2ee === true || c.encrypted === true || c.is_encrypted === true || /ENCRYPT|E2EE|XCHAT/i.test(type)
        });
      }
      out.conversations.sort((a, b) => b.sortTime - a.sortTime || cmpSort(b.sortEventId, a.sortEventId));
    } catch {}
    return out;
  }

  XBB.model = { normalizeTweet, normalizeUser, extractTimeline, extractUser, avatarSize, toMs,
    legacyUser, legacyTweet, extractNotifications, badgeCounts, extractDm, cmpSort };
})();
