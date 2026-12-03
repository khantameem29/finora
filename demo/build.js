// Builds the hosted demo: the original front end plus a service worker that runs
// this repo's real server code in the browser. Output is plain static files that
// any static host (GitHub Pages, Netlify, S3…) can serve under /<app>/.
//
//   node demo/build.js [outputDir]      (default: demo-dist/<app>)
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const APP = pkg.name; // "collabxx" or "finora"
const BASE = `/${APP}`;
const { login, password } = pkg.demo;
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'demo-dist', APP));
const shim = (f) => path.join(__dirname, 'shims', f);

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });

  // 1. service worker = server code + browser shims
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
    logLevel: 'warning',
  });

  // 2. the original front end
  const pub = path.join(ROOT, 'public');
  for (const f of fs.readdirSync(path.join(pub, 'assets'))) fs.copyFileSync(path.join(pub, 'assets', f), path.join(OUT, 'assets', f));
  let html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  const entry = /<script type="module" crossorigin src="\/assets\/([^"]+\.js)"><\/script>/.exec(html);
  if (!entry) throw new Error('entry script not found in public/index.html');
  html = html
    .replace(entry[0], '')
    .replace(/<link rel="icon"[^>]*>\s*/, '')
    .replace(/href="\/assets\//g, `href="${BASE}/assets/`)
    .replace('</head>', `  <style>
      #demo-status{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:500 15px system-ui,sans-serif;color:#94a3b8;background:#0b1120}
      #demo-badge{position:fixed;top:10px;left:50%;transform:translateX(-50%);white-space:nowrap;z-index:2147483647;max-width:calc(100vw - 24px);padding:7px 12px;border-radius:999px;background:rgba(15,23,42,.92);border:1px solid rgba(148,163,184,.25);color:#cbd5e1;font:12px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);backdrop-filter:blur(6px)}
      #demo-badge b{color:#fff}#demo-badge code{color:#93c5fd;font:12px ui-monospace,monospace}#demo-badge a{color:#93c5fd;text-decoration:none}#demo-badge a:hover{text-decoration:underline}
    </style>
  </head>`)
    .replace('</body>', `  <div id="demo-status">Loading…</div>
${fs.existsSync(path.join(__dirname, 'demo-io.js')) ? `    <script src="${BASE}/demo-io.js"></script>\n` : ''}    <script src="${BASE}/boot.js"></script>
  </body>`);
  fs.writeFileSync(path.join(OUT, 'index.html'), html);

  // 3. start-up script (and the socket stand-in, if this app uses real time)
  const fill = (s) => s.replace(/\{\{BASE\}\}/g, BASE).replace(/\{\{APP\}\}/g, APP).replace(/\{\{ENTRY\}\}/g, entry[1]).replace(/\{\{LOGIN\}\}/g, login).replace(/\{\{PASSWORD\}\}/g, password);
  fs.writeFileSync(path.join(OUT, 'boot.js'), fill(fs.readFileSync(path.join(__dirname, 'boot.js'), 'utf8')));
  if (fs.existsSync(path.join(__dirname, 'demo-io.js'))) fs.copyFileSync(path.join(__dirname, 'demo-io.js'), path.join(OUT, 'demo-io.js'));

  const size = (f) => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + ' KB';
  console.log(`Demo built in ${OUT}\n  sw.js ${size('sw.js')} · index.html · boot.js · assets/${entry[1]}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
