# Reddit Fast UI: plan

An opt-in mode of **Better Browsing for Reddit** that replaces Reddit's feed pages (Home "For you", subreddits,
Popular/All, user profiles, search) with a light UI of our own, and leaves everything else to Reddit. Plain
JavaScript, no framework, no runtime dependency, same shape as X Fast UI (`x/FAST-UI-PLAN.md`) and Pinterest Fast UI
(`pinterest/FAST-UI-PLAN.md`). Global `RBE`, code in `src/content/fast/`.

Status (2026-12-10): **M4 built** (Reddit 1.7.0, ext 0.8.1): M1's shell, Home (For you), subreddit and Popular feeds with sorts,
cards, the image viewer and post viewer through `RBE.feedSource`, escape hatches, breaker and writes (vote, save, hide
with Undo, join) with rollback; M2 adds user profiles (Overview / Posts / Comments, comment cards) and post search
(top bar, sorts, time, in a sub), and keeps Reddit's router from loading every in-app route again in the hidden page
(§11b). M3 adds Zero-JS in the extension (§2.3): Reddit's app is blocked while Fast UI owns the page. M4 owns a comments page loaded directly (route `post`, §2.1). `npm run test:reddit:api` + `npm run test:reddit:fast`. Tested live on r/elgato. Off by default (`fastUi: false`); every milestone ships behind it. With Fast UI
off, today's tweak-in-place features (viewer, lightbox, video, theme, quick bar) keep working unchanged.

Reddit is the cheapest of the three: the post viewer (`viewer.js`), the image viewer (`lightbox.js`), the thread
cache and prefetch, the HLS player (`video.js`), the sanitizer and the batched post fetch (`media.js`) already exist.
Fast UI adds the shell, the windowed list, the router, the data layer for feeds, and page ownership.

## 0. What the live page costs (recon 2026-12-10, logged-in `www.reddit.com/`, read-only)

| | |
|---|---|
| Document | 607 KB decoded (62 KB transferred) for 28 posts; TTFB 413 ms, DCL 930 ms, `load` 3.4 s |
| DOM | 4,962 elements (~104 per post) + 727 shadow roots |
| JS | ~1.1 MB `www.redditstatic.com` bundles + 358 KB reCAPTCHA + Google sign-in + Sentry; 123 `<script>`s |
| Background | 18× `/svc/shreddit/events` (**not** caught by rule 3004, which matches `/svc/events` only), 12× `matrix.redditspace.com/_matrix/client/v3/sync` (chat long-poll), 4× `update-recaptcha`, `/svc/shreddit/graphql` ×4 |
| Pre-built lazy UI | 175 `faceplate-loader`, 133 `faceplate-partial` (28 per-post menus, 28 "related communities", 42 hover cards, …) |

What the markup gives us (no embedded JSON state on the page):

- `<shreddit-post>` attributes: `id` (`t3_…`), `post-title`, `permalink`, `content-href`, `domain`, `post-type`
  (`link`, `image`, `gallery`, `video`, `text`, …), `score`, `comment-count`, `upvote-ratio`, `created-timestamp`,
  `author`, `author-id`, `subreddit-prefixed-name`, `subreddit-id`, `subreddit-name`, `icon`,
  `recommendation-source`, `item-state`, `feedindex`.
- Media in light DOM: `shreddit-player` (`src` = HLS m3u8, `poster`, `preview` = CMAF mp4, `caption-url`),
  `gallery-carousel` (its `<img>`s, `--gallery-initial-height`), `shreddit-embed` (`html` = the provider iframe),
  `shreddit-post-text-body` (the text body). No intrinsic image sizes on every type.
- Ads are their own tag: `<shreddit-ad-post class="promotedlink …">`.
- Paging: `<shreddit-feed reload-url="/svc/shreddit/feeds/interest-home-feed?feed=for-you">` holds a
  `<faceplate-partial slot="load-after" loading="programmatic" src="/svc/shreddit/feeds/interest-home-feed?after=…&distance=…&adDistance=…&navigationSessionId=…&ad_posts_served=…&cursor=…&feed=for-you">`.
  The response is an HTML fragment (~74 KB, ~25 posts) of the same `<shreddit-post>` markup plus the next
  `faceplate-partial`. Unsigned (some menu partials carry `sig=`; the feed one does not).
