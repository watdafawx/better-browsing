/* Shared by every site: the settings form (each site's popup/popup.html + popup.js) in a shadow-DOM
   panel over the page. build.js puts this once at the top of the userscript; each site makes its own:
     bbPanel({ cls, html, css, mount(root, close), onToggle(open) }) -> toggle()
   cls: the host's classes (the tests find the panel by them). Esc, the ✕ and a click on the backdrop close it. */
const bbPanel = ({ cls, html, css, mount, onToggle }) => {
  let host = null, obs = null;
  const onKey = e => { if (e.key === 'Escape' && host) { e.preventDefault(); e.stopImmediatePropagation(); toggle(); } };

  // Mirror the active Fast UI / Hopper theme when present on X or Pinterest, so the settings modal matches live
  function syncTheme(panelHost) {
    const fastHost = document.querySelector('xbb-fast, pin-fast');
    if (!fastHost) return;
    const cs = getComputedStyle(fastHost);
    const pick = (...ks) => { for (const k of ks) { const v = cs.getPropertyValue(k).trim(); if (v) return v; } return ''; };
    const bg = pick('--bg'), card = pick('--bg-2', '--bg2', '--card'), field = pick('--bg-3', '--bg3', '--bg-hover');
    const text = pick('--text', '--fg'), weak = pick('--muted', '--fg2'), line = pick('--line');
    const accent = pick('--accent'), mode = fastHost.getAttribute('data-theme');
    if (bg) { panelHost.style.setProperty('--bg', bg); panelHost.style.setProperty('--side', 'color-mix(in srgb, ' + bg + ' 94%, #000)'); }
    if (card) panelHost.style.setProperty('--card', card);
    if (field || card) panelHost.style.setProperty('--field', field || card);
    if (text) panelHost.style.setProperty('--text', text);
    if (weak) panelHost.style.setProperty('--weak', weak);
    if (line) panelHost.style.setProperty('--line', line);
    if (accent) panelHost.style.setProperty('--accent', accent);
    if (mode === 'light') panelHost.style.colorScheme = 'light';
    else if (mode) panelHost.style.colorScheme = 'dark';
  }

  const MODERN_CSS = `
    :host {
      all: initial;
      --bg: #f6f7f9; --side: #eef0f4; --card: #ffffff; --field: #eef1f6; --text: #181a20; --weak: #5f6675;
      --line: rgba(15, 20, 30, .10); --accent: #1d9bf0;
      color-scheme: light dark;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Roboto, Inter, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --bg: #14161c; --side: #101217; --card: #1b1e27; --field: #252a36; --text: #e2e5ec; --weak: #8f96a6;
        --line: rgba(255, 255, 255, .08); --accent: #7eb8f0;
      }
    }
    * { box-sizing: border-box; }
    .panel {
      width: min(900px, calc(100vw - 32px)); height: min(740px, calc(100vh - 64px));
      border-radius: 18px; border: 1px solid var(--line); background: var(--bg); color: var(--text);
      box-shadow: 0 30px 80px rgba(0, 0, 0, .5), 0 0 0 1px rgba(0, 0, 0, .2); overflow: hidden;
      font: 13.5px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Roboto, Inter, sans-serif;
      -webkit-font-smoothing: antialiased;
      animation: bb-in .16s ease-out;
    }
    @keyframes bb-in { from { opacity: 0; transform: translateY(8px) scale(.99); } }
    @media (prefers-reduced-motion: reduce) { .panel { animation: none; } }
    .panel > div { width: 100% !important; height: 100%; display: flex; flex-direction: column; min-height: 0; background: var(--bg); color: var(--text); }
    header {
      flex: none; display: flex; align-items: center; gap: 12px;
      padding: 14px 16px 14px 20px; border-bottom: 1px solid var(--line); background: var(--bg);
    }
    header img { width: 28px; height: 28px; border-radius: 8px; flex: none; }
    h1 { font-size: 16px; font-weight: 700; letter-spacing: -.015em; margin: 0; flex: 1; color: var(--text); }
    .saved {
      font-size: 11.5px; font-weight: 600; padding: 3px 10px; border-radius: 999px;
      color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent);
      opacity: 0; transition: opacity .18s ease;
    }
    .saved.on, .saved.show { opacity: 1; }
    .x {
      flex: none; width: 32px; height: 32px; border: 0; border-radius: 10px;
      background: transparent; color: var(--weak); font-size: 15px; line-height: 1;
      display: grid; place-items: center; cursor: pointer; transition: background .15s, color .15s;
    }
    .x:hover { background: var(--field); color: var(--text); }

    /* body: sidebar (search + sections) | content */
    .bb-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 208px minmax(0, 1fr); }
    .bb-side {
      min-height: 0; overflow-y: auto; padding: 12px 10px; background: var(--side);
      border-right: 1px solid var(--line); display: flex; flex-direction: column; gap: 10px; scrollbar-width: none;
    }
    .bb-search { position: relative; }
    .bb-search svg { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); width: 15px; height: 15px; color: var(--weak); pointer-events: none; }
    .bb-search input {
      width: 100%; padding: 8px 10px 8px 32px; border-radius: 10px; border: 1px solid var(--line);
      background: var(--card); color: var(--text); font: 13px/1.2 inherit; outline: none;
      transition: border-color .14s, box-shadow .14s;
    }
    .bb-search input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent); }
    nav#tabs { display: flex; flex-direction: column; gap: 2px; padding: 0; border: 0; background: none; overflow: visible; }
    nav#tabs button {
      all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 10px; width: 100%;
      padding: 8px 10px; border-radius: 9px; color: var(--weak); font: 600 13px/1.2 inherit; cursor: pointer;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: background .14s, color .14s;
    }
    nav#tabs button svg { width: 17px; height: 17px; flex: none; }
    nav#tabs button:hover { background: color-mix(in srgb, var(--text) 6%, transparent); color: var(--text); }
    nav#tabs button.on { background: color-mix(in srgb, var(--accent) 15%, transparent); color: var(--accent); border: 0; }
    nav#tabs button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .bb-searching nav#tabs { opacity: .45; pointer-events: none; }

    main {
      min-height: 0; overflow-y: auto; padding: 18px 24px 28px; max-height: none; display: block;
      scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--text) 18%, transparent) transparent;
    }
    main > section, section[data-panel] { display: block; padding: 0; margin: 0 0 22px; border: 0; background: none; }
    main > section:last-child { margin-bottom: 0; }
    section[data-panel]:not(.on) { display: none; }
    .bb-searching section[data-panel] { display: block; }
    .bb-group + .bb-group { margin-top: 18px; }
    h2 {
      font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em;
      color: var(--weak); margin: 0 0 8px 4px;
    }
    .bb-card {
      background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 2px 16px;
    }
    .bb-card > * + * { border-top: 1px solid color-mix(in srgb, var(--line) 80%, transparent); }
    .row, .check {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      margin: 0; padding: 12px 0; min-height: 48px; color: var(--text); font-size: 13.5px;
    }
    .row span { display: flex; align-items: center; gap: 8px; flex: none; }
    .check { cursor: pointer; }
    .check .lbl { flex: 1; min-width: 0; line-height: 1.4; }
    .check input[type=checkbox] {
      order: 2; -webkit-appearance: none; appearance: none; flex: none; margin: 0;
      width: 38px; height: 22px; border-radius: 999px;
      background: color-mix(in srgb, var(--text) 16%, var(--field)); border: 0;
      position: relative; cursor: pointer; transition: background .16s ease;
    }
    .check input[type=checkbox]::after {
      content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px;
      border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, .3);
      transition: transform .18s cubic-bezier(.3, .7, .4, 1);
    }
    .check input[type=checkbox]:checked { background: var(--accent); }
    .check input[type=checkbox]:checked::after { transform: translateX(16px); }
    .check input[type=checkbox]:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    select, input[type=text], input[type=password], input[type=number], textarea {
      background: var(--field); color: var(--text); border: 1px solid var(--line);
      border-radius: 9px; padding: 7px 10px; font: inherit; font-size: 13px; outline: none;
      transition: border-color .14s, box-shadow .14s;
    }
    select { max-width: 260px; cursor: pointer; }
    input[type=text], input[type=password] { font: 12.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; width: 230px; }
    input[type=number].num { width: 84px; text-align: right; }
    textarea { width: 100%; min-height: 110px; margin: 12px 0; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; resize: vertical; }
    select:focus, input[type=text]:focus, input[type=password]:focus, input[type=number]:focus, textarea:focus {
      border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent);
    }
    input[type=range] { accent-color: var(--accent); width: 160px; cursor: pointer; }
    input[type=color] { width: 34px; height: 26px; padding: 0; border: 1px solid var(--line); border-radius: 7px; background: none; cursor: pointer; }
    output { min-width: 2.4em; text-align: right; font-variant-numeric: tabular-nums; color: var(--weak); font-size: 12.5px; }
    .hint { color: var(--weak); font-size: 12px; line-height: 1.5; margin: 0; padding: 10px 0 12px; }
    .bb-card > .hint:first-child { padding-top: 12px; }
    code {
      font: 11.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: var(--field); padding: 1px 5px; border-radius: 5px; color: var(--text);
    }
    kbd {
      background: var(--field); border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 5px;
      padding: 0 5px; font: 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--text);
    }
    .seg { display: flex; gap: 4px; padding: 3px; border-radius: 10px; background: var(--field); border: 1px solid var(--line); margin: 12px 0; }
    .seg button { flex: 1; padding: 6px 8px; border: 0; border-radius: 7px; background: transparent; color: var(--weak); font: 600 12.5px inherit; cursor: pointer; }
    .seg button.on { background: var(--accent); color: #fff; box-shadow: none; }
    .themes { margin: 12px 0; gap: 8px; }
    .theme { border-radius: 11px; border: 2px solid var(--line); background: var(--field); }
    .theme.on { border-color: var(--accent); }
    .theme .nm { background: var(--card); color: var(--text); padding: 4px 0; }
    .lang-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 12px 0; }
    .lang-chips button {
      padding: 4px 10px; border-radius: 999px; border: 1px solid var(--line);
      background: var(--field); color: var(--weak); font: 500 12px/1.3 inherit; cursor: pointer;
      transition: background .14s, color .14s, border-color .14s;
    }
    .lang-chips button:hover { color: var(--text); border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); }
    .lang-chips button.on {
      background: color-mix(in srgb, var(--accent) 18%, transparent);
      border-color: var(--accent); color: var(--accent); font-weight: 600;
    }
    .btn {
      all: unset; box-sizing: border-box; display: block; text-align: center; margin: 12px 0; padding: 8px 14px; border-radius: 9px;
      border: 1px solid var(--line); background: var(--field); color: var(--text); font: 600 12.5px/1.3 inherit; cursor: pointer;
    }
    .btn:hover { border-color: var(--accent); }
    .link { all: unset; color: var(--accent); font: 600 12.5px/1.3 inherit; cursor: pointer; padding: 4px 6px; border-radius: 6px; }
    .link:hover { background: color-mix(in srgb, var(--accent) 12%, transparent); }
    .link.danger { color: #f87171; }
    .link.danger:hover { background: rgba(248, 113, 113, .12); }
    .split { display: flex; justify-content: flex-start; align-items: center; gap: 8px; padding: 10px 0; }
    .bb-empty { color: var(--weak); text-align: center; padding: 40px 0; }
    .bb-hide { display: none !important; }

    @media (max-width: 700px) {
      .bb-body { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
      .bb-side { border-right: 0; border-bottom: 1px solid var(--line); padding: 10px; }
      nav#tabs { flex-direction: row; overflow-x: auto; }
      nav#tabs button { width: auto; }
      main { padding: 14px 14px 20px; }
      input[type=text], input[type=password] { width: 160px; }
    }
  `;

  // ---- layout: every site's form (popup.html: <header>, optional <nav id="tabs">, <main> of <section>s with <h2> groups)
  // becomes header | sidebar (search + sections) | content, each <h2> and the rows after it one card. Sites with tabs
  // (Reddit) keep them (their popup.js switches the sections); the others get one sidebar entry per section that
  // scrolls to it, and follows the scroll.
  const ICON = {
    video: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="m16 10.5 5-3v9l-5-3"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 16-5-5-9.5 9.5"/>',
    download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
    feed: '<rect x="4" y="4" width="16" height="6.5" rx="2"/><rect x="4" y="13.5" width="16" height="6.5" rx="2"/>',
    look: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>',
    filter: '<path d="M4 5h16l-6 7.5V19l-4 1.5v-8z"/>',
    fast: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
    page: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 9h17M7 6.5h.01M10 6.5h.01"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'
  };
  const ICON_BY = [[/video|sound/, 'video'], [/image|lightbox|photo|media/, 'image'], [/download/, 'download'], [/fast/, 'fast'],
    [/look|theme|appearance/, 'look'], [/filter|nsfw/, 'filter'], [/page/, 'page'], [/post|feed|tweet|caption|viewer/, 'feed']];
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const iconFor = label => { const l = label.toLowerCase(); const hit = ICON_BY.find(([re]) => re.test(l)); return ICON[hit ? hit[1] : 'gear']; };

  function layout(root) {
    const main = root.querySelector('main');
    if (!main) return;
    const sections = [...main.children].filter(n => n.tagName === 'SECTION');
    for (const sec of sections) {
      let card = null;
      const start = h2 => {
        const g = document.createElement('div');
        g.className = 'bb-group';
        if (h2) g.append(h2);
        card = document.createElement('div');
        card.className = 'bb-card';
        g.append(card);
        sec.append(g);
      };
      for (const n of [...sec.childNodes]) {
        if (n.nodeType !== 1) { if (!n.textContent.trim()) n.remove(); else { if (!card) start(null); card.append(n); } continue; }
        if (n.tagName === 'H2') { start(n); continue; }
        if (!card) start(null);
        card.append(n);
      }
    }

    let nav = root.querySelector('nav#tabs');
    const tabbed = !!nav;
    if (tabbed) {
      for (const b of nav.querySelectorAll('button')) {
        b.insertAdjacentHTML('afterbegin', svg(iconFor(b.textContent)));
        b.addEventListener('click', () => { main.scrollTop = 0; });
      }
    } else {
      nav = document.createElement('nav');
      nav.id = 'tabs';
      sections.forEach((sec, i) => {
        const h2 = sec.querySelector('h2');
        const label = (h2 && h2.textContent.trim()) || 'Settings';
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = svg(iconFor(label));
        b.append(label);
        if (!i) b.classList.add('on');
        b.addEventListener('click', () => main.scrollTo({ top: Math.max(0, sec.offsetTop - 18), behavior: 'smooth' }));
        nav.append(b);
      });
      // follow the scroll: the last section whose top has passed (the last one at the bottom)
      const btns = [...nav.children];
      main.addEventListener('scroll', () => {
        let at = 0;
        if (main.scrollTop + main.clientHeight >= main.scrollHeight - 4) at = sections.length - 1;
        else sections.forEach((s, i) => { if (s.offsetTop - 40 <= main.scrollTop) at = i; });
        btns.forEach((b, i) => b.classList.toggle('on', i === at));
      }, { passive: true });
    }

    const side = document.createElement('aside');
    side.className = 'bb-side';
    const search = document.createElement('label');
    search.className = 'bb-search';
    search.innerHTML = svg(ICON.search) + '<input type="search" placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck="false">';
    side.append(search, nav);
    const body = document.createElement('div');
    body.className = 'bb-body';
    main.before(body);
    body.append(side, main);
    main.style.position = 'relative';

    const empty = document.createElement('p');
    empty.className = 'bb-empty bb-hide';
    empty.textContent = 'No setting matches.';
    main.append(empty);
    const panel = root.querySelector('.panel');
    const input = search.querySelector('input');
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      panel.classList.toggle('bb-searching', !!q);
      let any = false;
      for (const g of main.querySelectorAll('.bb-group')) {
        const h2 = g.querySelector('h2');
        const gHit = !!q && !!h2 && h2.textContent.toLowerCase().includes(q);
        let n = 0;
        for (const it of g.querySelectorAll('.bb-card > *')) {
          const show = !q || gHit || it.textContent.toLowerCase().includes(q);
          it.classList.toggle('bb-hide', !show);
          if (show) n++;
        }
        g.classList.toggle('bb-hide', !!q && !n);
        if (n) any = true;
      }
      for (const sec of sections) sec.classList.toggle('bb-hide', !!q && !sec.querySelector('.bb-group:not(.bb-hide)'));
      empty.classList.toggle('bb-hide', !q || any);
      if (q) main.scrollTop = 0;
    });
  }

  function toggle() {
    if (host) {
      if (obs) { obs.disconnect(); obs = null; }
      host.remove(); host = null; removeEventListener('keydown', onKey, true);
      onToggle?.(false);
      return;
    }
    host = document.createElement('div');
    host.className = cls;
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483600;background:rgba(8,10,16,.58);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${css}\n${MODERN_CSS}</style><div class="panel"><div>${html}</div></div>`;
    // wrap label text/inline <kbd> inside .check in one span so flex keeps natural inline flow + toggle on the right
    for (const label of root.querySelectorAll('label.check')) {
      const inp = label.querySelector('input[type=checkbox]');
      if (!inp) continue;
      const span = document.createElement('span');
      span.className = 'lbl';
      for (const n of [...label.childNodes]) if (n !== inp) span.append(n);
      label.append(span);
    }
    const x = document.createElement('button');
    x.className = 'x'; x.title = 'Close (Esc)'; x.setAttribute('aria-label', 'Close'); x.textContent = '✕'; x.onclick = toggle;
    root.querySelector('header').append(x);
    layout(root);
    host.addEventListener('click', e => { if (e.composedPath()[0] === host) toggle(); });   // clicks inside the shadow root also report target === host
    // keep the site's own key handlers (shortcuts) away from the form's text fields
    ['keydown', 'keyup', 'keypress'].forEach(t => host.addEventListener(t, e => e.stopPropagation()));
    document.documentElement.append(host);
    syncTheme(host);
    const fastHost = document.querySelector('xbb-fast, pin-fast');
    if (fastHost) {
      obs = new MutationObserver(() => host && syncTheme(host));
      obs.observe(fastHost, { attributes: true, attributeFilter: ['style', 'data-theme', 'data-bb-theme'] });
    }
    addEventListener('keydown', onKey, true);
    mount(root, toggle);
    for (const b of root.querySelectorAll('[data-bb-zone]')) b.addEventListener('click', () => { toggle(); bbZone.edit(); });
    onToggle?.(true);
  }
  return toggle;
};
