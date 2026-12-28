// Offline test of the video pause zone (userscript/zone.js) on all four sites: each site's own bundle on a mock page
// with real clips. No zone = as before; a zone = only the video whose middle is inside it plays, the next one takes
// over as you scroll, and the editor drags, saves and cancels. Run: npm run test:zone (BROWSER=firefox).
import { chromium, firefox } from 'playwright';
import path from 'path'; import fs from 'fs';

const CLIP = fs.readFileSync(path.resolve('test/fixtures/clip.webm'));
const name = process.env.BROWSER === 'firefox' ? 'firefox' : 'chromium';
const browser = await (name === 'firefox' ? firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } }) : chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }));
let failed = 0;
const check = (what, ok, info) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + JSON.stringify(info)}`); };

const SITES = {
  reddit: { url: 'https://www.reddit.com/r/test/', key: 'rbe-userscript-storage', nested: true, open: 'RBE.openSettingsInPage()', panel: '.rbe-us-settings', tab: 'video' },
  instagram: { url: 'https://www.instagram.com/', key: 'igb-userscript-settings', open: 'IGB.openSettings()', panel: '.igb-settings' },
  x: { url: 'https://x.com/home', key: 'xbb-userscript-settings', open: 'XBB.openSettings()', panel: '.xbb-settings' },
  pinterest: { url: 'https://www.pinterest.com/', key: 'pin-userscript-settings', open: 'PIN.openSettings()', panel: '.pin-settings' }
};
// Three videos, 1000 px apart, in a 900 px window: at scroll 0 the first is at 100..400 (middle 250, 28%)
const video = (i, site) => `<article style="position:absolute;left:200px;top:${100 + i * 1000}px"><div data-testid="videoPlayer"><div><video id="v${i}" data-test-id="web-video-player" muted playsinline ${site === 'x' ? '' : 'loop autoplay'} src="/clip.webm" style="width:400px;height:300px;display:block"></video></div></div></article>`;
const PAGE = site => `<!doctype html><html><head><title>zone</title></head><body style="margin:0;height:4000px">${[0, 1, 2].map(i => video(i, site)).join('')}</body></html>`;

for (const [site, s] of Object.entries(SITES)) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.route('**/*', route => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/clip.webm') return route.fulfill({ status: 200, contentType: 'video/webm', body: CLIP });
    return route.fulfill(route.request().resourceType() === 'document' ? { status: 200, contentType: 'text/html', body: PAGE(site) } : { status: 404, body: '' });
  });
  await ctx.addInitScript({ path: path.resolve(`dist/better-browsing-${site}.user.js`) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(s.url);
  const wait = () => page.waitForTimeout(1200);
  const playing = () => page.evaluate(() => [...document.querySelectorAll('video')].filter(v => !v.paused).map(v => v.id));
  const scroll = async y => { await page.evaluate(y => scrollTo(0, y), y); await wait(); };
  const stored = () => page.evaluate(([k, n]) => { const a = JSON.parse(localStorage.getItem(k) || '{}'); return ((n ? a.sync : a) || {}).settings?.videoZone; }, [s.key, !!s.nested]);
  await page.mouse.click(1100, 50);
  await wait();
  check(`${site}: no zone, the video on screen plays`, (await playing()).join() === 'v0', await playing());

  // open the editor from the settings panel
  await page.evaluate(s.open);
  if (s.tab) await page.locator(`${s.panel} #tabs button[data-tab="${s.tab}"]`).click();
  await page.locator(`${s.panel} [data-bb-zone]`).click();
  await wait();
  check(`${site}: the panel's button closes it and shows the zone lines`, await page.locator('bb-zone .line').count() === 2 && await page.locator(s.panel).count() === 0, await page.locator('bb-zone').count());
  const drag = async (which, y) => {
    const b = await page.locator(`bb-zone .line.${which}`).boundingBox();
    await page.mouse.move(100, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(100, y, { steps: 5 }); await page.mouse.up();
    await wait();
  };
  await drag('top', 360);      // 40%: the first video's middle (250) is above it
  check(`${site}: dragging the top line past the video pauses it`, (await playing()).length === 0, await playing());
  const tags = await page.locator('bb-zone .box span').allTextContents();
  check(`${site}: the editor marks the video`, tags.some(t => /out of zone · paused/.test(t)), tags);
  await drag('bottom', 720);   // zone = 40%..80% = 360..720
  await scroll(800);           // second video at 300..600, middle 450
  check(`${site}: scrolled into the zone, the next video plays`, (await playing()).join() === 'v1', await playing());
  await scroll(1100);          // its middle at 150: above the zone, though still on screen
  check(`${site}: above the line it pauses while still on screen`, (await playing()).length === 0, await playing());
  await scroll(800);
  check(`${site}: back in the zone it plays again`, (await playing()).join() === 'v1', await playing());
  await page.locator('bb-zone button.save').click();
  await wait();
  const z = await stored();
  check(`${site}: Save closes the editor and stores the zone`, await page.locator('bb-zone').count() === 0 && Math.abs(z?.top - 40) <= 1 && Math.abs(z?.bottom - 20) <= 1, z);
  await scroll(1100);
  check(`${site}: the saved zone applies with the editor closed`, (await playing()).length === 0, await playing());
  await page.reload();
  await page.mouse.click(1100, 50);
  await scroll(800);
  check(`${site}: after a reload the zone is still on`, (await playing()).join() === 'v1', await playing());
  await scroll(0);             // first video's middle 250: above 40%
  check(`${site}: after a reload a video above the zone stays paused`, (await playing()).length === 0, await playing());

  // Cancel restores the saved zone; "Full screen" + Save removes it
  await page.evaluate(s.open);
  if (s.tab) await page.locator(`${s.panel} #tabs button[data-tab="${s.tab}"]`).click();
  await page.locator(`${s.panel} [data-bb-zone]`).click();
  await page.locator('bb-zone button', { hasText: 'Full screen' }).click();
  await wait();
  await page.keyboard.press('Escape');
  await wait();
  check(`${site}: Esc drops the unsaved change`, (await stored())?.top > 0 && (await playing()).length === 0, await playing());
  check(`${site}: no page errors`, errors.length === 0, errors);
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed', `(${name})`);
process.exit(failed ? 1 : 0);