- "For you" exists only as this HTML. `/.json` is "Best" (subscriptions), a different feed.
- The `csrf_token` cookie is readable by page scripts (not HttpOnly).
- **Sizes are in the markup** (M0 recon): image posts carry `<img width height srcset>` (e.g. 640×1209), every
  gallery item its own `width`/`height` (`li[slot="page-N"] img`), video and link/embed posts a box with
  `style="aspect-ratio: 1.78; min-height: 220px; max-height: 540px"`. NSFW media sits in
  `shreddit-blurred-container` (`slot="blurred"` / `slot="revealed"`). `post-type` values seen: `text`, `link`,
  `image`, `gallery`, `video`, `multi_media` (a text post with inline media).
- **Subreddits have the same shape** (`/r/<sub>/`): `<shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=<sub>">`,
  a `load-after` partial `/svc/shreddit/community-more-posts/<sort>/?after=…&t=…&name=<sub>&…`, 5 ad posts per 27, and
  `<shreddit-subreddit-header name display-name prefixed-name description weekly-active-users weekly-contributions is-subscribed …>`.
- The user's vote is not a host attribute when unvoted: the arrows are `button[upvote]`/`button[downvote]` with
  `aria-pressed` in the post's shadow root. The attribute set when voted is still open (§11).

### The rule: same requests as Reddit

Fast UI sends **only requests Reddit's own page would send** for the same browsing: the route's HTML document and the
`load-after` / `reload-url` fragments Reddit itself put in it. No JSON listings and no `info.json` for feeds; sizes,
media and text come from the markup. To Reddit's servers, Fast UI scrolling looks like Reddit scrolling, so it is
under exactly the limits Reddit's own page is. (The existing post viewer, hover prefetch and image viewer keep their
JSON calls, unchanged from today.)

## 1. Goals and non-goals

Goals:

- **App-like, no page loads**: Home, subreddits, profiles and search switch by `pushState`; Home stays alive with
  its exact `scrollY`; a post opens as an overlay in the history; Back/Esc return to the exact pixel.
- **Home = "For you"**, Reddit's own ranking, first page at **0 requests** (read from the landed HTML).
- **No layout shift**: every media box has its size before paint (§4.3).
- **Constant DOM**: ≤ 60 mounted rows with thousands of posts loaded; ~15 elements per card instead of ~104 + shadow
  roots; 60 fps scroll in Chrome and Firefox (Violentmonkey Xray included).
- **No ads, no nags**: promoted posts dropped by data; no "related communities", app banners, premium/awards upsell.
- **Never traps the user**: Native button, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd>, `?rbe=native`, and a
  breaker that hands a route back by itself.
- **Fewer requests than Reddit's own page**, not more (§3.5).

