// Runs the tests: builds every bundle, checks their headers, runs each site's test against that site's own
// script in Chromium and again in Firefox, the double-install test in both, and the X test once more against the
// combined script. The Reddit and Instagram tests run their first part in Chromium either way and only their
// second part in BROWSER.
//
// Jobs run in parallel (--jobs=N, default 4) after the build. Firefox jobs run one at a time: the Firefox CPU
// guard (test/lib/cpu.ps1) sums the CPU of every Playwright Firefox, so two at once would skew it.
//
//   npm run test:all                          everything
//   npm run test:all -- --site=reddit         one site (+ build, headers, double install, the combined script)
//   npm run test:all -- --changed[=<ref>]     only what the changed files can affect (default: uncommitted
//                                             changes, tracked and new; <ref> e.g. HEAD~1 or origin/main)
//   npm run test:all -- --browser=chromium    skip the Firefox runs (combines with the others)
//   npm run test:all -- --jobs=1              one at a time
//   npm run test:all -- --list                print what would run, run nothing
import { spawn, spawnSync, execFileSync } from 'child_process';

const opts = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--(site|changed|browser|jobs|list)(?:=(.+))?$/);
  if (!m) usage(`unknown option ${a}`);
  return [m[1], m[2] ?? true];
}));
function usage(why) {
  console.error(`${why}\nUsage: npm run test:all -- [--site=reddit|instagram|x|pinterest | --changed[=<ref>]] [--browser=chromium|firefox] [--jobs=N] [--list]`);
  process.exit(1);
}
const SITES = ['reddit', 'instagram', 'x', 'pinterest'];
if (opts.site && !SITES.includes(opts.site)) usage(`unknown site ${opts.site}`);
if (opts.site && opts.changed) usage('--site and --changed do not mix');
if (opts.browser && !['chromium', 'firefox'].includes(opts.browser)) usage(`unknown browser ${opts.browser}`);
const jobs = Math.max(1, parseInt(opts.jobs, 10) || 4);

// Every job: [name, test file, env]. site = the part it covers (null: the bundles as a whole); panel = the
// site's main test, the one that opens the settings panel.
const job = (name, file, env = {}, extra = {}) => {
  const browser = env.BROWSER === 'firefox' ? 'firefox' : 'chromium';
  const site = name.match(/^(Reddit|Instagram|X|Pinterest),/)?.[1].toLowerCase() ?? null;
  return { name, file, env, browser, site, panel: false, ...extra };
};
const both = (name, file, extra = {}) => [
  job(`${name}, Chromium`.replace(/^(\w+), (.+), Chromium$/, '$1, Chromium, $2'), file, {}, extra),
  job(`${name}, Firefox`.replace(/^(\w+), (.+), Firefox$/, '$1, Firefox, $2'), file, { BROWSER: 'firefox' }, extra),
];
const all = [
  job('headers', 'test/headers.mjs'),
  ...both('video pause zone', 'test/zone.mjs'),
  ...both('double install', 'test/double-install.mjs'),
  job('X, Chromium, combined script', 'test/x-offline.mjs', { US_FILE: 'dist/better-browsing.user.js' }, { combined: true }),
  ...both('X', 'test/x-offline.mjs', { panel: true }),
  ...both('X, Fast UI API', 'test/x-api-offline.mjs'),
  ...both('X, Fast UI Home', 'test/x-fast-home-offline.mjs'),
  ...both('X, Fast UI overlays', 'test/x-fast-overlay-offline.mjs'),
  ...both('X, Fast UI views (M4)', 'test/x-fast-m4-offline.mjs'),
  ...both('Reddit', 'test/offline.mjs', { panel: true }),
  ...both('Reddit, Fast UI API', 'test/reddit-fast-api-offline.mjs'),
  ...both('Reddit, Fast UI', 'test/reddit-fast-offline.mjs'),
  ...both('Instagram', 'test/instagram-offline.mjs', { panel: true }),
  ...both('Pinterest', 'test/pinterest-offline.mjs', { panel: true }),
  ...both('Pinterest, Fast UI', 'test/pinterest-fast-offline.mjs'),
  ...both('Pinterest, Fast UI M2', 'test/pinterest-fast-m2-offline.mjs'),
];
const combinedMemo = {};
const combinedRun = site => combinedMemo[site] ??= site === 'x' ? all.find(j => j.combined)
  : job(`${site[0].toUpperCase() + site.slice(1)}, Chromium, combined script`,
    site === 'reddit' ? 'test/offline.mjs' : `test/${site}-offline.mjs`, { US_FILE: 'dist/better-browsing.user.js' }, { combined: true });
const shared = j => !j.site;   // headers, double install

