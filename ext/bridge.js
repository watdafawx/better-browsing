/* Extension build only: the content script's side of the extension, for every site. ext/build.js puts it right
   after `<ns>.api` is set (and the site's shadow CSS), so `__BB_NS__` (RBE, IGB, XBB or PIN) exists.
     - `__BB_NS__.ext` ({ isExt, dev, site, version, send, log }); X adds block control (ext/bridge-x.js)
     - answers the worker and the popup: `bb-open-settings` (opens the site's in-page settings panel) and
       `bb-status`
     - dev builds (`__BB_DEV__` true): forwards the site's [TAG ...] warnings/errors, uncaught errors and long
       tasks (>50 ms) to the dev server's log through the worker (it can reach 127.0.0.1, the page's CSP can't). */
(() => {
  const { api, send, DEV, SITE, VERSION } = bbExt;
  const NS = __BB_NS__, TAG = '[' + __BB_NS_STR__;
  const ser = a => {
    if (a instanceof Error) return a.stack || a.message;
    if (typeof a === 'string' || typeof a === 'number' || typeof a === 'boolean' || a == null) return a;
    try { return JSON.parse(JSON.stringify(a)); } catch { return String(a); }
  };
  const log = (level, ...args) => { if (DEV) send({ type: 'bb-dev-log', site: SITE, level, args: args.map(ser) }); };
  NS.ext = Object.assign(NS.ext || {}, { isExt: true, dev: DEV, site: SITE, version: VERSION, send, log });

  // ---- Upload to fix.kyuubi.dev (the user's own embed fixer, X:\Dev\embed-fixer\API.md) ----
  // After Copy for Discord: the post as this logged-in browser sees it (text + media file links) goes to the server,
  // so the link embeds even when the server can't read the post itself (age-restricted, login-only). Only with an
  // upload key set (kept by the worker in storage.local, never in the page's storage) and the embed domain on
  // fix.kyuubi.dev. The worker sends it (a page's CSP can block a content script's request); no cookies, no tokens.
  const PUSH_HOST = 'fix.kyuubi.dev';
  let keyAt = 0, keyOn = null;
  const hasKey = async () => {
    if (keyOn !== null && Date.now() - keyAt < 5000) return keyOn;
    const r = await send({ type: 'bb-push-key' });
    keyOn = !!(r && r.set); keyAt = Date.now();
    return keyOn;
  };
  // link: what was copied; build(): the payload (async, null = nothing worth sending); toast(msg)
  async function pushAfterCopy(link, build, toast) {
    try {
      if (new URL(link).hostname !== PUSH_HOST || !(await hasKey())) return null;
      const body = await build();
      if (!body || !body.url) return null;
      const r = await send({ type: 'bb-push', site: SITE, body });
      if (r && r.ok) toast && toast('Embed ready' + (r.media ? ' (' + r.media + ' media)' : '') + ': ' + link.replace(/^https:\/\//, ''));
      else toast && toast('Upload failed: ' + ((r && r.error) || 'no answer from the extension'));
      return r;
    } catch (e) {
      log('warn', TAG + ' ext] upload failed', String(e));
      toast && toast('Upload failed: ' + (e && e.message || e));
      return null;
    }
  }
  // The key's row for a site's settings form: a password box that never shows the key, only whether one is set
  function pushKeyRow() {
    const d = document;
    const inp = Object.assign(d.createElement('input'), { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'not set' });
    const label = d.createElement('label');
    label.className = 'row';
    label.append('Upload key ', inp);
    const hint = d.createElement('p');
    hint.className = 'hint';
    const say = (set, valid) => {
      inp.placeholder = !set ? 'not set' : valid === false ? 'REJECTED by ' + PUSH_HOST + ': paste it again' : valid ? 'set and accepted by the server' : 'set (paste to replace, clear to remove)';
    };
    hint.textContent = 'With a key, the fox button also uploads the post (text and media links, as this browser sees it) to ' + PUSH_HOST + ', so age-restricted and login-only posts embed too. Anyone with the link can see an upload. The key stays in the extension.';
    send({ type: 'bb-push-key' }).then(r => say(!!(r && r.set)));
    inp.addEventListener('change', async () => {
      const v = inp.value.trim();
      const r = await send({ type: 'bb-push-key', set: v });
      inp.value = '';
      keyOn = !!(r && r.set); keyAt = Date.now();
      say(keyOn, r && r.valid);
    });
    return [label, hint];
  }
  // Visited links: first click counts, second deletes (the worker does it, so closing the panel does not stop it).
  // Only the first use ever opens a tab, for the browser's history permission.
  function historyRow() {
    const d = document, IDLE = 'Clear visited links for this site…';
    const btn = Object.assign(d.createElement('button'), { type: 'button', className: 'btn', textContent: IDLE });
    const hint = d.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Purple links come from your browser history. To forget one, right-click it and pick "Forget this visit". The button deletes every page of this site from your history, and asks first.';
    const ask = op => send({ type: 'bb-history', op, site: SITE });
    const pages = n => n + (n === 1 ? ' page' : ' pages');
    const wait = ms => new Promise(r => setTimeout(r, ms));
    let armed = false, busy = false;
    const show = async r => {
      while (r && r.job && !r.job.over) {
        btn.textContent = 'Deleting ' + r.job.done + ' / ' + r.job.total + '… (you can close this)';
        await wait(500);
        r = await ask('status');
      }
      if (!r || !r.ok || (r.job && r.job.error)) btn.textContent = 'Failed: ' + ((r && (r.error || (r.job && r.job.error))) || 'no answer from the extension');
      else if (r.job) btn.textContent = 'Deleted ' + pages(r.job.total) + ' from history';
      else if (r.total) { armed = true; btn.textContent = 'Delete ' + pages(r.total) + ' from history (cannot be undone)'; }
      else btn.textContent = 'No pages of this site in your history';
    };
    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      try {
        const go = armed;
        armed = false;
        let r = await ask(go ? 'clear' : 'check');
        if (r && r.need) {
          btn.textContent = 'Waiting for history access…';
          await ask('grant');
          for (let i = 0; i < 60 && r && r.need; i++) { await wait(1000); r = await ask('check'); }
          if (!r || r.need) { btn.textContent = IDLE; return; }
        }
        await show(r);
      } finally { busy = false; }
    });
    return [btn, hint];
  }
  // everything a settings form gets from the extension (the userscript has none of it)
  // (Pinterest has no fox button, so no upload key)
  const extRows = () => [...(SITE === 'pinterest' ? [] : pushKeyRow()), ...historyRow()];
  Object.assign(NS.ext, { pushAfterCopy, extRows, PUSH_HOST });

  // Reddit's panel is RBE.openSettingsInPage, the other sites' <ns>.openSettings (both are set after this runs)
  const openSettings = () => { const f = NS.openSettings || NS.openSettingsInPage; if (typeof f !== 'function') return false; f(); return true; };
  if (api.runtime && api.runtime.onMessage) {
    api.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'bb-open-settings' || msg.type === 'xbb-open-settings') {
        reply({ ok: openSettings(), site: SITE });
      } else if (msg.type === 'bb-status') {
        reply({ ok: true, site: SITE, version: VERSION, dev: DEV, by: document.documentElement.getAttribute('data-bb-by') || '', blocking: !!(NS.ext.blocking && NS.ext.blocking()) });
      }
    });
  }

  if (DEV) {
    for (const lvl of ['warn', 'error']) {
      const orig = console[lvl];
      console[lvl] = function (...args) {
        try { if (args.some(a => typeof a === 'string' && a.indexOf(TAG) !== -1)) log(lvl, ...args); } catch {}
        return orig.apply(this, args);
      };
    }
    try {
      let n = 0;
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) if (e.duration >= 50 && n++ < 60) log('perf', 'LONG TASK', Math.round(e.duration) + 'ms', { path: location.pathname });
      }).observe({ type: 'longtask', buffered: false });
    } catch {}
    window.addEventListener('error', e => log('error', 'window.error', e.message, e.filename + ':' + e.lineno));
    log('info', TAG + ' ext] content script loaded', { path: location.pathname, version: VERSION });
  }
})();
