# Live testing in the user's Chrome (and Zen/Firefox)

The offline suites (`npm test`, `test:reddit:*`, `test:ext`, …) test fixtures, not the real sites. For a change to one
site, the main check is **live, in the user's own logged-in Chrome, through Browser MCP**. Then run that site's offline
tests, then commit and release (build:ext → push → Firefox CI → build → release:userscript).

What is allowed and what is not:

| Allowed | Never |
|---|---|
| Driving the user's own Chrome tab (logged in, the real extension loaded) with Browser MCP: navigate, read state with `eval`, screenshots, clicks | Test scripts (Playwright, node) that send requests to live reddit.com, x.com, instagram.com or pinterest.com, headless browsers, spoofed user agents |
| Any read in that tab, at a person's pace | Hammering: loops of requests, parallel writes, scraping many pages |
| Writes (post, comment, vote, save, edit, delete) **on the project's own subreddit** (below) | Writes anywhere else, unless the user asks for that one action |
| | browsermcp `request <id>` (it prints request headers: cookies and session tokens), printing `document.cookie`, csrf tokens or reCAPTCHA tokens |
| | Browsing NSFW subreddits in the user's browser |

Ask the user when an action would be visible to other people outside the test subreddit.

## Picking up a new build (Chrome)

Chrome loads the unpacked `dist/better-browsing-ext/`. A **production** `npm run build:ext` writes a new `build.json`
id. On the next tab load or tab switch, the worker (`ext/background.js`, the `!DEV` block) sees the id change, calls
`chrome.runtime.reload()` and reloads the active covered tab. So after a build:

1. `npm run build:ext` (not `--dev`).
2. In Browser MCP, `goto` the page (or `reload`). The first load can itself trigger the extension reload plus a tab
   reload, so `wait` a few seconds before reading state.
3. Confirm the new code is running. Check something only the new build has (a new localStorage key, a new class, the
   new behaviour) rather than assuming.

A `--dev` build (`npm run dev:ext`) skips the `build.json` check and only polls the dev server on 127.0.0.1:47910. Never
leave a dev build on disk without its server running: finish with a prod `npm run build:ext`. No trip to
`chrome://extensions` is needed for either.

Firefox: its `.xpi` comes from CI (`release-firefox.yml`), never a local build, and the user's Zen does **not**
auto-update the extension. A live check of a Firefox-only problem (or anything while Browser MCP is down) goes through
**foxmcp** (below), on whatever extension version the user has installed: say which version that was. Use
`BROWSER=firefox` on the offline tests either way.

## Browser MCP basics

The tool is `mcp__mcpm__browsermcp__browser` (through mcpm). It takes one command per line and stops at the first
error.

- **Start**: `tab list`, then `tab select <id>` on the user's Reddit tab. A plain `goto` with no selected tab can fail
  with "Click Allow in the Browser MCP extension's popup". If that happens, select a tab, or ask the user to click
  Allow.
- **Who owns the page**: `document.documentElement.dataset.rbeFast` is `home|sub|user|search|post` when Fast UI shows
  it, and `native` (or absent) when Reddit does.
- **Reddit's own page**: add `?rbe=native` to the URL. Under Zero-JS that also unblocks Reddit's app for this tab.
- **Where things are**:
  - Fast UI: inside the `<rbe-fast>` shadow root, `document.querySelector('rbe-fast').shadowRoot`, e.g. `a.ti` (card
    titles), `[data-act=up]`.
  - Viewer and lightbox: in the document, e.g. `.rbe-c[data-id="t1_…"] > .rbe-c-main > .rbe-c-foot`.
  - Reddit's components: in their own shadow roots, e.g. `shreddit-comment[thingid=…] shreddit-overflow-menu` →
    `.shadowRoot` → `li` "Save" / "Edit comment" / "Delete comment".
- **`eval` quirks**:
  - The function goes in double quotes, so escape inner double quotes, and double backslashes in regexes (`\\s`).
  - A `\n` inside a JS string arrives as a literal backslash-n. Use `String.fromCharCode(10)`.
  - `click <css>` fails when several elements match. Click inside `eval` instead
    (`el.click()`; our handlers don't need trusted events).
  - `async () => {…}` works, so you can `await fetch(...)` from the page.
- **Console noise**: hundreds of CSP font errors and `ERR_BLOCKED_BY_CLIENT` lines are normal (Zero-JS and the noise
  rules). Look for our `[RBE]` lines.
- **Screenshots**: `screenshot` after a `wait`. The lightbox and the side panel can be cut off at the window's width.

## foxmcp (the user's Zen / Firefox)

Use it when a bug is Firefox-only, or as a fallback when Browser MCP won't start (its `tools/list` times out). Reddit's
own pages (`?rbe=native`) behave the same in either browser, so request-shape captures work there too. The same
allowed/never table applies.

- **Calling it**: through mcpm, `mcp__mcpm__mcpm_call` with `server: "foxmcp"` (list its tools with
  `mcpm_list_tools {server: "foxmcp"}`).
- **Start**: `profiles_list {populate: false}` gives the `profile_id`. IDs change on every reconnect, so call it again
  after one.
- **Tabs**: open your own with `tabs_create {profile_id, url, active: false}` rather than taking over the user's. Use
  `navigation_go_to_url` to move it, and `tabs_close` it when done.
- **Reading state**: `content_execute_script {profile_id, tab_id, code}`. `code` is an expression; wrap it in an IIFE,
  `async` works. It runs in a content-script sandbox: **`fetch` needs an absolute URL**
  (`location.origin + '/svc/...'`), and the page's own JS globals are not visible (DOM, `localStorage` and open
  shadow roots are).