Non-goals (always Reddit's): chat, inbox/notifications, mod tools, create/edit post, settings, sign-in/up, awards,
premium, wiki, community "about"/rules editing, devvit apps/games, `old.reddit.com` (never matched).

## 2. Execution model

### 2.1 Page ownership (`fast/flag.js`)

```
<html data-rbe-fast="home">       set at document_start from the settings snapshot, before first paint
  <body>
    …shreddit-app (Reddit's SSR markup)…      hidden: html[data-rbe-fast]:not([data-rbe-fast="native"])
                                                       body > :not(rbe-fast):not([data-rbe-ui])
    <rbe-fast>  #shadow-root (open)           our shell, list and views
    <div data-rbe-ui class="rbe-viewer…">     today's viewer / lightbox (document CSS), marked so they stay visible
```

- `data-rbe-fast` = route key while owned, `"native"` after an escape, absent when not ours. The existing viewer and
  lightbox live in the document with `content.css`; their roots get `data-rbe-ui` so the hide rule spares them.
- **Route table** (Reddit's paths are unambiguous: users live under `/user/` or `/u/`, so no `RESERVED` list of
  first segments is needed, only of subreddit sub-pages):

  Every route has the same data path: first page = the landed document's markup (0 requests), or after an in-app
  navigation the route's own HTML document fetched and parsed (one request, what a page load costs); paging = the
  `load-after` URL found in the previous page.

  | Route | Pattern |
  |---|---|
  | `home` | `/`, `/?feed=for-you` |
  | `sub` | `/r/<sub>/`, `/r/<sub>/<hot\|new\|top\|rising\|controversial\|best>/`, `/r/popular/`, `/r/all/`, multis `/r/a+b/` |
  | `user` | `/user/<u>/`, `/u/<u>/`, `…/submitted/`, `…/comments/` (other profile pages, e.g. `saved/`, stay Reddit's) |
  | `search` | `/search/?q=…&type=posts`, `/r/<sub>/search/?q=…&restrict_sr=1&type=posts` (other `type`s stay Reddit's) |
  | `post` (M4) | `/r/<sub>/comments/<id>/[slug/[comment-id/]]`, `/comment/<cid>/`, `/user/<u>/comments/<id>/…`, `/comments/<id>/` (`?context=N` kept): the thread drawer (`loadThread()`, the viewer's JSON as before) over its base view (the sub, the profile, or Home). Landed: the entry is replaced by the base URL, the viewer's own entry carries the thread URL (Back/Esc close onto the feed, Forward reopens it with `openViewer(…, {adopt})`), the base view loads like an in-app navigation (one request), the title is the post's. In-app: `fast.go(<thread url>)` opens the drawer the same way. Owned only while the base route is and `viewerMode` is not `off`. The drawer's "Open on Reddit" links carry `?rbe=native` (`fast.nativeHref`). |
  | everything else | `/r/<sub>/{wiki,about,submit,s}/…`, `/settings`, `/chat`, `/message`, `/notifications`, `/submit`, `/mod`, `/premium`, `/media`, `/login`, `/t/`, `/answers`, … | **Reddit** |

  `SUB_RESERVED` (second segments under `/r/<sub>/` that are never a sort): `comments`, `wiki`, `about`, `submit`,
  `s`, `duplicates`, `search`, `collection`, `w`. Add to it before Reddit ships a new sub-page.
- **Navigation**: one capture `click` on our shadow root; links in our markup are `[data-go]`. Owned routes:
  `history.pushState({rbe:1, nav:1})` + render (`RBE.fast.go(url)`). Anything else: `RBE.fast.toNative(url)` = a
  normal page load (Reddit's soft navigation cannot be driven reliably from outside, and its hidden app would
  render a page nobody sees). The viewer and lightbox close first.
- **Overlay history** (`RBE.fast.ov`, X's design): each open level (post drawer, image viewer) is one entry
  `{rbe:1, overlay, base:'<route>', ov:'<JSON string>'}` (a string, for Firefox Xray). A window capture `popstate`
  listener `stopImmediatePropagation`s every popstate into or out of an entry of ours while we own the page, so
  `app-plugin-navigation-controller` never soft-navigates underneath. `ov.back` is one `history.go(-1)` at a time.
  `viewer.js` already pushes one entry per open (`historyBack`); in Fast UI it goes through `ov` instead of its own
  `pushState`, so there is one history model, not two.

### 2.2 Userscript mode (and extension with Zero-JS off)

Reddit's app boots hidden (`display:none`: no layout, no paint). Its feed stops paging by itself: the `load-after`
partial is `loading="programmatic"`, triggered by an intersection that never happens in a hidden tree. It still runs
its background work (chat sync, events) — Zero-JS removes that.

`src/main-world-api.js` (page world, after `main-world.js`) is always on, even with Fast UI off (it only stores request shapes locally, so a first vote by hand already teaches it). It wraps `fetch` and `XMLHttpRequest` once
(`indexOf('/svc/shreddit/')` when idle, everything in try/catch, Reddit's own promise returned unchanged):

- learns the write requests Reddit sends (§3.4) into `localStorage['rbe-ops-v1']` (URL, method, body shape with
  ids blanked, the non-cookie headers);
- announces each learned template as `CustomEvent('rbe-api-learn', {detail: JSON string})` (dev log only).
  Our own calls use the original `fetch`, never seen by it.

Feed URLs need no tap: the content script reads `reload-url` and `load-after` straight from the DOM and keeps the
route's `reload-url` in `rbe-ops-v1.reload[<route path>]`.

`main-world.js` holds every page-video `play()` while Fast UI owns the page (Pinterest's `lbOpen` rule): Reddit's
hidden players must never start. A `display:none` video has a 0×0 rect at 0,0, which the current off-viewport rect
test could take as "in view".

### 2.3 Zero-JS mode (extension only, M3)

DNR session rules scoped like X's and Pinterest's (`excludedTabIds` for a tab that escaped), Reddit range
**3010–3029** (3001–3005 are the always-on noise rules):

Built (M3), captured on a logged-in r/elgato load (2026-12-10), all with initiator `reddit.com`:

| id | condition | why |
|---|---|---|
| 3010 | `||www.redditstatic.com/js/concat` (`script`): the app, ~10 `concat?prefix=en-US/&chunks=…` module bundles | the app |
| 3011 | `||accounts.google.com/gsi/` (`script`, `stylesheet`, `sub_frame`) | Google sign-in |
| 3012 | `||www.google.com/recaptcha/` (`script`, `sub_frame`, `xmlhttprequest`) | reCAPTCHA enterprise.js, anchor, clr |
| 3013 | `||www.gstatic.com/recaptcha/` (`script`) | reCAPTCHA release bundle (358 KB) |

reCAPTCHA is blocked after all: its token is only consumed by the app (`CreateCaptchaToken`), and a vote sent with
rules 3010..3013 on was stored (checked live: the post came back `vote-type="upvote"` after a reload, then undone).
`matrix.redditspace.com` was never requested on a captured load: no rule. The always-on 3004 already catches
`/svc/events/preload-head`. A blocked load: www.reddit.com fetches 19 → 1, no custom element upgrades, no Google.

How it runs (`ext/bridge-reddit.js`, `RBE.ext.blocking/setBlock/nativeLoad`; worker state `bb:block:reddit`):
- **Auto-enable**: a load Fast UI owned with posts shown, rules off → on from the next load (global; it also drops
  this tab's exclusion). No learn step is needed for reads (the landed document is parsed); writes still need a shape
  learned on Reddit's own page, and the "Vote once on Reddit's own page (Alt+Shift+R)" toast says so.
- **Leaving Fast UI** (`nativeLoad`): Native / Alt+Shift+R, a route handed back, `go()` to a page we do not own, a
  popstate to one, viewer mode off, and any plain same-origin link click to a page we do not own unblock **this tab**
  (`excludedTabIds`), wait for the worker's ack, and the worker loads the page. With rules on, toNative never just
  flips the attribute (there is no app underneath).
- **Safety net**: a load with rules on that Fast UI does not own (a comments page opened in a new tab, `/about/`,
  `?rbe=native`) is caught at document_start (route check after the worker confirms) or DOMContentLoaded: `window.stop()`,
  unblock this tab, one reload (`sessionStorage['rbe-fast-reloaded']`). That second document request is the price of
  DNR having no document-URL condition (`webNavigation` would add a permission warning).
- Fast UI turned off: the rules are dropped globally (and the page reloads if it was blocked).
- Per-tab state: localStorage `rbe-ext-blocking` mirrors the global flag, sessionStorage `rbe-ext-tab-off` this
  tab's exclusion, `<html data-rbe-ext-block>` this load.

**Captured, not guessed**: M3 recorded a real logged-in page; no rule is committed for a URL nobody saw. Never
blocked: the document, `i.redd.it`, `preview.redd.it`, `external-preview.redd.it`, `v.redd.it`, `styles.redditmedia.com`,
`/svc/shreddit/feeds/*`, the JSON API, `/svc/shreddit/graphql` (writes).

Separately, and now (not Fast UI): add `||www.reddit.com/svc/shreddit/events` next to rule 3004, which misses it.

Without the app the custom elements never upgrade, so the SSR markup is inert data: the content script reads
`<shreddit-post>` attributes and the `load-after` URL at `DOMContentLoaded`. Rules turn on per navigation like
Pinterest's (`webNavigation.onBeforeNavigate` → owned route, `rbe-ops-v1.ready`, no `rbe-fast-broken`), with the
same safety net (not owned at `DOMContentLoaded` → unblock + reload once, `sessionStorage['rbe-fast-reloaded']`).
**Learn before blocking**: only after one normal load of the route has recorded its `reload-url`.

### 2.4 Escape hatches and circuit breaker

- **Native Reddit**: top-bar button, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> (free: `main.js` uses Alt+N/V/S),
  `?rbe=native`. Userscript: flip `data-rbe-fast="native"` (one frame; Reddit is on the same URL — except after an
  in-app navigation, where escaping reloads the current URL with `?rbe=native`). Zero-JS: unblock the tab, wait for
  the worker's ack, reload. A "Fast UI" entry cloned next to today's nav gear (`navgear.js`) switches back.
- **Breaker** (`RBE.fast.breaker`, per source): HTTP 400/403/404, a fragment with **0 posts or posts missing `id`
  or `permalink`** (schema guard), or no `load-after` URL on a page that
  had one before; five transient failures in a row. 401 = signed out → "Sign in on Reddit" banner. 429 pauses and
  never opens it (§3.5). `RBE.fast.getDrift()` keeps what failed; dev builds log it to `bb-ext-dev.log`.
- **Only the route's primary source fails a route** (`ROUTE_SOURCES`): the route's document and its fragments. `RBE.fast.fail(route)` → sessionStorage `rbe-fast-broken`, toast "Reddit changed
  something; showing its own page", route handed back (Zero-JS: unblock + reload). Three soft failures in 5 min do
  the same. There is no JSON fallback (it would break the rule above): Reddit's own page is the fallback.
- Never fail a route: threads (the viewer's own error + "Open on Reddit"), writes (toast + rollback), avatars, a
  post whose media cannot be read (rendered as a link card).

## 3. Data layer (`fast/api.js`, `fast/parse.js`, `fast/model.js`)

### 3.1 Sources

| Source | Used for | Cost |
|---|---|---|
| Markup of the landed document | first page of the landed route | 0 requests |
| The route's HTML document (`fetch(url)`, parsed) | first page after an in-app navigation | 1 request (~62 KB compressed), what a page load costs |
| `reload-url` fragment learned from an earlier visit of the same route | first page after an in-app navigation, when known (smaller than the document) | 1 request |
| `load-after` fragment (`/svc/shreddit/feeds/…`, `/svc/shreddit/community-more-posts/…`) | paging | ~74 KB HTML / ~25 posts |
| `loadThread()` (existing, 90 s cache, hover prefetch) | the post drawer | unchanged |

**Never build a `/svc/shreddit/*` URL.** The paging URL is always the one in the previous page; a `reload-url` is
only used as Reddit wrote it. `RBE.fast.api` refuses any URL that is not same-origin and either a route document or
under `/svc/shreddit/`.

### 3.2 Parsing fragments (`fast/parse.js`)

- `const t = document.createElement('template'); t.innerHTML = html;` — template content is inert: no script runs,
  no custom element upgrades, no image loads. It is never inserted into the live document.
- Posts = `t.content.querySelectorAll('shreddit-post')` in document order; `shreddit-ad-post`, `[promoted]`,
  `.promotedlink` dropped; duplicates (already in the list by `id`) dropped.
- Next page = `faceplate-partial[slot="load-after"][src]` (fallback `faceplate-partial[src*="/feeds/"]`).
- Reads attributes and the media markup only. Text bodies (`shreddit-post-text-body`) go through `RBE.sanitize`
  before they are shown; embed HTML (`shreddit-embed[html]`) only yields an iframe `src` that passes
  `RBE.safeFrameSrc`; image and video URLs pass `RBE.safeUrl`. Nothing from a fragment is assigned to `innerHTML` of
  ours unsanitized.
- Same parser on the live document for the SSR first page (`document.querySelectorAll` under `shreddit-feed`).

### 3.3 Model (`fast/model.js`): pure, defensive, never throws

```js
Post = { id,                    // t3_…
         sub, subId, author, authorId, title, permalink, url /* content-href */, domain,
         kind,                  // text | image | gallery | video | embed | link | crosspost | poll
         created, score, comments, ratio, nsfw, spoiler, flair, rec /* recommendation-source */,
         vote,                  // 1 | 0 | -1   (attribute name to confirm; see §11)
         joined, media: null | { w, h, items, video, embed }, text /* raw HTML, sanitized on render */ }
```

- Sizes from the markup: image `img[width][height]` (the `srcset` image, not the full-size `zoomable-img` one),
  gallery items `li[slot^="page-"] img[width][height]`, video/link/embed the `aspect-ratio` of the media box.
- NSFW and spoilers follow the existing `nsfwMode` / `revealSpoilers` settings.
- Every new field read goes through safe getters; every source gets a malformed-payload case in the test.

### 3.4 Writes: vote, save, hide, join (M2)

Learned, not guessed:

1. **Learned template** (main-world tap, §2.2): the request Reddit itself sent the last time the user voted, saved,
   hid or joined by hand on a native page. Expected: `POST /svc/shreddit/graphql` with a JSON body naming the
   operation and the target id, plus `csrf_token` (double-submit from the readable cookie). Replayed with the new
   id and state. Zero-JS uses the template stored by an earlier normal load.
2. **Fallback**: the classic API (`POST /api/vote` `id`+`dir`, `/api/save`, `/api/hide`, `/api/subscribe`) with
   `X-Modhash` from one cached `/api/me.json` per session.
3. Neither works (no template yet, both refused): the button becomes "Vote on Reddit" and the post opens natively.

UI: optimistic (the arrow and score change at once), rolled back with a toast on failure; a per-action breaker;
a refused write never fails a route (Pinterest's Save rule). Answered in M0 (§11.1): the learned bodies carry
no reCAPTCHA token, so template replay is the primary path; reCAPTCHA is still never blocked on pages that write.

### 3.5 Rate limits and request budget

- Feeds use only Reddit's own requests (the rule above), so Fast UI adds no request type Reddit's page does not send.
- A 429 pauses all our calls until `retry-after` (else 30 s) and shows "Reddit is rate-limiting; waiting…". Never a
  breaker trip.
- Paging is one page ahead, from the list's "near the end" signal, one request in flight; never a timer.
- Hover prefetch stays as today (one in flight, 300 ms dwell).
- Net effect on an owned page: Reddit's events, chat sync, reCAPTCHA refreshes, hover cards and per-post menus are
  gone (Zero-JS) or never triggered (hidden).

## 4. Rendering

### 4.1 Windowed list

Port X's `vlist.js` (document scroll, Fenwick tree of row heights, one shared `ResizeObserver`, scroll-anchor lock,
pooled row wrappers, `overflow-anchor: none`). Preferred: move it to `userscript/vlist.js` as a shared factory used
by both X and Reddit rather than a copy (decide in M1; X's tests must stay green). ≤ 60 rows mounted; a frame with
the same visible range returns early; no layout read in the scroll rAF.

### 4.2 Cards (`fast/render.js`)

- One template per kind, built once with `RBE.h` and cloned; refilled by `update(node, post)` (text nodes and
  attributes only, no `innerHTML`, no new nodes while scrolling).
- Header (sub icon, `r/sub`, author, age, flair, `rec` label), title, media box or clamped text preview
  (fixed line count and line height), action row (votes, comments, share/🔗 embed link, save, ⋯ → "Open on Reddit").
- Images: `preview.images[].resolutions` as `srcset` with `sizes` = the column width, `decoding="async"`; `src`
  cleared before a node is pooled.
- Video: poster + play badge; inline playback through `RBE.attachRedditVideo` (hls.js loaded lazily as today) and
  the video policy; `RBE.destroyVideos(node)` before pooling. Embeds (YouTube, redgifs): a click-to-load frame with
  the provider's player via `RBE.lazyFrame` (redgifs never played directly: §Video in docs/agents/reddit.md).
- Our videos live in a shadow root: register them with the video policy after they are connected (X's lesson:
  media events never leave a shadow root).

### 4.3 No layout shift

- The list column has a fixed width per breakpoint, so a media box is `min(colW * h / w, cap)` px tall, known
  before paint. `cap` = `presets.maxMediaHeight` or 70% of the viewport, fixed per resize.
- Sizes come with the post (§3.3), so the box is exact at first paint with no extra request. A post whose markup
  gives no size gets a **fixed-height box** (`cap`) with the media `object-fit: contain` on a blurred poster
  backdrop; it never resizes. The anchor lock covers text rows whose wrapped height is measured on mount.

## 5. Overlays (reuse, not rewrite)

- **Post drawer** = today's `viewer.js` (side/modal per `viewerMode`, comments, sort, load more, collapse, `J`),
  opened with `RBE.openViewer(permalink, null, mode)` and routed through `RBE.fast.ov`. Inline mode becomes side in
  Fast UI (there is no Reddit post element to expand under).
- **Image viewer** = today's `lightbox.js`. Its `feed` scope reads `shreddit-post` from the DOM and `moreFeed()`
  scrolls the page to make Reddit load more; in Fast UI it asks a provider instead:
  `RBE.feedSource = { entries(): [{id, data}], more(): Promise<boolean> }`, set by the active view (the list's
  model and its pager). Without a provider (Fast UI off) it behaves as today.
- Both close on Back/Esc and restore the list's exact `scrollY` (the list was never unmounted).
- `RBE.videoPolicy.scope(el)` equivalent: while an overlay is open only its videos may play.

## 6. Shell (`fast/shell.js`, `fast/fast.css`)

- `<rbe-fast>` with an open shadow root; CSS from the manifest's `shadow_css` (`RBE.FAST_CSS`, as X/Pinterest),
  adopted stylesheet with the `<style>` fallback.
- Colours from the existing `RBE.THEMES` (the user's chosen theme and accent become shadow CSS variables), so Fast UI
  matches the rest of the extension.
- Top bar: logo → Home, search, Home tabs (For you · Popular · All), **Native Reddit** button, settings gear.
  Left rail (collapsible, hidden under 1000 px): Home, Popular, All, recent and joined subreddits (from Reddit's left
  nav in the SSR markup, cached in `rbe-fast-subs`; no request). Sub header on `/r/<sub>/` (icon, name, members from
  `about.json`, cached), sort chips (Hot · New · Top ▾ · Rising).
- Text from Reddit goes in as text nodes only; icons are our own constant SVG markup.
- Keys (`fastUiKeys`, one window capture listener while owned, never while typing or with settings open): `j`/`k`
  next/prev post, `Enter`/`o` open drawer, `l` image viewer, `a`/`z` vote, `s` save, `/` search, `g h` Home, Esc.
  It stops other plain keys so Reddit's hidden `shreddit-hotkeys-controller` never acts.

## 7. Settings (`src/content/defaults.js`)

```js
fastUi: false,                // the whole mode (opt-in)
fastUiRoutes: { home: true, sub: true, user: true, search: true },
fastUiNativeButton: true,
fastUiKeys: true,
fastUiInlineVideo: true,      // play videos in the list; off: poster opens the viewer
```

Popup and settings panel get a "Fast UI (beta)" section. Theme/accent reuse the existing settings.

## 8. Files, build, versions

- `src/main-world-api.js` (page world, after `main-world.js`), `src/content/fast/`: `flag.js` (document start),
  `api.js`, `parse.js`, `model.js`, `vlist.js` (or the shared one), `render.js`, `shell.js`, `fast.css`,
  `views/feed.js` (home/best/sub/user/search share it), `router.js`, `keys.js`, later `writes.js`.
  All listed in `manifest.base.json` after `viewer.js`; `flag.js` must run at `document_start`.
- `build.js` inlines `shadow_css` as `RBE.FAST_CSS` (same mechanism as X/Pinterest).
- Each milestone bumps the Reddit part (`manifest.base.json` + `package.json`) and the extension version.

## 9. Tests (offline only; never automated traffic to live Reddit)

`test/reddit-fast-offline.mjs` (`npm run test:reddit:fast`, part of `test:all`, Chromium + Firefox):

- Fixtures: a home document and two For you fragments **copied from the live markup's structure** (tags,
  attributes, `load-after` chain), with titles, users and subs replaced by neutral values; an ad post; a fragment
  with renamed attributes (drift); a subreddit document and fragment; a thread; a fake write backend (graphql + classic).
- Checks: off never mounts; on hides Reddit and mounts with **0 requests** for the first page; ads dropped; paging
  follows the fragment's own URL and stops at the end; drift hands the route back; an in-app navigation fetches the
  route document (or its learned `reload-url`) and nothing else; no request to `/api/` or `*.json` for feeds; ≤ 60 rows with 1,000 posts; no shift when sizes arrive late; drawer and image viewer as
  history overlays, Back/Esc to the exact pixel, Reddit's router never sees our popstates; `RBE.feedSource` steps
  past the loaded set; every escape hatch; breaker + `rbe-fast-broken`; 429 pauses without a trip; optimistic vote
  with rollback; Reddit's hidden videos never start; CPU guards (`test/lib/perf.mjs`).
- Zero-JS (M3) in `test/ext-smoke.mjs`: rules toggle per tab, the safety-net reload, the document still parses.

## 10. Milestones

| | Scope | Ships |
|---|---|---|
| **M0** | Recon + engine, no UI: `parse.js`, `model.js`, `api.js` (sources, breaker, rate limit), `main-world-api.js` tap. Answer the open questions below by reading a logged-in page and **one manual vote/save/join by the user** with the tap logging. Fixtures. Add the missing `/svc/shreddit/events` noise rule. | tests only |
| **M1** | Ownership, shell, Home (For you), subreddit/Popular/All feeds with sorts, vlist, cards, drawer + image viewer as overlays, `RBE.feedSource`, escape hatches, breaker. | Reddit 1.4.0 |
| **M2** | Writes (vote, save, hide, join) with rollback, user profiles, search (posts), keys, left rail. | 1.5.0 |
| **M3** | Zero-JS in the extension (captured DNR rules, learn-before-block, safety net). | ext bump |
| **M4** | A comments page loaded directly is owned too (drawer over its sub, profile or Home). | 1.7.0 (built) |

## 11. Open questions (answer in M0, read-only or by the user's own hand)

1. ~~Write requests~~: answered 2026-12-10 by the learner on the user's own clicks. All are `POST /svc/shreddit/graphql`,
   headers `accept` + `content-type` only, JSON `{operation, variables, csrf_token}`, 200:
   `UpdatePostVoteState {input:{postId, voteState: UP|DOWN|NONE}}`,
   `UpdatePostSaveState {input:{postId, saveState: SAVED|NONE}}`,
   `UpdatePostHideState {input:{postId, hideState: HIDDEN|NONE}}` (Reddit's page sends it after its undo window),
   `UpdateSubredditSubscriptions {input:{inputs:[{subredditId, subscribeState: SUBSCRIBED|NONE}]}}` (leave = NONE).
   No reCAPTCHA field in these bodies; Reddit sends `CreateCaptchaToken` separately at page load, so votes don't
   depend on it. Programmatic `.click()` on Reddit's own Join/Hide controls sends nothing; only trusted clicks do.
2. ~~Vote/saved state~~: `<shreddit-post vote-type="upvote|downvote">` (absent = none; `score` already includes the
   vote); saved is `is-post-saved` on the post's `shreddit-post-overflow-menu` (on the comments page; in feeds the
   menu is lazy, so saved state may be unknown there).
3. ~~Home `load-after` in the SSR HTML~~: yes; paging works live with the app blocked.
4. Whether `reload-url` is stable across sessions (it carries no session id today) and how long a learned one works.
5. ~~App bundle paths~~: `www.redditstatic.com/js/concat?…` (§2.3). CSS is not blocked (small; Reddit's page is hidden anyway).
6. ~~Subreddit markup~~: confirmed the same shape (§0). ~~Joined subs~~ (2026-12-10): the lazy `common-left-nav` partial (signed URL in the landed page), JSON on `left-nav-communities-controller[initialstatejson]`; the rail shows them (cached 15 min).
7. ~~Profiles and search~~ (2026-12-10): a profile is a `shreddit-feed` (no `reload-url`) of `shreddit-post` and
   `shreddit-profile-comment` (`comment-id`, `href` = the comment with `?context=3`, the thread in `h2 a`, body in
   `[id$="-post-rtjson-content"]`, `shreddit-comment-action-row score vote-state`), header by `data-testid`
   (`profile-display-name`, `profile-prefixed-name`, `profile-icon`, `profile-description`, `karma-number`,
   `contribution-count`, `cake-day`), load-after `/svc/shreddit/profiles/profile_<overview|posts|comments>-more-posts/new/?after=…&name=<u>`.
   Search has no `shreddit-feed` and no `shreddit-post`: each result is `[data-testid="search-sdui-post"]`
   (`data-faceplate-tracking-context` JSON with post id/title/nsfw/spoiler, author, sub; `a[data-testid="post-title"]`;
   `faceplate-timeago[ts]`; two `faceplate-number` in `search-counter-row` = votes, comments), 7 per page, no media and
   no vote state; the next page is `faceplate-partial[src^="/svc/shreddit/search/"]…&cursor=` (not slotted).

## 11b. Found while building M1 (live, 2026-12-10)

- **Home is streamed**: the document's feed and header sit in `<template for="s_…">` chunks (nested) that Reddit's
  script swaps in. `parse.html` unwraps `template[for]` before reading; a fetched Home without that has "no
  shreddit-feed".
- **`/r/all/` redirects to `/`** (r/All is gone): no All tab; a redirected document reports `moved` and the view takes
  the route it landed on (`retarget`), learning the reload-url under the final route.
- **A sub's learned reload-url is `community-more-posts/hot/?name=<sub>`** (24 posts, ~1 MB, no header), so the sub
  header (id, counts, joined) is cached per sub (`localStorage['rbe-fast-subinfo']`, one shared object per sub).
- **Reddit's CSS hides undefined custom elements** (`visibility: hidden` on `:not(:defined)` from a cross-origin
  sheet), and `<rbe-fast>` is never defined: the host forces `visibility: visible`.
- **`/svc/shreddit/events` blocked by DNR makes Reddit retry in a storm** (177 failures in 10 s, filling the resource
  timing buffer); `main-world-api.js` answers it with a 204 instead, and the page then sends none.
- **Reddit's router is a Navigation API `navigate` listener**: every Fast UI `pushState` (and Back between our
  entries) made Reddit's hidden app load that route again (document, graphql, recaptcha, images). `main-world-api.js`
  registers a `navigate` listener at document_start and stops propagation while `data-rbe-fast` is a route (not
  `native`); a Back to a route we don't own is then a page load.
- Reddit's left nav partial (`common-left-nav`) is sometimes fetched but never inserted (Reddit-side, intermittent),
  which reads as "missing buttons" on Reddit's own page.

## 12. Risks

| Risk | Mitigation |
|---|---|
| Writes: unknown endpoint, CSRF, possible reCAPTCHA | learned template from the user's own action (§3.4), classic API + modhash fallback, optimistic UI with rollback, per-action breaker, "Vote on Reddit" when neither works |
| `/svc/shreddit/*` drift | never build those URLs; read attribute names only; schema guard → breaker → route back for the session; fixtures from today's structure make drift a deliberate update |
| Rate limits | same requests as Reddit's own page (the rule); 429 pauses, never trips; one page ahead, one in flight |
| Layout shift | sizes from the markup; fixed-height `contain` box when a post has none; anchor lock for text rows |
| Reddit's hidden app still working (userscript) | its pager never fires while hidden; `main-world.js` holds its videos; Zero-JS removes it in the extension |
| Two history models (viewer + Fast UI) | the viewer goes through `RBE.fast.ov` while owned; one capture `popstate` listener |
