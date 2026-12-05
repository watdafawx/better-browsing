# Pinterest (pinterest/) and Pinterest Fast UI

Split out of [CLAUDE.md](../../CLAUDE.md), which holds the commands and rules every change follows. Read that first.

## Pinterest (`pinterest/`)

Same shape, global `PIN`. `pinterest/README.md` holds what a logged-in session showed; `pinterest/PLAN.md` the
milestones. What code must not forget:

- Selectors: pins are `[data-test-id="pin"]` with the id on `data-test-pin-id`; the link sits inside
  `pinWrapper`; the image is `pinrep-image`; idea pins are `pincard-storyPin-*`. Class names are hashed: never
  select on them.
- **The grid is virtualised**: off-screen pins leave the DOM. Anything that steps through pins keeps its own
  ordered list of ids and fetches by id (`PIN.getPin`), then re-anchors the feed when it closes.
- Data: `PIN.resource(name, options, { source, handler })` wraps `/resource/<Name>/<action>/` with the headers
  the site sends. `x-pinterest-source-url` and `x-pinterest-pws-handler` are **required** or the API answers
  "Invalid Request" (pin handler: `www/pin/[id].js`). The envelope is `resource_response.data`.
- Images: `pin.images` is a map — use `orig`, fall back to `1200x`/`736x`. Videos:
  `pin.videos.video_list.V_720P` is a progressive mp4 **with AAC audio**, so Pinterest needs no hls.js; the page's
  MSE player and the HLS renditions are not needed for our own lightbox. `is_video` is unreliable — detect video
  by `videos.video_list`.
- Idea pins: `story_pin_data.pages[]` with blocks and a per-page `video`/`image`; DOM hooks
  `story-pin-page-drag-surface` and `story-pin-image-block`.
- Opening a pin is a navigation to `/pin/<id>/` with `closeup-*` elements, not a modal: closing our overlay must
  return to the feed without fighting the router.
- Settings are flat (`pin-userscript-settings`), the panel is the shared `userscript/panel.js`, opened by the
  entry cloned into Pinterest's left nav (`[data-test-id="vertical-nav-icon"]`, `.pin-nav-entry`), an optional
  floating `.pin-gear` button, or Alt+W.
- The viewer (`lightbox.js`) replaces Pinterest's close-up: it opens on a capture-phase click of a grid card's
  `/pin/<id>/` link, keeps its own ordered id list (the grid is virtualised), fetches each pin with `PIN.pinData`
  and steps with the wheel/arrows/buttons. Idea pins step through `story_pin_data.pages` before moving on, images
  use a screen-sized rendition (`1200x`/`750x`/`736x`; `originals` only on zoom), videos use
  `video_list.V_720P` in our own player (`data-pin-own`), and the side panel shows description/author/stats plus
  the comments from `PIN.comments()` (`UnifiedCommentsResource/get`, keyed by `aggregated_pin_data.id`, returns an
  array). The stage paints the grid thumbnail while the pin loads, the next pin is prefetched, and the filmstrip is
  built once (rebuilding one `<img>` per pin on every step was most of the stepping cost).
- `hide.js` marks promoted cards (`PIN.isPromoted`, a label match) and one class on `<html>`
  (`.pin-hide-promoted`) hides them; the viewer skips them too.
