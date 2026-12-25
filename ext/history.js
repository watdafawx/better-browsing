/* "Clear visited for this site" (opened by the settings panel, ?site=x). Purple links are the browser's history, so
   this deletes that site's entries from it. An extension page because `history` is an optional permission and the
   browser only grants it on a click in the extension's own page. Says what it will delete before it does. */
(() => {
  const api = typeof browser !== 'undefined' && browser.runtime ? browser : chrome;
  const SITES = {
    reddit: ['Reddit', ['reddit.com', 'redd.it']], instagram: ['Instagram', ['instagram.com']],
    x: ['X', ['x.com', 'twitter.com']], pinterest: ['Pinterest', ['pinterest.com']]
  };
  const $ = id => document.getElementById(id);
  const site = SITES[new URLSearchParams(location.search).get('site')];
  const say = t => { $('msg').textContent = t; };
  const go = $('go');
  const offer = (label, fn) => { go.textContent = label; go.hidden = false; go.disabled = false; go.onclick = fn; };
  $('close').onclick = () => window.close();
  if (!site) { say('Unknown site.'); return; }
  const [label, hosts] = site;
  $('ver').textContent = label + ' (' + hosts.join(', ') + ')';
  const ours = url => {
    try { const h = new URL(url).hostname; return hosts.some(d => h === d || h.endsWith('.' + d)); } catch { return false; }
  };
  const find = async () => {
    const urls = new Set();
    for (const text of hosts) {
      for (const e of await api.history.search({ text, startTime: 0, maxResults: 1000000 })) if (ours(e.url)) urls.add(e.url);
    }
    return [...urls];
  };
  async function review() {
    const urls = await find();
    if (!urls.length) { go.hidden = true; say('No ' + label + ' pages in your browser history.'); return; }
    const n = urls.length + (urls.length === 1 ? ' page' : ' pages');
    say(n + ' of ' + label + ' will be deleted from your browser history, so their links stop looking visited. The address bar stops suggesting them too. This cannot be undone.');
    offer('Delete ' + n, async () => {
      go.disabled = true;
      say('Deleting…');
      for (let i = 0; i < urls.length; i += 50) await Promise.all(urls.slice(i, i + 50).map(url => api.history.deleteUrl({ url })));
      go.hidden = true;
      say('Deleted ' + n + ' of ' + label + ' from your history.');
    });
  }
  const fail = e => say('Failed: ' + (e && e.message || e));
  (async () => {
    if (await api.permissions.contains({ permissions: ['history'] })) return review();
    say('The browser has to allow Better Browsing to use your history first. Nothing is deleted yet.');
    offer('Allow history access', () => {
      // request() must be the first thing the click does, or the browser refuses it
      api.permissions.request({ permissions: ['history'] }).then(ok => ok ? review() : say('Not allowed. Nothing was deleted.')).catch(fail);
    });
  })().catch(fail);
})();
