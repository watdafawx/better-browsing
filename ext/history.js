/* Opened by the settings panel the first time it needs history: `history` is an optional permission and the browser
   only grants it on a click in the extension's own page. This page only asks; counting and deleting stay in the
   settings panel (ext/bridge.js) and the worker. It closes itself once access is allowed. */
(() => {
  const api = typeof browser !== 'undefined' && browser.runtime ? browser : chrome;
  const say = t => { document.getElementById('msg').textContent = t; };
  const go = document.getElementById('go');
  const close = async () => { const t = await api.tabs.getCurrent(); if (t) await api.tabs.remove(t.id); };
  const fail = e => say('Failed: ' + (e && e.message || e));
  document.getElementById('close').onclick = () => close().catch(fail);
  say('The browser has to allow Better Browsing to use your history. This is asked once. Nothing is deleted here: you confirm that in the settings.');
  go.textContent = 'Allow history access';
  go.hidden = false;
  go.onclick = () => {
    // request() must be the first thing the click does, or the browser refuses it
    api.permissions.request({ permissions: ['history'] }).then(ok => ok ? close() : say('Not allowed. Nothing was changed.')).catch(fail);
  };
})();
