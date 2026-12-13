// Reddit Fast UI test fixtures: the structure of www.reddit.com's feed markup as seen on 2026-12-10 (tags, attributes,
// slots, the load-after chain, streamed <template for> chunks), with made-up titles, users and subreddits.
// Shared by test/reddit-fast-api-offline.mjs and test/reddit-fast-offline.mjs.
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export const attrs = o => Object.entries(o).map(([k, v]) => v === true ? k : `${k}="${esc(v)}"`).join(' ');
export const post = (id, type, extra = {}, inner = '') => `<shreddit-post ${attrs({
  'data-ks-item': true, class: 'block relative cursor-pointer', permalink: `/r/testsub/comments/${id}/a_title/`, 'content-href': `https://www.reddit.com/r/testsub/comments/${id}/a_title/`,
  'view-context': 'AggregateFeed', 'comment-count': '12', 'view-type': 'cardView', feedindex: '0', 'created-timestamp': '2026-12-06T16:56:07.391000+0000', domain: 'self.testsub',
  id: 't3_' + id, 'post-title': 'Title of ' + id, 'post-type': type, score: '42', 'upvote-ratio': '0.95', 'subreddit-id': 't5_test1', 'subreddit-prefixed-name': 'r/testsub',
  'author-id': 't2_auth1', author: 'some_author', icon: 'https://styles.redditmedia.com/t5_auth/styles/profileIcon_a.png', 'recommendation-source': 'user_to_post', 'subreddit-name': 'testsub',
  'item-state': 'UNMODERATED', ...extra })}>
  <a slot="full-post-link" href="/r/testsub/comments/${id}/a_title/"></a>
  <span slot="credit-bar"><img class="mb-0 shreddit-subreddit-icon__icon round" alt="" src="https://styles.redditmedia.com/t5_test1/icon.png"></span>
  <shreddit-post-flair slot="post-flair"><span> Discussion </span></shreddit-post-flair>
  ${inner}
</shreddit-post>`;
export const mediaBox = (ar, inner) => `<div slot="post-media-container"><div><div></div><div style="
    aspect-ratio: ${ar};
    min-height: 220px;
    max-height: 540px;
  "><div>${inner}</div></div><div></div></div></div>`;
export const IMG = id => mediaBox(1, `<shreddit-media-lightbox-listener post-id="t3_${id}"><div>
  <img alt="" loading="lazy" src="https://preview.redd.it/pic-${id}.jpeg?width=640" srcset="https://preview.redd.it/pic-${id}.jpeg?width=320 320w, https://preview.redd.it/pic-${id}.jpeg?width=640 640w" width="640" height="1209">
  <img alt="r/testsub - pic" loading="lazy" src="https://preview.redd.it/pic-${id}.jpeg?width=640" srcset="https://preview.redd.it/pic-${id}.jpeg?width=640 640w" width="640" height="1209">
  <image-observer></image-observer><div><zoomable-img><img alt="r/testsub - pic" loading="lazy" src="https://i.redd.it/full-${id}.jpeg"></zoomable-img></div></div></shreddit-media-lightbox-listener>`);