- **Partials** (`/svc/shreddit/...`): send `accept: text/vnd.reddit.partial+html, text/html;q=0.9`, or Reddit answers
  with a whole HTML page.
- **Other tools**: `tabs_capture_screenshot`, `content_get_text`, and `requests_start_monitoring` →
  `requests_list_captured` → `requests_get_content` to watch what a page sends. Never print cookies or tokens from
  captured headers.
- **Which build**: `extension-preferences.json` / `extensions.json` in the Zen profile (`%APPDATA%\zen\Profiles\*`)
  show the granted origins and the installed version. A fix from a newer release isn't there until the user installs
  the CI `.xpi`.

## The test subreddit: r/foxywoxy

It is the project's own subreddit, run by the user's account. Anything goes there: posts, comments, replies, votes,
saves, edits and deletes. The subreddit is NSFW-flagged, so its posts carry the NSFW tag and its text bodies come
wrapped in Reddit's blurred container (a good markup case).

- Test thread: post `t3_1yhqhms`, "Better Browsing test thread", `/r/foxywoxy/comments/1yhqhms/`. It has a text body
  of two lines.
- Its comments (all the user's own, so Edit/Delete show):
  - A `t1_19txbk79cetj5` (top level)
  - B `t1_19txbq8f5dern` (reply to A)
  - C `t1_19txbr6fpcf7l` (reply to B)
  - E `t1_19txbuq0gwgsi` (reply to A)
  - D `t1_19txbuapua8sl` (top level, two paragraphs)
- Leave it roughly as found. Unsave and unvote what a test saved or voted. Delete throwaway comments, or keep a few
  for the next test. If the comment ids change, update the list above.
- Create new posts here when a test needs another post type (image, gallery, link, poll).

### Checking what Reddit stored

From the page (`eval "async () => …"`), read the thread JSON:
`await (await fetch('/comments/1yhqhms.json?raw_json=1')).json()`. `j[1].data.children` holds the comments, with
`saved`, `likes`, `edited` and `body`.

- `/api/info.json?id=t1_…` answered HTML in that tab (2026-12-10). Use the thread JSON.
- A comment deleted seconds after it was posted can still be listed for about a minute. The delete has applied.

## Capturing a request shape Reddit's page sends

Fast UI only sends requests Reddit's own page sends ("same requests as Reddit"). To learn a new one:

1. Open the thread on Reddit's own page: `/r/foxywoxy/comments/1yhqhms/?rbe=native`.
2. Wrap `fetch` in the page and log non-GET requests with the secrets blanked:

   ```js
   () => { window.__cap = []; const f = window.fetch; window.fetch = function (u, o) { try { const url = String(u && u.url || u);
     if (o && o.method && o.method !== 'GET') window.__cap.push({ url, m: o.method, b: typeof o.body === 'string'
       ? o.body.replace(/csrf_token=[^&]+/, 'csrf_token=X').replace(/"csrf_token":"[^"]+"/, '"csrf_token":"X"')
               .replace(/recaptchaToken=[^&]+/, 'recaptchaToken=X').slice(0, 600) : String(o.body) }); } catch (e) {}
     return f.apply(this, arguments); }; }
   ```

   GETs made through Reddit's fetch (partials such as `/svc/shreddit/edit-comment?…`) show up with `m: 'get'` when they
   pass options.
3. Do the action through Reddit's own UI. Click it inside `eval`, e.g. the overflow menu `li`. If Reddit's editor is in
   rich-text mode, switch it to Markdown ("Switch to Markdown") to see the Markdown shape too.
4. Read `window.__cap`, skipping `/svc/shreddit/events`, `pi.reddit.com` and `recaptcha` entries. The learner in
   `src/main-world-api.js` also stores GraphQL shapes under `localStorage['rbe-writes-v1']` (`gql:<Operation>`), so
   `Object.keys(JSON.parse(localStorage['rbe-writes-v1']))` lists every operation seen.
5. Write the shape down with its date in the area doc (`docs/agents/reddit.md`, Comment writing), add the check to
   `writes.js`, rebuild, and test the same action from Fast UI on the test thread. Then confirm it with the thread JSON.

Shapes captured so far: post vote/save/hide, join (`UpdateSubredditSubscriptions`), comment vote
(`UpdateCommentVoteState`), comment save (`UpdateCommentSaveState`), comment edit (`UpdateComment`, Markdown mode),
delete (`DeleteComment`), and create-comment (form POST with a reCAPTCHA Enterprise token). Details are in
[reddit.md](reddit.md).

## Other sites

The same rules and Browser MCP basics apply to X, Pinterest and Instagram: read freely at a person's pace, and write
only what the user asks for. There is no test account or test board for those yet. Ask before any write.
