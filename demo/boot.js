// Start-up script for the hosted demo: installs the service worker that runs the
// backend in the browser, then loads the app. Values in {{…}} are filled in by build.js.
(function () {
  var BASE = '{{BASE}}';
  var APP = '{{APP}}';
  var ENTRY = '{{ENTRY}}';
  window.__APP_BASE__ = BASE;

  // Keep this app's saved login separate from other apps on the same site.
  var proto = Storage.prototype;
  var get = proto.getItem, set = proto.setItem, del = proto.removeItem;
  proto.getItem = function (k) { return get.call(this, APP + ':' + k); };
  proto.setItem = function (k, v) { return set.call(this, APP + ':' + k, v); };
  proto.removeItem = function (k) { return del.call(this, APP + ':' + k); };

  // Deep links: GitHub Pages' 404.html sends /app/some/page to /app/?__p=/some/page
  var params = new URLSearchParams(location.search);
  var deep = params.get('__p');
  if (deep) history.replaceState(null, '', BASE + deep);

  var status = document.getElementById('demo-status');
  var say = function (t) { if (status) status.textContent = t; };

  function loadApp() {
    if (status) status.remove();
    var s = document.createElement('script');
    s.type = 'module';
    s.src = BASE + '/assets/' + ENTRY;
    document.head.appendChild(s);
    badge();
    iosHint();
  }

  // iPhone/iPad: explain how to install the demo as a home-screen app (it then works
  // offline). Shown only in the browser, not once installed, and only until dismissed.
  function iosHint() {
    var ua = navigator.userAgent;
    var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    var installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    if (!ios || installed || localStorage.getItem('ios-hint-done')) return;
    var share =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-3px"><path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
    var el = document.createElement('div');
    el.id = 'ios-hint';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Install this app');
    el.innerHTML =
      '<img src="' + BASE + '/icon.png" alt="" width="44" height="44">' +
      '<div><b>Install {{NAME}} on your iPhone</b>' +
      '<span>Tap ' + share + ' <b>Share</b>, then <b>Add to Home Screen</b>. It opens full-screen and works offline.</span></div>' +
      '<button type="button" aria-label="Close">✕</button>';
    el.querySelector('button').addEventListener('click', function () {
      localStorage.setItem('ios-hint-done', '1');
      el.remove();
    });
    document.body.appendChild(el);
  }

  function badge() {
    if (sessionStorage.getItem('badge-hidden')) return;
    var el = document.createElement('div');
    el.id = 'demo-badge';
    el.innerHTML =
      '<b>Live demo</b> · runs in your browser · login <code>{{LOGIN}}</code> / <code>{{PASSWORD}}</code>' +
      ' · <a href="#" data-a="reset">reset data</a> · <a href="#" data-a="hide" title="Hide">✕</a>';
    el.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a');
      if (!a) return;
      e.preventDefault();
      if (a === 'hide') { sessionStorage.setItem('badge-hidden', '1'); el.remove(); }
      if (a === 'reset' && confirm('Reset the demo to its original data?')) {
        el.textContent = 'Resetting…';
        navigator.serviceWorker.addEventListener('message', function (m) {
          if (m.data && m.data.type === 'reset:done') {
            ['token', 'user', 'accessToken', 'refreshToken'].forEach(function (k) { localStorage.removeItem(k); });
            location.href = BASE + '/';
          }
        });
        navigator.serviceWorker.controller.postMessage({ type: 'reset' });
      }
    });
    document.body.appendChild(el);
  }

  if (!('serviceWorker' in navigator)) {
    say('This live demo needs a browser with service workers (Chrome, Edge, Firefox or Safari, not in private mode). You can also run the project locally: see the README on GitHub.');
    return;
  }
  say('Starting demo…');
  navigator.serviceWorker
    .register(BASE + '/sw.js', { scope: BASE + '/' })
    .then(function (reg) {
      if (navigator.serviceWorker.controller) return loadApp();
      navigator.serviceWorker.addEventListener('controllerchange', loadApp, { once: true });
      // after a hard refresh the worker is active but not in control: ask it to take over
      var w = reg.active || reg.waiting || reg.installing;
      if (reg.active) reg.active.postMessage({ type: 'claim' });
      else if (w) w.addEventListener('statechange', function () { if (w.state === 'activated') w.postMessage({ type: 'claim' }); });
    })
    .catch(function (err) {
      say('Could not start the demo: ' + err.message);
    });
})();