export const GALLERY = (id, blurred) => {
  const car = `<shreddit-async-loader><gallery-carousel style="--gallery-initial-height: 540px" post-id="t3_${id}"><ul>
    <li slot="page-1"><img src="https://preview.redd.it/g1-${id}.jpeg?width=1080" width="3024" height="4032" srcset="https://preview.redd.it/g1-${id}.jpeg?width=1080 1080w, https://preview.redd.it/g1-${id}.jpeg?width=2160 2160w" alt="" loading="eager"><figure><img src="https://preview.redd.it/g1-${id}.jpeg?width=1080" width="3024" height="4032"></figure></li>
    <li slot="page-2"><img src="https://preview.redd.it/g2-${id}.jpeg?width=1080" width="1920" height="1080" srcset="https://preview.redd.it/g2-${id}.jpeg?width=1080 1080w" alt="" loading="eager"></li>
  </ul></gallery-carousel></shreddit-async-loader>`;
  const body = blurred
    ? `<shreddit-blurred-container><div slot="blurred"><div style="max-height: 540px;"><a href="#"><img src="https://preview.redd.it/blur-${id}.jpeg?blur=40" alt="x" loading="lazy"></a></div></div><div slot="revealed">${car}</div></shreddit-blurred-container>`
    : car;
  return `<div slot="post-media-container"><div><div></div>${body}</div></div>`;
};
export const VIDEO = id => mediaBox('1.7777777777777777', `<activate-feature><shreddit-async-loader><shreddit-player src="https://v.redd.it/vid${id}/HLSPlaylist.m3u8?f=hd" post-id="t3_${id}" poster="https://external-preview.redd.it/poster-${id}.jpeg" preview="https://v.redd.it/vid${id}/CMAF_96.mp4" caption-url="https://v.redd.it/vid${id}/en.vtt" player-type="in_feed_player">
  <source src="https://v.redd.it/vid${id}/HLSPlaylist.m3u8"><img alt="media poster" loading="lazy" src="https://external-preview.redd.it/poster-${id}.jpeg" slot="poster"></shreddit-player></shreddit-async-loader></activate-feature>`);
export const EMBED = mediaBox('1.78', `<shreddit-async-loader><shreddit-embed providername="YouTube" html="${esc('<iframe width="356" height="200" src="https://www.youtube.com/embed/abc?feature=oembed" frameborder="0"></iframe>')}"></shreddit-embed></shreddit-async-loader>`);
export const BADEMBED = mediaBox('1.78', `<shreddit-embed providername="Evil" html="${esc('<iframe src="javascript:alert(1)"></iframe>')}"></shreddit-embed>`);
// An NSFW/spoiler text body as Reddit sends it (2026-12-10): blurred container + a full-card title link beside the text
export const TEXT_NSFW = id => `<shreddit-post-text-body slot="text-body" post-id="t3_${id}"><div class="text-neutral-content" slot="text-body"><div class="overflow-hidden"><shreddit-blurred-container mode="revealed" reason="nsfw"><div slot="revealed"><div class="relative">
  <a class="absolute inset-0" href="/r/testsub/comments/${id}/a_title/"><faceplate-screen-reader-content>A title</faceplate-screen-reader-content></a>
  <div class="relative pointer-events-none"><div id="t3_${id}-post-rtjson-content" class="md"><p>Hidden body</p></div></div></div></div></shreddit-blurred-container></div></div></shreddit-post-text-body>`;
export const TEXT = (id, hostile) => `<shreddit-post-text-body slot="text-body" post-id="t3_${id}"><a href="/r/testsub/comments/${id}/a_title/" slot="text-body"><div><div class="md">
  <p>Hello <strong>world</strong> <code>x</code></p>${hostile ? `<p><img src="https://evil.test/pwn.png" onerror="window.__pwned='img'"></p><script>window.__pwned='script'</script>` : ''}</div></div></a></shreddit-post-text-body>`;
export const AD = id => `<shreddit-ad-post class="promotedlink block relative" post-id="t3_${id}" ad-type="video" id="t3_${id}" permalink="/r/ads/comments/${id}/ad/" post-title="Buy this"></shreddit-ad-post>`;
export const partial = (src, slot = 'load-after') => `<faceplate-partial slot="${slot}" id="partial-more-posts-${Math.random().toString(36).slice(2, 7)}" loading="programmatic" src="${esc(src)}" method="GET"></faceplate-partial>`;

export const HOME_NEXT = '/svc/shreddit/feeds/interest-home-feed?after=dDNfMg%3D%3D&distance=8&adDistance=2&navigationSessionId=abcd-1234&ad_posts_served=1&cursor=dDNfMg%3D%3D&feed=for-you';
export const HOME_NEXT2 = '/svc/shreddit/feeds/interest-home-feed?after=dDNfMw%3D%3D&distance=11&adDistance=2&navigationSessionId=abcd-1234&ad_posts_served=1&cursor=dDNfMw%3D%3D&feed=for-you';
export const HOME_RELOAD = '/svc/shreddit/feeds/interest-home-feed?feed=for-you';
export const SUB_RELOAD = '/svc/shreddit/community-more-posts/hot/?name=testsub';
export const SUB_NEXT = '/svc/shreddit/community-more-posts/best/?after=dDNfOQ%3D%3D&t=DAY&name=testsub&ad_posts_served=1&navigationSessionId=s-1&feedLength=3&adDistance=2&distance=3';

