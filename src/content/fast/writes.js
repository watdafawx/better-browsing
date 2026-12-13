/* Reddit Fast UI: vote, save, hide, join. Learned, not guessed (FAST-UI-PLAN.md §3.4): each action replays the request
   Reddit's own page sent the last time the user did it by hand, as main-world-api.js recorded its shape in
   localStorage['rbe-writes-v1'] (seen 2026-12-10: POST /svc/shreddit/graphql, JSON { operation, variables, csrf_token }).
     RBE.fast.writes.vote(postId, dir)        dir 1 | 0 | -1
     RBE.fast.writes.save(postId, on) / hide(postId, on) / join(subredditId, on)
       → Promise<{ ok, why }>; never throws. ok:false with why 'unlearned' when Reddit's page was never seen doing it.
     RBE.fast.writes.cvote(commentId, dir) / cdelete(commentId) / csave(commentId, on)   comments (gql
       UpdateCommentVoteState / DeleteComment / UpdateCommentSaveState)
     RBE.fast.writes.edit(commentId, markdown)  → Promise<{ ok, why }>; gql UpdateComment as Reddit's editor sends it in
       Markdown mode (seen 2026-12-10: variables.input = { commentId, content: { markdown } }, no reCAPTCHA). A learned
       UpdateComment shape with other input keys refuses ('template changed').
     RBE.fast.writes.commentHtml(commentId, sub)  → Promise<html | ''>: the comment partial Reddit's page reads after an
       edit (GET /svc/shreddit/comment/<id>?depth=0&subredditName=<sub>), its rendered body; the caller sanitizes it
     RBE.fast.writes.reply(postId, parentId|'', markdown, depth)  → Promise<{ ok, why, id, author, permalink }>
       POST /svc/shreddit/t3_<post>/create-comment, form-encoded like Reddit's comment box in Markdown mode (seen
       2026-12-10: parentId + commentDepth for a reply only, recaptchaToken, content, mode=markdown,
       createCommentCujAttemptId, csrf_token; Accept text/vnd.reddit.partial+html, application/json). The answer is the
       new <shreddit-comment thingId>. A learned 'create-comment' shape with a field we do not know refuses.
       The reCAPTCHA token comes from Reddit's own site key and action through main-world-api.js; under Zero-JS the
       worker first allows reCAPTCHA for this tab (RBE.ext.allowCaptcha)
     RBE.fast.writes.seen(lastSentAt) / nread(notificationId)  the inbox (gql UpdateInboxActivitySeenState /
       MarkNotificationRead, seen 2026-12-13; a learned shape with other input keys refuses)
     RBE.fast.writes.can(action)              a template exists and its breaker is closed
   The template's shape is filled field by field: '{id}' gets the target id, the state field the new state, csrf_token the
   readable csrf_token cookie (double submit, like Reddit's page). A template with any other blank refuses (a new required
   field we would have to guess). Three failures of one action in a row stop it for the session. */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const pageFetch = (typeof content !== 'undefined' && content && content.fetch) ? content.fetch.bind(content) : fetch.bind(globalThis);

  const OPS = {
    vote: { op: 'UpdatePostVoteState', field: 'voteState', state: v => (v === 1 ? 'UP' : v === -1 ? 'DOWN' : 'NONE') },
    save: { op: 'UpdatePostSaveState', field: 'saveState', state: v => (v ? 'SAVED' : 'NONE') },
    hide: { op: 'UpdatePostHideState', field: 'hideState', state: v => (v ? 'HIDDEN' : 'NONE') },
    join: { op: 'UpdateSubredditSubscriptions', field: 'subscribeState', state: v => (v ? 'SUBSCRIBED' : 'NONE') },
    cvote: { op: 'UpdateCommentVoteState', field: 'voteState', state: v => (v === 1 ? 'UP' : v === -1 ? 'DOWN' : 'NONE'), kind: 't1' },
    cdelete: { op: 'DeleteComment', field: '', state: () => '', kind: 't1' },
    csave: { op: 'UpdateCommentSaveState', field: 'saveState', state: v => (v ? 'SAVED' : 'NONE'), kind: 't1' }
  };
  const fails = {};
  const dead = {};

  const template = action => {
    const o = OPS[action];
    const t = o && fast.api && fast.api.writes()['gql:' + o.op];
    return t && t.path === '/svc/shreddit/graphql' && t.method === 'POST' && t.kind === 'json' && t.body && typeof t.body === 'object' ? t : null;
  };

  function csrf() {
    const m = /(?:^|;\s*)csrf_token=([^;]+)/.exec(document.cookie || '');
    return m ? decodeURIComponent(m[1]) : '';
  }

  // Walk the learned shape and put real values in; null when a blank is left that we cannot fill
  function fill(shape, ctx, key) {
    if (Array.isArray(shape)) {
      const out = [];
      for (const x of shape.slice(0, 1)) { const v = fill(x, ctx, ''); if (v === undefined) return undefined; out.push(v); }
      return out;
    }
    if (shape && typeof shape === 'object') {
      const out = {};
      for (const k of Object.keys(shape)) { const v = fill(shape[k], ctx, k); if (v === undefined) return undefined; out[k] = v; }
      return out;
    }
    if (ctx.field && key === ctx.field) return ctx.state;
    if (key === 'operation' || key === 'operationName') return shape === ctx.op ? shape : undefined;
    if (shape === '{id}') return ctx.id;
    if (shape === '{token}') return key === 'csrf_token' && ctx.csrf ? ctx.csrf : undefined;
    if (typeof shape === 'string' && /^\{\w+\}$/.test(shape)) return undefined;
    return shape;
  }

  // One write at a time, like a person: two deletes sent in the same instant both answered ok and one did not stick
  // (2026-12-10)
  let chain = Promise.resolve();
  function send(action, id, value) {
    const p = chain.then(() => sendNow(action, id, value));
    chain = p.catch(() => {});
    return p;
  }
  async function sendNow(action, id, value) {
    const o = OPS[action];
    if (!o || !(o.kind === 't1' ? /^t1_[a-z0-9]{1,16}$/i : /^t[35]_[a-z0-9]{1,16}$/i).test(String(id || ''))) return { ok: false, why: 'bad id' };
    if (dead[action]) return { ok: false, why: 'stopped' };
    const t = template(action);
    if (!t) return { ok: false, why: 'unlearned' };
    const token = csrf();
    if (!token) return { ok: false, why: 'signed out' };
    const body = fill(t.body, { op: o.op, field: o.field, state: o.state(value), id, csrf: token }, '');
    if (!body) return { ok: false, why: 'template changed' };
    const res = await postGql(body);
    if (res.ok) fails[action] = 0;
    else if (res.why !== 'rate limited' && ++fails[action] >= 3) dead[action] = res.why || 'failed';
    return res;
  }
  async function postGql(body) {
    let ok = false, why = '';
    try {
      const r = await pageFetch(location.origin + '/svc/shreddit/graphql', {
        method: 'POST', credentials: 'include',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      let j = null;
      try { j = await r.json(); } catch {}
      if (r.status === 429) why = 'rate limited';
      else if (!r.ok) why = 'HTTP ' + r.status;
      else if (j && Array.isArray(j.errors) && j.errors.length) why = String((j.errors[0] && j.errors[0].message) || 'error').slice(0, 120);
      else if (j && j.data && typeof j.data === 'object') {
        // { data: { updatePostVoteState: { ok: false, errors: [...] } } }
        const res = Object.values(j.data)[0];
        if (res && res.ok === false) why = String((res.errors && res.errors[0] && res.errors[0].message) || 'refused').slice(0, 120);
        else ok = true;
      } else ok = true;
    } catch (e) { why = 'network'; }
    return { ok, why };
  }
  Object.keys(OPS).forEach(k => { fails[k] = 0; });

  // ---------- comment edit ----------
  const EDIT_INPUT = new Set(['commentId', 'content']);
  const EDIT_CONTENT = new Set(['markdown', 'richText']);
  function editDrift() {
    const t = fast.api && fast.api.writes()['gql:UpdateComment'];
    const inp = t && t.body && t.body.variables && t.body.variables.input;
    if (!t) return false;
    if (!inp || typeof inp !== 'object') return true;
    if (Object.keys(inp).some(k => !EDIT_INPUT.has(k))) return true;
    return !!(inp.content && typeof inp.content === 'object' && Object.keys(inp.content).some(k => !EDIT_CONTENT.has(k)));
  }
  function edit(commentId, text) {
    if (!/^t1_[a-z0-9]{1,16}$/i.test(String(commentId || ''))) return Promise.resolve({ ok: false, why: 'bad id' });
    text = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!text) return Promise.resolve({ ok: false, why: 'empty' });
    if (text.length > 10000) return Promise.resolve({ ok: false, why: 'too long (10,000 max)' });
    if (dead.edit) return Promise.resolve({ ok: false, why: 'stopped' });
    if (editDrift()) return Promise.resolve({ ok: false, why: 'template changed' });
    const p = chain.then(async () => {
      const token = csrf();
      if (!token) return { ok: false, why: 'signed out' };
      const res = await postGql({ operation: 'UpdateComment', variables: { input: { commentId, content: { markdown: text } } }, csrf_token: token });
      if (res.ok) fails.edit = 0;
      else if (res.why !== 'rate limited' && ++fails.edit >= 3) dead.edit = res.why || 'failed';
      return res;
    });
    chain = p.catch(() => {});
    return p;
  }
  fails.edit = 0;
  async function commentHtml(commentId, sub) {
    if (!/^t1_[a-z0-9]{1,16}$/i.test(String(commentId || '')) || !/^\w{1,32}$/.test(String(sub || ''))) return '';
    try {
      const r = await pageFetch(location.origin + '/svc/shreddit/comment/' + commentId + '?depth=0&subredditName=' + encodeURIComponent(sub), {
        credentials: 'include', headers: { accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }
      });
      if (!r.ok) return '';
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      const c = doc.querySelector('shreddit-comment[thingid="' + commentId + '"]') || doc.querySelector('shreddit-comment');
      const b = c && c.querySelector('[slot="comment"]');
      return b ? b.innerHTML : '';
    } catch { return ''; }
  }

  // ---------- notifications ----------
  // Fixed shapes (captured, like edit): Reddit's own page may never have sent them in this browser
  function fixed(operation, input) {
    if (dead[operation]) return Promise.resolve({ ok: false, why: 'stopped' });
    const t = fast.api && fast.api.writes()['gql:' + operation];
    const inp = t && t.body && t.body.variables && t.body.variables.input;
    if (t && (!inp || typeof inp !== 'object' || Object.keys(inp).some(k => !(k in input)))) return Promise.resolve({ ok: false, why: 'template changed' });
    const p = chain.then(async () => {
      const token = csrf();
      if (!token) return { ok: false, why: 'signed out' };
      const res = await postGql({ operation, variables: { input }, csrf_token: token });
      if (res.ok) fails[operation] = 0;
      else if (res.why !== 'rate limited' && (fails[operation] = (fails[operation] || 0) + 1) >= 3) dead[operation] = res.why || 'failed';
      return res;
    });
    chain = p.catch(() => {});
    return p;
  }
  const seen = lastSentAt => (/^\d{4}-\d\d-\d\dT[\d:.]{8,20}(Z|[+-]\d\d:?\d\d)$/.test(String(lastSentAt))
    ? fixed('UpdateInboxActivitySeenState', { lastSentAt }) : Promise.resolve({ ok: false, why: 'bad time' }));
  const nread = notificationId => (/^[\w-]{8,64}$/.test(String(notificationId))
    ? fixed('MarkNotificationRead', { notificationId }) : Promise.resolve({ ok: false, why: 'bad id' }));

  // ---------- comments ----------
  const REPLY_KEYS = new Set(['parentId', 'commentDepth', 'recaptchaToken', 'content', 'mode', 'richTextMedia', 'createCommentCujAttemptId', 'csrf_token']);
  const replyShape = () => { const t = fast.api && fast.api.writes()['create-comment']; return t && t.body && typeof t.body === 'object' ? t : null; };
  // Reddit's reCAPTCHA site key, from the landed document (<reputation-recaptcha site-key>)
  const siteKey = () => { const e = document.querySelector('reputation-recaptcha[site-key]'); const k = e && e.getAttribute('site-key'); return k && /^[\w-]{20,64}$/.test(k) ? k : ''; };
  let seq = 0;
  async function captcha() {
    const key = siteKey();
    if (!key) throw new Error('no reCAPTCHA key on this page');
    if (RBE.ext && typeof RBE.ext.allowCaptcha === 'function') await RBE.ext.allowCaptcha();
    const id = 'c' + Date.now() + '_' + (++seq);
    return new Promise((res, rej) => {
      const done = e => {
        let d = null;
        try { d = JSON.parse(typeof e.detail === 'string' ? e.detail : 'null'); } catch {}
        if (!d || d.id !== id) return;
        clearTimeout(t); document.removeEventListener('rbe-captcha-res', done);
        if (d.token) res(d.token); else rej(new Error(d.error || 'reCAPTCHA failed'));
      };
      const t = setTimeout(() => { document.removeEventListener('rbe-captcha-res', done); rej(new Error('reCAPTCHA timed out')); }, 20000);
      document.addEventListener('rbe-captcha-res', done);
      document.dispatchEvent(new CustomEvent('rbe-captcha-req', { detail: JSON.stringify({ id, key, action: 'comment_submit' }) }));
    });
  }
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  let replying = false;
  async function reply(postId, parentId, text, depth) {
    if (!/^t3_[a-z0-9]{1,16}$/i.test(String(postId || ''))) return { ok: false, why: 'bad id' };
    if (parentId && !/^t1_[a-z0-9]{1,16}$/i.test(String(parentId))) return { ok: false, why: 'bad id' };
    text = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!text) return { ok: false, why: 'empty' };
    if (text.length > 10000) return { ok: false, why: 'too long (10,000 max)' };
    if (dead.reply) return { ok: false, why: 'stopped' };
    if (replying) return { ok: false, why: 'busy' };
    const learnedShape = replyShape();
    if (learnedShape && Object.keys(learnedShape.body).some(k => !REPLY_KEYS.has(k))) return { ok: false, why: 'template changed' };
    const token = csrf();
    if (!token) return { ok: false, why: 'signed out' };
    replying = true;
    let why = '', out = null;
    try {
      const f = new URLSearchParams();
      if (parentId) { f.set('parentId', parentId); f.set('commentDepth', String(Math.max(1, (depth | 0) + 1))); }
      if (!learnedShape || 'recaptchaToken' in learnedShape.body) f.set('recaptchaToken', await captcha());
      f.set('content', text);
      f.set('mode', 'markdown');
      f.set('createCommentCujAttemptId', uuid());
      f.set('csrf_token', token);
      const r = await pageFetch(location.origin + '/svc/shreddit/' + postId + '/create-comment', {
        method: 'POST', credentials: 'include',
        headers: { accept: 'text/vnd.reddit.partial+html, application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: f.toString()
      });
      const body = await r.text().catch(() => '');
      if (r.status === 429) why = 'rate limited';
      else if (!r.ok) why = 'HTTP ' + r.status + (body && body.length < 300 ? ': ' + body.replace(/<[^>]+>/g, ' ').trim().slice(0, 120) : '');
      else {
        const doc = new DOMParser().parseFromString(body, 'text/html');
        const c = doc.querySelector('shreddit-comment[thingid]');
        const id = c && c.getAttribute('thingid');
        // its rendered body (Reddit's own Markdown → HTML); the caller sanitizes it
        const bodyEl = c && c.querySelector('[slot="comment"]');
        if (id && /^t1_[a-z0-9]+$/i.test(id)) out = { id, author: c.getAttribute('author') || '', permalink: c.getAttribute('permalink') || '', html: bodyEl ? bodyEl.innerHTML : '' };
        else {
          let msg = '';
          try { const j = JSON.parse(body); msg = (j && (j.error || j.message || (j.errors && j.errors[0] && (j.errors[0].message || j.errors[0])))) || ''; } catch {}
          why = String(msg || doc.body.textContent.trim() || 'Reddit did not take it').slice(0, 140);
        }
      }
    } catch (e) { why = String((e && e.message) || 'network').slice(0, 120); }
    replying = false;
    if (out) { fails.reply = 0; try { if (out.author) localStorage.setItem('rbe-me', out.author); } catch {} return Object.assign({ ok: true, why: '' }, out); }
    if (why !== 'rate limited' && ++fails.reply >= 3) dead.reply = why || 'failed';
    return { ok: false, why };
  }
  fails.reply = 0;

  fast.writes = {
    vote: (id, dir) => send('vote', id, dir === 1 ? 1 : dir === -1 ? -1 : 0),
    save: (id, on) => send('save', id, !!on),
    hide: (id, on) => send('hide', id, !!on),
    join: (id, on) => send('join', id, !!on),
    cvote: (id, dir) => send('cvote', id, dir === 1 ? 1 : dir === -1 ? -1 : 0),
    cdelete: id => send('cdelete', id, 0),
    csave: (id, on) => send('csave', id, !!on),
    edit,
    seen,
    nread,
    commentHtml,
    reply,
    me: () => { try { return localStorage.getItem('rbe-me') || ''; } catch { return ''; } },
    signedIn: () => !!csrf(),
    can: action => action === 'reply' || action === 'edit' ? !dead[action] && !!csrf() : !!template(action) && !dead[action],
    _fill: fill
  };
})();