let selected, why = 'everything';
if (opts.site) {
  selected = all.filter(j => shared(j) || (j.site === opts.site && !j.combined));
  selected.push(combinedRun(opts.site));
  why = `site ${opts.site}`;
} else if (opts.changed) {
  const ref = opts.changed === true ? 'HEAD' : opts.changed;
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).split('\n').filter(Boolean);
  const files = [...new Set([...git('diff', '--name-only', ref), ...git('ls-files', '--others', '--exclude-standard')])];
  const pick = new Set(), add = js => js.forEach(j => pick.add(j));
  const siteOf = f => f.startsWith('src/') || f === 'manifest.base.json' ? 'reddit'
    : SITES.find(s => s !== 'reddit' && f.startsWith(s + '/')) ?? null;
  const reasons = [];
  let everything = false;
  for (const f of files) {
    const site = siteOf(f);
    if (/^(docs\/|ext\/|dist\/|\.github\/|\.claude\/|reddit-better-browsing-)|\.md$/i.test(f)) continue;   // not in a userscript
    if (f === 'package.json') { add(all.filter(j => j.name === 'headers')); continue; }
    if (f === 'userscript/panel.js') { add(all.filter(j => j.panel && j.browser === 'chromium')); reasons.push(f); continue; }
    if (f === 'userscript/themes.js') { add(all.filter(j => j.site === 'x' || j.site === 'pinterest')); reasons.push(f); continue; }
    if (site && (/\/popup\//.test(f) || /manifest\.base\.json$/.test(f))) {
      add(all.filter(j => j.name === 'headers' || (j.site === site && j.panel && j.browser === 'chromium')));
      reasons.push(f); continue;
    }
    if (site) { add(all.filter(j => j.site === site && !j.combined)); add([combinedRun(site)]); reasons.push(f); continue; }
    if (f === 'test/lib/reddit-fixtures.mjs') { add(all.filter(j => j.site === 'reddit')); reasons.push(f); continue; }
    if (/^test\/[^/]+\.mjs$/.test(f) && f !== 'test/all.mjs') {
      const hit = all.filter(j => j.file === f);
      if (hit.length || /^test\/ext-/.test(f)) { add(hit); reasons.push(f); continue; }
    }
    everything = true; reasons.push(f + ' (shared: runs everything)');   // build scripts, userscript/*, test/lib, ...
  }
  selected = everything ? all : all.filter(j => pick.has(j)).concat([...pick].filter(j => !all.includes(j)));
  why = files.length ? `changed since ${ref}: ${reasons.join(', ') || 'nothing a userscript test covers'}` : `nothing changed since ${ref}`;
} else selected = all;
if (opts.browser) selected = selected.filter(j => j.browser === opts.browser || shared(j) && j.name === 'headers');

console.log(`tests: ${why}\n${selected.length} run(s), ${jobs} at a time (Firefox one at a time)\n`);
if (opts.list) { for (const j of selected) console.log('  ' + j.name); process.exit(0); }

const t0 = Date.now();
const b = spawnSync('node', ['build.js'], { encoding: 'utf8' });
if (b.status !== 0) { console.log('FAIL  build\n' + (b.stdout + b.stderr).split('\n').slice(-15).join('\n')); process.exit(1); }
console.log(`ok    build (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

const run = j => new Promise(resolve => {
  const start = Date.now();
  const p = spawn('node', [j.file], { env: { ...process.env, ...j.env } });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', status => {
    const pass = (out.match(/^PASS/gm) || []).length, fail = out.split('\n').filter(l => /^FAIL/.test(l));
    const ok = status === 0 && !fail.length;
    console.log(`${ok ? 'ok  ' : 'FAIL'}  ${j.name}: ${pass} passed, ${fail.length} failed (${((Date.now() - start) / 1000).toFixed(0)} s)`);
    for (const l of fail) console.log('      ' + l.slice(0, 300));
    if (!ok && !fail.length) console.log(out.split('\n').slice(-15).join('\n'));
    resolve(ok);
  });
});

// Longest first so the slow Firefox lane starts early; a Firefox job waits while another one runs.
const queue = [...selected].sort((a, b) => (b.browser === 'firefox') - (a.browser === 'firefox'));
let bad = 0, firefoxBusy = false;
await new Promise(done => {
  let running = 0;
  const next = () => {
    if (!queue.length && !running) return done();
    while (running < jobs) {
      const i = queue.findIndex(j => j.browser !== 'firefox' || !firefoxBusy);
      if (i < 0) break;
      const j = queue.splice(i, 1)[0];
      running++;
      if (j.browser === 'firefox') firefoxBusy = true;
      run(j).then(ok => {
        if (!ok) bad++;
        if (j.browser === 'firefox') firefoxBusy = false;
        running--; next();
      });
    }
  };
  next();
});
console.log(`\n${bad ? `${bad} run(s) failed` : 'all runs passed'} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(bad ? 1 : 0);