export const homeFeed = [
  post('aaa001', 'image', {}, IMG('aaa001')),
  post('aaa002', 'gallery', { nsfw: true, 'subreddit-nsfw': true }, GALLERY('aaa002', true)),
  AD('adv001'),
  post('aaa003', 'video', {}, VIDEO('aaa003')),
  post('aaa004', 'link', { domain: 'youtube.com', 'content-href': 'https://www.youtube.com/watch?v=abc' }, EMBED),
  post('aaa005', 'text', { spoiler: true, 'is-subscribed': true }, TEXT('aaa005')),
  post('aaa006', 'link', { domain: 'evil.test', 'content-href': 'https://evil.test/' }, BADEMBED),
  post('aaa007', 'crosspost', {}, `<div slot="post-media-container">${post('nested1', 'image', {}, IMG('nested1'))}</div>`),
  `<shreddit-post post-title="no id" permalink="/r/x/comments/zz/" post-type="text"></shreddit-post>`,
  post('aaa008', 'multi_media', {}, TEXT('aaa008')),
].join('\n');
export const doc = (title, body) => `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><title>${title}</title>
<script>window.__docScriptRan = (window.__docScriptRan || 0) + 1;</script></head><body><shreddit-app>${body}</shreddit-app>
<script>
  // Reddit's components: count upgrades so the test sees that parsed fragments never upgrade
  window.__upgrades = 0;
  // Reddit's router is a Navigation API listener: count what reaches it
  window.__redditNav = 0;
  if (window.navigation) navigation.addEventListener('navigate', () => { window.__redditNav++; });
  customElements.define('shreddit-post', class extends HTMLElement { connectedCallback() { window.__upgrades++; } });
</script></body></html>`;
// the left nav partial Reddit's page loads lazily (signed URL in the landed page); joined communities are JSON on the controller
export const LEFTNAV = '/svc/shreddit/partial/J7VVLM/common-left-nav?data=%7B%22selectedPageType%22%3A%22home%22%7D&sig=v1.test';
export const LEFTNAV_P = `<reddit-sidebar-nav id="left-sidebar"><div id="RECENT"><a href="/r/testsub/">r/testsub</a></div><div id="communities_section">
  <left-nav-communities-controller class="nd:hidden" initialstatejson="${esc(JSON.stringify([
    { __typename: 'Subreddit', id: 't5_zeta', isFavorite: false, prefixedName: 'r/zeta', styles: { icon64: 'https://styles.redditmedia.com/z.png', legacyIcon: null } },
    { __typename: 'Subreddit', id: 't5_alpha', isFavorite: false, prefixedName: 'r/Alpha', styles: { icon64: null, legacyIcon: null } },
    { __typename: 'Subreddit', id: 't5_fav', isFavorite: true, prefixedName: 'r/testsub', styles: { icon64: null } },
    { __typename: 'Subreddit', id: 'x', isFavorite: false, prefixedName: 'javascript:alert(1)', styles: {} }]))}"></left-nav-communities-controller></div></reddit-sidebar-nav>`;
export const HOME_DOC = doc('Reddit - home', `<reddit-header-large></reddit-header-large>
  ${partial(LEFTNAV, '')}
  <shreddit-feed navigation-session-id="abcd-1234" reload-url="${HOME_RELOAD}" feed-filters-selector="#interest-feed-filters" bg-auto-refresh-time-threshold="1800">
  ${homeFeed}
  ${partial('/svc/shreddit/custom-feed-add-modal', '')}
  ${partial(HOME_NEXT)}
  </shreddit-feed>
  <recent-posts><a href="/r/other/comments/rp1/x/">recent</a></recent-posts>`);
