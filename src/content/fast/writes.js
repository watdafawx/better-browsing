/* Reddit Fast UI: vote, save, hide, join. Learned, not guessed (FAST-UI-PLAN.md §3.4): each action replays the request
   Reddit's own page sent the last time the user did it by hand, as main-world-api.js recorded its shape in
   localStorage['rbe-writes-v1'] (seen 2026-12-10: POST /svc/shreddit/graphql, JSON { operation, variables, csrf_token }).
     RBE.fast.writes.vote(postId, dir)        dir 1 | 0 | -1
     RBE.fast.writes.save(postId, on) / hide(postId, on) / join(subredditId, on)
       → Promise<{ ok, why }>; never throws. ok:false with why 'unlearned' when Reddit's page was never seen doing it.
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
    join: { op: 'UpdateSubredditSubscriptions', field: 'subscribeState', state: v => (v ? 'SUBSCRIBED' : 'NONE') }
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
    if (key === ctx.field) return ctx.state;
    if (key === 'operation' || key === 'operationName') return shape === ctx.op ? shape : undefined;
    if (shape === '{id}') return ctx.id;
    if (shape === '{token}') return key === 'csrf_token' && ctx.csrf ? ctx.csrf : undefined;
    if (typeof shape === 'string' && /^\{\w+\}$/.test(shape)) return undefined;
    return shape;
  }

  async function send(action, id, value) {
    const o = OPS[action];
    if (!o || !/^t[35]_[a-z0-9]{1,16}$/i.test(String(id || ''))) return { ok: false, why: 'bad id' };
    if (dead[action]) return { ok: false, why: 'stopped' };
    const t = template(action);
    if (!t) return { ok: false, why: 'unlearned' };
    const token = csrf();
    if (!token) return { ok: false, why: 'signed out' };
    const body = fill(t.body, { op: o.op, field: o.field, state: o.state(value), id, csrf: token }, '');
    if (!body) return { ok: false, why: 'template changed' };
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
    if (ok) fails[action] = 0;
    else if (why !== 'rate limited' && ++fails[action] >= 3) dead[action] = why || 'failed';
    return { ok, why };
  }
  Object.keys(OPS).forEach(k => { fails[k] = 0; });

  fast.writes = {
    vote: (id, dir) => send('vote', id, dir === 1 ? 1 : dir === -1 ? -1 : 0),
    save: (id, on) => send('save', id, !!on),
    hide: (id, on) => send('hide', id, !!on),
    join: (id, on) => send('join', id, !!on),
    can: action => !!template(action) && !dead[action],
    _fill: fill
  };
})();
