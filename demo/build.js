// Builds the hosted demo: the original front end plus a service worker that runs
// this repo's real server code in the browser. Output is plain static files that
// any static host (GitHub Pages, Netlify, S3…) can serve under /<app>/.
//
//   node demo/build.js [outputDir]      (default: demo-dist/<app>)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const APP = pkg.name; // "collabxx" or "finora"
const BASE = `/${APP}`;
const { login, password, name, color } = pkg.demo;
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'demo-dist', APP));
const shim = (f) => path.join(__dirname, 'shims', f);

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });

  // 2. the original front end
  const pub = path.join(ROOT, 'public');
  for (const f of fs.readdirSync(path.join(pub, 'assets'))) fs.copyFileSync(path.join(pub, 'assets', f), path.join(OUT, 'assets', f));
  let html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  const entry = /<script type="module" crossorigin src="\/assets\/([^"]+\.js)"><\/script>/.exec(html);
  if (!entry) throw new Error('entry script not found in public/index.html');
  html = html
    .replace(entry[0], '')
    .replace(/<link rel="icon"[^>]*>\s*/, `<link rel="icon" type="image/png" href="${BASE}/icon.png" />
    <link rel="apple-touch-icon" href="${BASE}/icon.png" />
    <link rel="manifest" href="${BASE}/manifest.webmanifest" />
    <meta name="theme-color" content="${color}" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="${name}" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    `)
    .replace(/href="\/assets\//g, `href="${BASE}/assets/`)
    .replace('</head>', `  <style>
      #demo-status{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:500 15px system-ui,sans-serif;color:#94a3b8;background:#0b1120}
      #demo-badge{position:fixed;top:10px;left:50%;transform:translateX(-50%);white-space:nowrap;z-index:2147483647;max-width:calc(100vw - 24px);padding:7px 12px;border-radius:999px;background:rgba(15,23,42,.92);border:1px solid rgba(148,163,184,.25);color:#cbd5e1;font:12px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);backdrop-filter:blur(6px)}
      #demo-badge b{color:#fff}#demo-badge code{color:#93c5fd;font:12px ui-monospace,monospace}#demo-badge a{color:#93c5fd;text-decoration:none}#demo-badge a:hover{text-decoration:underline}
      #ios-hint{position:fixed;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:2147483646;display:flex;align-items:center;gap:12px;padding:12px 12px 12px 14px;border-radius:16px;background:rgba(15,23,42,.97);border:1px solid rgba(96,165,250,.35);color:#cbd5e1;font:13px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.5);animation:ioshint .35s ease-out}
      #ios-hint img{flex:none;border-radius:11px}#ios-hint div{flex:1;min-width:0}#ios-hint div>b{display:block;color:#fff;font-size:14px;margin-bottom:2px}#ios-hint span b{color:#fff}
      #ios-hint button{flex:none;align-self:flex-start;width:28px;height:28px;border:0;border-radius:50%;background:rgba(148,163,184,.15);color:#cbd5e1;font-size:13px;cursor:pointer}
      @media (max-width:640px){#demo-badge{white-space:normal;width:calc(100vw - 24px);text-align:center;border-radius:14px;font-size:11px;padding:6px 10px}#demo-badge code{font-size:11px}}
      @keyframes ioshint{from{transform:translateY(20px);opacity:0}to{transform:none;opacity:1}}
    </style>
  </head>`)
    .replace('</body>', `  <div id="demo-status">Loading…</div>
${fs.existsSync(path.join(__dirname, 'demo-io.js')) ? `    <script src="${BASE}/demo-io.js"></script>\n` : ''}    <script src="${BASE}/boot.js"></script>
  </body>`);
  fs.writeFileSync(path.join(OUT, 'index.html'), html);

  // 3. start-up script (and the socket stand-in, if this app uses real time)
  const fill = (s) => s.replace(/\{\{BASE\}\}/g, BASE).replace(/\{\{APP\}\}/g, APP).replace(/\{\{ENTRY\}\}/g, entry[1]).replace(/\{\{LOGIN\}\}/g, login).replace(/\{\{PASSWORD\}\}/g, password).replace(/\{\{NAME\}\}/g, name);
  fs.writeFileSync(path.join(OUT, 'boot.js'), fill(fs.readFileSync(path.join(__dirname, 'boot.js'), 'utf8')));
  if (fs.existsSync(path.join(__dirname, 'demo-io.js'))) fs.copyFileSync(path.join(__dirname, 'demo-io.js'), path.join(OUT, 'demo-io.js'));

  // home-screen app: icon + web app manifest (Add to Home Screen on iPhone/Android)
  fs.copyFileSync(path.join(__dirname, 'icon.png'), path.join(OUT, 'icon.png'));
  fs.writeFileSync(path.join(OUT, 'manifest.webmanifest'), JSON.stringify({
    name, short_name: name, start_url: `${BASE}/`, scope: `${BASE}/`, display: 'standalone',
    background_color: color, theme_color: color,
    icons: [{ src: `${BASE}/icon.png`, sizes: '192x192', type: 'image/png', purpose: 'any' }],
  }, null, 2));

  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(OUT).map((f) => path.relative(OUT, f).split(path.sep).join('/')).sort();
  const hash = crypto.createHash('sha256');
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(OUT, f)));
  // the service worker's own code too (server/ and demo/), so every change gets a fresh cache
  for (const dir of [path.join(ROOT, 'server'), __dirname]) for (const f of walk(dir).sort()) hash.update(fs.readFileSync(f));
  const version = hash.digest('hex').slice(0, 12);

  // 4. service worker = server code + browser shims + list of files to keep offline
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'sw.js')],
    outfile: path.join(OUT, 'sw.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    minify: false, // keep function arity intact: the router tells error handlers apart by it
    legalComments: 'none',
    alias: { fs: shim('fs.js'), path: shim('path.js'), crypto: shim('crypto.js'), express: shim('express.js'), multer: shim('multer.js') },
    inject: [shim('process.js')],
    plugins: [{
      name: 'browser-security',
      setup(b) {
        b.onResolve({ filter: /^\.\/security$/ }, (a) => (a.importer.includes(`${path.sep}server${path.sep}`) ? { path: shim('security.js') } : undefined));
      },
    }],
    define: { __PRECACHE__: JSON.stringify(files), __VERSION__: JSON.stringify(version) },
    logLevel: 'warning',
  });


  const size = (f) => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + ' KB';
  console.log(`Demo built in ${OUT}
  sw.js ${size("sw.js")} · ${files.length} files kept for offline use · version ${version}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