// page 2 repeats aaa003 (dupe) and adds two; page 3 is the end (no posts, no load-after)
export const HOME_P2 = `${post('aaa003', 'video', {}, VIDEO('aaa003'))}${post('bbb001', 'image', {}, IMG('bbb001'))}${AD('adv002')}${post('bbb002', 'text', {}, TEXT('bbb002', true))}${partial(HOME_NEXT2)}`;
export const HOME_P3 = `<div class="end-of-feed"></div>`;
export const RELOAD_P1 = `${post('ccc001', 'image', {}, IMG('ccc001'))}${post('ccc002', 'text', {}, TEXT('ccc002'))}${partial(HOME_NEXT)}`;
export const DRIFT = `<shreddit-post data-post-id="t3_x1" title="renamed attrs"></shreddit-post><shreddit-post data-post-id="t3_x2"></shreddit-post>${partial(HOME_NEXT2)}`;
export const SUB_DOC = doc('r/testsub', `<div class="masthead"><img class="shreddit-subreddit-icon__icon" alt="" src="https://styles.redditmedia.com/t5_test1/head.png"></div><shreddit-subreddit-header name="testsub" subreddit-id="t5_test1" display-name="Test Sub" prefixed-name="r/testsub" description="A test community" weekly-active-users="414429" weekly-contributions="3724" router-name="subreddit"></shreddit-subreddit-header>
  <shreddit-feed navigation-session-id="s-1" reload-url="${SUB_RELOAD}">${post('ddd001', 'image', {}, IMG('ddd001'))}${post('ddd002', 'text', {}, TEXT('ddd002'))}${AD('adv003')}${partial(SUB_NEXT)}</shreddit-feed>`);
export const SUB_RELOAD_P = `${post('eee001', 'text', {}, TEXT('eee001'))}${partial(SUB_NEXT)}`;
export const NOFEED_DOC = doc('Something else', `<main><h1>Not a feed</h1></main>`);
// a streamed document (Home is served like this): chunks in <template for="s_…"> that Reddit's script swaps in, nested
export const STREAM_DOC = doc('r/streamsub', `<div id="s_1"></div><template for="s_1"><div id="s_2"></div>
  <shreddit-subreddit-header name="streamsub" subreddit-id="t5_str1" display-name="Stream Sub" prefixed-name="r/streamsub" weekly-active-users="1200" weekly-contributions="30" is-subscribed=""></shreddit-subreddit-header>
  <template for="s_2"><shreddit-feed navigation-session-id="st-1" reload-url="/svc/shreddit/community-more-posts/hot/?name=streamsub">${post('fff001', 'text', { 'subreddit-name': 'streamsub', 'subreddit-prefixed-name': 'r/streamsub' }, TEXT('fff001'))}${post('fff002', 'image', { 'subreddit-name': 'streamsub', 'subreddit-prefixed-name': 'r/streamsub' }, IMG('fff002'))}</shreddit-feed></template></template>`);

