/* Settings form: every [data-key] input maps to one key of storage.sync `settings`.
   Mounted by the userscript's settings panel (userscript/panel.js) on its shadow root. */
XBB.mountSettings = async function (root) {
  // the Fast UI theme list is the shared registry (userscript/themes.js), imported themes included
  if (typeof bbThemes !== 'undefined') bbThemes.fillSelect(root.querySelector('select[data-key="fastUiTheme"]'));
  const inputs = [...root.querySelectorAll('[data-key]')];
  const s = await XBB.loadSettings();

  for (const el of inputs) {
    const v = s[el.dataset.key];
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = el.value;
  }

  let t = 0;
  const saved = root.querySelector('#saved');
  async function save(key, value) {
    // read-modify-write so we never clobber keys changed elsewhere
    const cur = (await XBB.api.storage.sync.get('settings')).settings || {};
    cur[key] = value;
    await XBB.api.storage.sync.set({ settings: cur });
    if (saved) { saved.classList.add('on'); clearTimeout(t); t = setTimeout(() => saved.classList.remove('on'), 900); }
  }
  for (const el of inputs) el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
    const v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = el.value;
    save(el.dataset.key, v);
  });
  // extension only: the fix.kyuubi.dev upload key (kept by the extension, never in this page's storage) and clearing visited links
  const er = root.querySelector('#extRows');
  if (er && XBB.ext && XBB.ext.extRows) er.replaceWith(...XBB.ext.extRows()); else if (er) er.remove();
};