- Video: `main-world.js` owns the sound decision (`play`/`muted`/`volume`/`autoplay`), `video.js` publishes the
  setting to `<html data-pin-video>` as `{mode, volume, feed}`, marks our players `data-pin-own`, pauses offscreen
  and when hidden, and retries a refused audible start muted. `feed` is the "feed videos play with sound" switch:
  when off (the default), `active()` is false for page videos in volume mode, so Pinterest's grid players stay
  muted as the site intends; our viewer is unaffected. Our own video also toggles play/pause on a click on the
  picture (not the control bar), and a click on a video the browser forced to start muted unmutes it instead of
  pausing. Scan `<video>` only (Pinterest's players are light DOM); a whole-document attribute-substring query per
  mutation was the expensive part under Violentmonkey's Xray wrappers. New shadow roots are looked for at most
  every 15s.
- Performance: `localStorage['pin-perf'] = '1'` + reload + `PIN.perf()` reports per-subscriber runs and total ms
  (`video-scan`, `video-interval`, `promoted`, `entry`), node count and long tasks. Keep the per-mutation work
  cheap: judge a promoted card once (WeakMap by child count), never re-read every card's text on each mutation.

### Pinterest Fast UI, Milestone 1 (Home + viewer, opt-in)

`pinterest/src/main-world-api.js` (page world, after `main-world.js`) and `pinterest/src/content/fast/`: model.js, api.js,
flag.js, masonry.js, grid.js, shell.js + fast.css (`shadow_css` → `PIN.FAST_CSS`), lightbox.js, views/home.js, router.js.
Pinterest 1.2.0. Design: `pinterest/FAST-UI-PLAN.md`, look: `pinterest/fast-ui-mock.html`. Settings `fastUi` (default off),
`fastUiTheme`, `fastUiNativeButton`, `fastUiKeys`.

- `<html data-pin-fast="home">` while Fast UI owns the route: content.css hides every other child of `<body>` and shows
  `<pin-fast>` (open shadow root). `"native"` = escaped (Native button, Alt+Shift+P, `?pin=native`); the sidebar "Fast UI"
  entry (`.pin-fast-entry`) switches back. Routes Fast UI does not own (Explore, a pin page, "Open on Pinterest") are a
  normal page load (`fast.toNative(url)`; in Zero-JS mode the rules go off first).
- **The API is addressed by name**, no query ids: main-world-api.js learns per resource the `options` Pinterest sent and
  its headers (`x-pinterest-pws-handler`, `x-pinterest-source-url`, `X-APP-VERSION`) into `localStorage['pin-ops-v1']`,
  and while `data-pin-api-tap` is set hands responses over as `pin-api-tap` (detail a JSON string). `PIN.fast.api.call`
  uses the learned template (per-call keys like `bookmarks`/ids stripped) or the fallback in api.js, never throws, and
  our own calls go through `window.__pinRawFetch` (never tapped) or `content.fetch`.
- **Only UserHomefeedResource can fail Home** (`ROUTE_OPS`): its breaker (400/403/404, a failure envelope / "Invalid
  Request", the schema guard) or a 401 (signed out) hands Home to Pinterest for the session (`pin-fast-broken`). Pin,
  comments and related failures are inline notes in the viewer.
- Home's first page: a fresh tap, else the SSR state (`__PWS_INITIAL_PROPS__`/`__PWS_DATA__`, bounded walk), else our own
  call (at once in Zero-JS mode, else 700 ms after DOMContentLoaded). Promoted pins are dropped by data
  (`PIN.model.isPromotedData`), and only `type: 'pin'` entries reach the grid.
- **The grid** (grid.js) virtualizes on the document scroll: ≤50 cards, translate3d, pooled nodes, `listTop` cached (no
  layout read in the scroll rAF; measured on setItems, resize and resume), a frame with the same visible set returns
  early. Card sizes come from the pin's 474x dimensions before paint (masonry.js, pure and tested in Node), so nothing
  shifts; a pin without dimensions is dropped.
- **The viewer** is a `<dialog>` in the history like X's (`fast.ov` in flag.js: one entry per level, `ov` a JSON string,
  URL `/pin/<id>/`); a window capture popstate listener keeps those popstates from Pinterest's router, and closing puts
  the feed back on its exact `scrollY`. Stepping replaces the entry, a related pin pushes one. Keys are on window
  capture while it is open (a click on the stage can leave focus outside the dialog).
- The viewer fills the viewport: a 48px bar, the stage, a 360px side panel (`i`/the bar button collapse it,
  `localStorage['pin-fast-lb-side']`) with the "Info & Comments" and "More like this" tabs, each pane scrolling on its own.
  The media is sized in JS to fit the stage (a ResizeObserver refits it), so zoom is `translate3d(tx,ty,0) scale(s)` with
  the pan clamped, never overflow scrollbars (`PIN.fast.viewer.zoom()`). The plain wheel over the stage steps (140 ms
  cooldown, |deltaY| < 10 ignored) at 1x and pans when zoomed; Ctrl/Meta+wheel zooms. A wheel anywhere else in the dialog
  is dropped unless a pane can still scroll that way, or it would scroll the page behind.
- `main-world.js` holds Pinterest's own video `play()` while `data-pin-fast` owns the page (`lbOpen`); ours carry
  `data-pin-own` (`PIN.setupOwnVideo`).

### Pinterest Fast UI, Milestone 2 (search, profile, board, save, keys)

`pinterest/src/content/fast/`: save.js, feed.js (what the views share), views/search.js, views/profile.js, views/board.js,
keys.js; router.js swaps views. Pinterest 1.3.0. `npm run test:pinterest:m2`.

- **Routes** (flag.js): home (`/`, `/homefeed/`), search (`/search/pins/?q=`), profile (`/<user>/`, `/_saved/`,
  `/_created/`), board (`/<user>/<slug>/`, never a `_` slug). `RESERVED` lists first segments that are never a user
  (pin, search, settings, ideas, today, business, …): add to it before Pinterest ships a new top-level page, or Fast UI
  takes it for a profile.
- **Navigation**: `fast.go(url)` pushes `{pin:1, nav:1}` for an owned route (Pinterest's router never sees it, nor its
  popstates: the capture listener stops every popstate into or out of an entry of ours) and hands anything else to
  `fast.toNative(url)`; the viewer closes first. `fast.baseUrl()` is the view's URL (an overlay entry keeps it in
  `u`), `fast.onNav(fn)` fires when it changes, `navKind()` is load/push/pop. flag.js tracks `appUrl` (where
  Pinterest's hidden app is): escaping on a URL it never rendered reloads with `?pin=native`. Links in our markup are
  `[data-go]` (the shell delegates them), "Open on Pinterest" is `[data-fv-native]` (`fast.toNative(href)`).
- router.js keeps Home alive (hidden, grid paused, back on its exact `scrollY` on Back with no request); other views
  are destroyed when left and mounted again on Back at the remembered scroll; a profile tab is `view.setUrl`.
- **Only Home's resource is in `ROUTE_OPS`.** Search, profile, board, the picker's boards, Save and Create board never
  call `fast.fail`: a failure is the view's own banner (`fast.banner`, "Open … on Pinterest") or a toast. Keep it so.
- First pages go through `fast.firstPage`: a fresh tap for the same options, else on the landed document up to 700 ms
  after DOMContentLoaded for Pinterest's own request, else our call; in Zero-JS mode and after an in-app navigation
  the call goes out at once.
- `PER_CALL` keys (query, username, slug, board_id, name, …) are stripped from learned *and* fallback templates:
  callers pass them in `overrides`.
- **Save** (save.js): `RepinResource/create` and `BoardResource/create` are form POSTs (`source_url` + `data`) with
  `X-CSRFToken` from the `csrftoken` cookie (`fast.api.call(..., { method: 'POST' })`). Optimistic "Saving…"/"Saved",
  rolled back with a toast; a refused write resets its breaker so the next try goes out. Last board in
  `localStorage['pin-last-board']`, recent ids in `pin-recent-boards`, the signed-in user (`fast.me()`: Pinterest's
  `header-profile` link, the SSR context, `pin-fast-me`). The picker is `popover="auto"` and lives inside the viewer's
  `<dialog>` while it is open (everything outside a modal dialog is inert); the toast (`fast.vtoast`) likewise.
- keys.js: one window capture listener while owned and `fastUiKeys !== false`, never while typing or with
  `.pin-settings` open. It is registered before the viewer's, so Esc closes the picker before the viewer.
- Click attributes of the new markup: `data-go`, `data-fv-native`, `data-fv-retry`, `data-fv-banner`, `data-filter`
  (chips), `data-tab` (profile), `data-board-id` (board cards), `data-save`/`data-save-pick` + `data-save-id`,
  `data-pk-*` (picker), `data-lb-author`/`data-lb-board` (viewer), `data-rail`/`data-act` (rail).