// ---------- M2: profiles and search ----------
// A profile comment as Reddit renders it on /user/<u>/ (overview and comments tab)
export const PCOMMENT = (cid, postId, body, extra = {}) => `<shreddit-profile-comment ${attrs({ 'data-ks-item': true,
  href: `/r/testsub/comments/${postId}/comment/${cid}/?context=3`, 'telemetry-noun': 'comment', 'comment-id': 't1_' + cid, 'data-feed-element-id': 't1_' + cid,
  'reload-url': `/svc/shreddit/comment/t1_${cid}?isProfile=true`, 'user-id': 't2_tester1', ...extra })}>
  <div><a data-ks-id="t1_${cid}" href="/r/testsub/comments/${postId}/comment/${cid}/?context=3" aria-label="Thread for a comment"></a>
  <div><div><div><faceplate-tracker noun="subreddit"><faceplate-hovercard label="r/testsub"><a data-testid="location-anchor" href="/r/testsub/" role="presentation"><span avatar=""><span><img src="https://styles.redditmedia.com/t5_test1/icon.png" alt=""></span></span></a>
    <div slot="content"><faceplate-partial src="/svc/shreddit/community-hover-card/testsub" loading="programmatic"></faceplate-partial></div></faceplate-hovercard></faceplate-tracker>
    <div><faceplate-tracker noun="subreddit"><faceplate-hovercard label="r/testsub"><a data-testid="location-anchor" href="/r/testsub/"><span>r/testsub</span></a></faceplate-hovercard></faceplate-tracker><span> • </span>
    <h2><a href="/r/testsub/comments/${postId}/a_title/" target="_blank">Thread ${postId}</a></h2></div></div>
    <shreddit-stop-propagation><div><span id="poster-info-t1_${cid}"><faceplate-hovercard label="tester details"><a href="/user/tester/"><span dir="auto">tester</span></a></faceplate-hovercard>
      replied to <faceplate-hovercard label="other_user details"><a href="/user/other_user/"><span dir="auto">other_user</span></a></faceplate-hovercard></span>
      <faceplate-timeago ts="2026-12-09T14:53:34.767000+0000" short=""></faceplate-timeago></div></shreddit-stop-propagation></div>
  <div><div><div id="-post-rtjson-content" class="md"><p>${body}</p></div></div></div>
  <div><shreddit-comment-action-row comment-id="t1_${cid}" slot="actionRow" score="7" permalink="/r/testsub/comments/${postId}/comment/${cid}/?context=3" vote-state="NONE"></shreddit-comment-action-row></div></div>
</shreddit-profile-comment>`;
export const USER_NEXT = '/svc/shreddit/profiles/profile_overview-more-posts/new/?after=dDFfYzI%3D&name=tester&navigationSessionId=u-1&feedLength=3&referer=www.reddit.com';
const userHead = `<div data-testid="profile-main"><img data-testid="profile-icon" id="profile-icon" src="https://styles.redditmedia.com/t5_u1/styles/profileIcon_x.png" alt="tester u/tester avatar">
  <div data-testid="profile-details-wrapper"><h1 data-testid="profile-display-name"><span data-testid="nameplate"><span>Test Person</span></span></h1><p data-testid="profile-prefixed-name"><span dir="auto">u/tester</span></p></div>
  <p data-testid="profile-description">I test things</p>
  <faceplate-tooltip><span slot="trigger" data-testid="karma-number"> 12,345 </span></faceplate-tooltip><span data-testid="contribution-count">678</span>
  <time datetime="2015-06-06T00:00:00.000Z" data-testid="cake-day">11 y</time><button data-testid="follow-button">Follow</button></div>`;
const uPost = (id, t) => post(id, t, { author: 'tester', 'author-id': 't2_tester1' }, t === 'text' ? TEXT(id) : IMG(id));
export const USER_DOC = doc('tester (u/tester) - Reddit', `${userHead}
  <shreddit-feed navigation-session-id="u-1" is-feed-translatable>
  <article>${uPost('uuu001', 'image')}</article><hr><article>${PCOMMENT('c1', 'ppp001', 'First <strong>comment</strong><script>window.__pwned="c"</script>')}</article><hr>
  <article>${PCOMMENT('c2', 'ppp002', 'Second comment')}</article><hr>${partial(USER_NEXT)}</shreddit-feed>`);
export const USER_P2 = `<article>${uPost('uuu002', 'text')}</article><hr><article>${PCOMMENT('c3', 'ppp003', 'Third comment')}</article>`;
export const USER_POSTS_DOC = doc('tester (u/tester) - Reddit', `${userHead}
  <shreddit-feed navigation-session-id="u-2" is-feed-translatable><article>${uPost('uuu001', 'image')}</article><hr><article>${uPost('uuu002', 'text')}</article></shreddit-feed>`);

