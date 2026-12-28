/* X Better Browsing: shared defaults (loaded by content scripts and the popup) */
var XBB = globalThis.XBB || (globalThis.XBB = {});

XBB.DEFAULTS = {
  // Video
  videoMode: 'volume',        // volume (autoplay with sound) | muted | off (no autoplay) | default (X decides, no changes)
  videoVolume: 40,            // 0-100
  nativeControls: true,       // browser controls on every tweet video; hides X's own overlay
  videoOneAtATime: true,      // only one video plays: the one you started, else the one most in view
  videoPauseOffscreen: true,
  videoZone: null,            // {top, bottom}: percent of the screen where videos count as out of view (userscript/zone.js)
  videoPauseOnHide: true,     // pause when the tab is hidden or the window loses focus
  videoLoop: false,
  downloadGifsAsGif: true,    // convert X's looping MP4 GIFs to real .gif files on download

  // Tweets
  quickRetweet: true,         // Retweet / Undo repost skips the menu (Shift+click shows it, e.g. for Quote)
  likeRetweet: true,          // button that likes and retweets in one click
  embedLink: true,            // link button: copy a tweet link that Discord shows as an embed
  embedHost: 'vxtwitter.com',  // embed-fixer domain used in that link (fix.kyuubi.dev and others in the popup); the fox button is always fix.kyuubi.dev
  foxLink: true,               // fox button: copy a fix.kyuubi.dev link (with an upload key, the post is uploaded there too)
  embedHostV: 3,               // 3: fix.kyuubi.dev has its own fox button, so a stored fix.kyuubi.dev went back to vxtwitter.com once

  // Fast UI (opt-in, beta): our own light Home timeline over X's hidden app (x/FAST-UI-PLAN.md)
  fastUi: false,
  fastUiTheme: 'auto',        // auto (follows X's own theme) | black (Lights Out) | dim | light | a bbThemes id (hopper-dark, tokyo-night, … or custom-<name>)
  fastUiNativeButton: true,   // "Native X" button in the Fast UI top bar (Alt+Shift+X works either way)
  fastUiKeys: true,           // Fast UI keyboard shortcuts (j/k/o/m/l/t/b/c, /, .) and Alt+Shift+X (Fast UI <-> X's own page)
  fastUiShowSensitive: false, // show sensitive media in Fast UI without the blur overlay
  fastSeenTab: false,         // Home: posts you have had on screen move to a "Seen" tab; For you skips them

  // Page
  lighterPage: true,          // no backdrop blur
  settingsGear: true          // settings entry in X's left sidebar (Alt+W works either way)
};

XBB.mergeSettings = stored => {
  const s = Object.assign({}, XBB.DEFAULTS, stored || {});
  // once: fix.kyuubi.dev was the default for a while; it has its own fox button now, so the link button goes back to the old default
  if (stored && !(stored.embedHostV >= 3)) { if (stored.embedHost === 'fix.kyuubi.dev') s.embedHost = XBB.DEFAULTS.embedHost; s.embedHostV = 3; }
  return s;
};

XBB.loadSettings = async function () {
  const sync = await XBB.api?.storage?.sync.get('settings').catch(() => ({}));
  return XBB.mergeSettings(sync?.settings);
};
