// Reddit Fast UI test fixtures: the structure of www.reddit.com's feed markup as seen on 2026-12-10 (tags, attributes,
// slots, the load-after chain, streamed <template for> chunks), with made-up titles, users and subreddits.
// Shared by test/reddit-fast-api-offline.mjs and test/reddit-fast-offline.mjs.
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export const attrs = o => Object.entries(o).map(([k, v]) => v === true ? k : `${k}="${esc(v)}"`).join(' ');
export const post = (id, type, extra = {}, inner = '') => `<shreddit-post ${attrs({
  'data-ks-item': true, class: 'block relative cursor-pointer', permalink: `/r/testsub/comments/${id}/a_title/`, 'content-href': `https://www.reddit.com/r/testsub/comments/${id}/a_title/`,
  'view-context': 'AggregateFeed', 'comment-count': '12', 'view-type': 'cardView', feedindex: '0', 'created-timestamp': '2026-12-06T16:56:07.391000+0000', domain: 'self.testsub',
  id: 't3_' + id, 'post-title': 'Title of ' + id, 'post-type': type, score: '42', 'upvote-ratio': '0.95', 'subreddit-id': 't5_test1', 'subreddit-prefixed-name': 'r/testsub',
  'author-id': 't2_auth1', author: 'some_author', icon: 'https://styles.redditmedia.com/t5_test1/icon.png', 'recommendation-source': 'user_to_post', 'subreddit-name': 'testsub',
  'item-state': 'UNMODERATED', ...extra })}>
  <a slot="full-post-link" href="/r/testsub/comments/${id}/a_title/"></a>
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
  customElements.define('shreddit-post', class extends HTMLElement { connectedCallback() { window.__upgrades++; } });
</script></body></html>`;
export const HOME_DOC = doc('Reddit - home', `<reddit-header-large></reddit-header-large>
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
export const SUB_DOC = doc('r/testsub', `<shreddit-subreddit-header name="testsub" subreddit-id="t5_test1" display-name="Test Sub" prefixed-name="r/testsub" description="A test community" weekly-active-users="414429" weekly-contributions="3724" router-name="subreddit"></shreddit-subreddit-header>
  <shreddit-feed navigation-session-id="s-1" reload-url="${SUB_RELOAD}">${post('ddd001', 'image', {}, IMG('ddd001'))}${post('ddd002', 'text', {}, TEXT('ddd002'))}${AD('adv003')}${partial(SUB_NEXT)}</shreddit-feed>`);
export const SUB_RELOAD_P = `${post('eee001', 'text', {}, TEXT('eee001'))}${partial(SUB_NEXT)}`;
export const NOFEED_DOC = doc('Something else', `<main><h1>Not a feed</h1></main>`);
// a streamed document (Home is served like this): chunks in <template for="s_…"> that Reddit's script swaps in, nested
export const STREAM_DOC = doc('r/streamsub', `<div id="s_1"></div><template for="s_1"><div id="s_2"></div>
  <shreddit-subreddit-header name="streamsub" subreddit-id="t5_str1" display-name="Stream Sub" prefixed-name="r/streamsub" weekly-active-users="1200" weekly-contributions="30" is-subscribed=""></shreddit-subreddit-header>
  <template for="s_2"><shreddit-feed navigation-session-id="st-1" reload-url="/svc/shreddit/community-more-posts/hot/?name=streamsub">${post('fff001', 'text', { 'subreddit-name': 'streamsub', 'subreddit-prefixed-name': 'r/streamsub' }, TEXT('fff001'))}${post('fff002', 'image', { 'subreddit-name': 'streamsub', 'subreddit-prefixed-name': 'r/streamsub' }, IMG('fff002'))}</shreddit-feed></template></template>`);