// A search result unit (/search/?q=…&type=posts): no shreddit-feed, no shreddit-post; data in the tracking context
export const SUNIT = (id, title, sub = 'testsub', votes = 16, comments = 47) => `<search-telemetry-tracker ${attrs({
  'data-faceplate-tracking-context': JSON.stringify({ action_info: { position: 0 }, post: { id: 't3_' + id, nsfw: false, spoiler: false, title },
    profile: { id: 't2_a' + id, name: 'poster_' + id }, search: { structure_type: 'search' }, subreddit: { id: 't5_' + sub, name: sub, nsfw: false } }),
  'view-events': 'search/view/post', 'data-testid': 'search-sdui-post', 'data-thingid': 't3_' + id })}>
  <div data-testid="search-post-unit"><search-telemetry-tracker click-events="search/click/post"><h2><a data-testid="post-title" href="/r/${sub}/comments/${id}/a_title/" aria-label="${esc(title)}"><faceplate-screen-reader-content>${esc(title)}</faceplate-screen-reader-content></a></h2></search-telemetry-tracker>
  <div data-testid="sdui-post-unit"><div><div class="post-credit-row"><span><faceplate-hovercard label="r/${sub}"><search-telemetry-tracker><a href="/r/${sub}/"><span><span><span><img src="https://styles.redditmedia.com/t5_${sub}/icon.png" alt=""></span></span></span><span>r/${sub}</span></a></search-telemetry-tracker>
  <div slot="content"><faceplate-partial src="/svc/shreddit/community-hover-card/${sub}" loading="programmatic"></faceplate-partial></div></faceplate-hovercard><span>·</span><faceplate-timeago format="narrow" ts="2026-11-02T16:36:12.050000+0000"></faceplate-timeago></span></div></div>
  <a data-testid="post-title-text" href="/r/${sub}/comments/${id}/a_title/">${esc(title)}</a>
  <div data-testid="search-counter-row"><span><faceplate-number number="${votes}" pretty=""></faceplate-number> votes</span><span>·</span><span><faceplate-number number="${comments}" pretty=""></faceplate-number> comments</span></div></div></div></search-telemetry-tracker>`;
export const SEARCH_NEXT = '/svc/shreddit/search/?q=deck&type=posts&cursor=eyJjIjoiMSJ9';
const sTabs = q => `<search-results-page-tabs><a href="/search/?q=${q}&type=all">All</a><a href="/search/?q=${q}&type=posts">Posts</a></search-results-page-tabs>`;
export const SEARCH_DOC = doc('deck - Reddit Search', `${sTabs('deck')}<main id="main-content"><div>${SUNIT('sss001', 'Stream deck question')}${SUNIT('sss002', 'Deck <b>layout</b>', 'othersub', 3, 1)}
  <div><faceplate-partial loading="lazy" src="${esc(SEARCH_NEXT)}"></faceplate-partial></div></div></main>`);
export const SEARCH_P2 = `${SUNIT('sss003', 'Third deck result')}${SUNIT('sss001', 'Stream deck question')}`;
export const SEARCH_NEW_DOC = doc('deck - Reddit Search', `${sTabs('deck')}<main>${SUNIT('sss009', 'Newest deck post')}</main>`);
export const SEARCH_SUB_DOC = doc('deck - Reddit Search', `${sTabs('deck')}<main>${SUNIT('sss010', 'Deck in testsub')}</main>`);
export const SEARCH_EMPTY_DOC = doc('zzz - Reddit Search', `${sTabs('zzz')}<main><p>No results</p></main>`);

