/* X Better Browsing: shared defaults (loaded by content scripts and the popup) */
var XBB = globalThis.XBB || (globalThis.XBB = {});

XBB.DEFAULTS = {
  // Video
  videoMode: 'volume',        // volume (autoplay with sound) | muted | off (no autoplay) | default (X decides, no changes)
  videoVolume: 40,            // 0-100
  nativeControls: true,       // browser controls on every tweet video; hides X's own overlay
  videoOneAtATime: true,      // only one video plays: the one you started, else the one most in view
  videoPauseOffscreen: true,
  videoPauseOnHide: true,     // pause when the tab is hidden or the window loses focus
  videoLoop: false,

  // Tweets
  quickRetweet: true,         // Retweet / Undo repost skips the menu (Shift+click shows it, e.g. for Quote)
  likeRetweet: true,          // button that likes and retweets in one click
  embedLink: true,            // link button: copy a tweet link that Discord shows as an embed
  embedHost: 'fix.kyuubi.dev', // embed-fixer domain used in that link (the user's own fixer; vxtwitter.com and others in the popup)
  embedHostV: 2,               // 2: a stored embedHost still on the old default (vxtwitter.com) moved to fix.kyuubi.dev once

  // Fast UI (opt-in, beta): our own light Home timeline over X's hidden app (x/FAST-UI-PLAN.md)
  fastUi: false,
  fastUiTheme: 'auto',        // auto (follows X's own theme) | black (Lights Out) | dim | light | a bbThemes id (hopper-dark, tokyo-night, … or custom-<name>)
  fastUiNativeButton: true,   // "Native X" button in the Fast UI top bar (Alt+Shift+X works either way)
  fastUiKeys: true,           // Fast UI keyboard shortcuts (j/k/o/m/l/t/b/c, /, .) and Alt+Shift+X (Fast UI <-> X's own page)
  fastUiShowSensitive: false, // show sensitive media in Fast UI without the blur overlay

  // Page
  lighterPage: true,          // no backdrop blur
  settingsGear: true          // settings entry in X's left sidebar (Alt+W works either way)
};

XBB.mergeSettings = stored => {
  const s = Object.assign({}, XBB.DEFAULTS, stored || {});
  // once: settings saved earlier hold the old default embed domain; a domain picked by hand stays
  if (stored && !(stored.embedHostV >= 2)) { if (stored.embedHost === 'vxtwitter.com') s.embedHost = XBB.DEFAULTS.embedHost; s.embedHostV = 2; }
  return s;
};

XBB.loadSettings = async function () {
  const sync = await XBB.api?.storage?.sync.get('settings').catch(() => ({}));
  return XBB.mergeSettings(sync?.settings);
};