// M4: a comments page loaded directly (Reddit's own title is generic; the post carries the real one) and the thread
// JSON the viewer reads (loadThread)
export const THREAD_PATH = '/r/testsub/comments/ttt001/a_thread/';
export const THREAD_DOC = doc('Reddit - The heart of the internet', `<main>${post('ttt001', 'text', { 'post-title': 'A thread title', permalink: THREAD_PATH }, TEXT('ttt001'))}
<shreddit-comment-tree><shreddit-comment thingid="t1_k1" author="commenter"></shreddit-comment></shreddit-comment-tree></main>`);
export const THREAD_JSON = JSON.stringify([
  { kind: 'Listing', data: { children: [{ kind: 't3', data: { id: 'ttt001', name: 't3_ttt001', title: 'A thread title', author: 'some_author', subreddit: 'testsub',
    subreddit_name_prefixed: 'r/testsub', permalink: THREAD_PATH, url: 'https://www.reddit.com' + THREAD_PATH, is_self: true, selftext: 'Body', selftext_html: '<div class="md"><p>Body</p></div>',
    score: 5, upvote_ratio: 1, num_comments: 1, created_utc: 1765000000, domain: 'self.testsub', post_hint: 'self' } }] } },
  { kind: 'Listing', data: { children: [{ kind: 't1', data: { id: 'k1', name: 't1_k1', author: 'commenter', body: 'First comment', body_html: '<div class="md"><p>First comment</p></div>',
    score: 2, created_utc: 1765000100, replies: '', depth: 0, permalink: THREAD_PATH + 'k1/' } }] } }
]);
// Reddit's hover-card partials (captured 2026-12-11, trimmed): GET /svc/shreddit/community-hover-card/<sub> and
// /svc/shreddit/user-hover-card/<name>[?subredditName=<sub>], accept: text/vnd.reddit.partial+html
// (Reddit leaves the join button out for a community the user is in: seen 2026-12-11 on a joined sub)
export const COMMUNITY_HC = (name, joined) => `<div class="w-[20rem]"><div class="relative"><div class="h-[64px]"><img src="https://styles.redditmedia.com/t5_1/styles/bannerBackgroundImage_x.jpg" alt="A banner for the subreddit" loading="lazy"></div>
<div class="flex"><span><span rpl avatar><span rpl><img src="https://styles.redditmedia.com/t5_1/styles/communityIcon_x.png?width=64" alt="" width="48" loading="lazy"></span></span></span>
<span><faceplate-tracker source="subreddit_hovercard" action="click" noun="title"><a rpl href="/r/${name}/">r/${name}</a></faceplate-tracker></span>
${joined ? '' : `<faceplate-tracker source="subreddit_hovercard" action="click" noun="join_signup_cta"><shreddit-join-button subreddit-id="t5_hc1" name="${name}" buttonsize="x-small" button-type="secondary"></shreddit-join-button></faceplate-tracker>`}</div>
<p class="text-14">About ${name}: a place for <b>tests</b>.</p><hr>
<div><span><span><faceplate-number number="9061" pretty></faceplate-number></span><span>Weekly visitors</span></span>
<span data-testid="community-hover-card:active-count"><span><faceplate-number number="790" pretty></faceplate-number></span><span><span> Weekly contributions </span></span></span></div></div></div>`;
export const USER_HC = name => `<faceplate-loader name="UserHoverCard_x" src="concat:a" loading="eager"><script>window.__hcScriptRan = true;</script></faceplate-loader>
<div class="flex" data-testid="user-hover-card"><div><div><div><faceplate-tracker noun="user_avatar"><a rpl href="/user/${name}/" target="_blank"><span rpl avatar><span rpl><img src="https://styles.redditmedia.com/t5_2/styles/profileIcon_x.png" alt="u/${name} avatar" loading="eager"></span></span></a></faceplate-tracker></div>
<div><div><div><faceplate-tracker noun="user_profile"><a rpl href="/user/${name}/" target="_blank"><span dir="auto" data-testid="nameplate"><span>Display ${name}</span></span></a></faceplate-tracker></div></div>
<div><span dir="auto">u/${name}</span></div><div><time datetime="2005-06-06T00:00:00.000Z" data-testid="cake-day" title="Monday, June 6, 2005"> Jun 6, 2005 </time></div></div></div>
<span class="mt-md whitespace-normal">Bio of ${name}</span>
<div><div><span data-testid="karma-number"> 184,836 </span><div> Post karma </div></div><div><span data-testid="karma-number"> 756,633 </span><div> Comment karma </div></div></div>
<div><follow-button redditor-id="t2_hc" is-desktop is-logged-in><div slot="button-unfollow" hidden><button>Unfollow</button></div><div slot="button-follow"><button>Follow</button></div></follow-button>
<reddit-chat-anchor><a rpl aria-label="Open chat" data-testid="private-chat-button" href="https://chat.reddit.com/user/t2_hc" target="_blank">Start Chat</a></reddit-chat-anchor></div></div></div>`;
