// Minimal Express-compatible router for the service worker: the same route
// definitions in server/api.js run against fetch() Requests.
function compile(path) {
  const keys = [];
  const src = path.replace(/\/:([A-Za-z0-9_]+)/g, (_, k) => (keys.push(k), '/([^/]+)'));
  return { keys, regex: new RegExp(`^${src}/?$`) };
}

function Router() {
  const stack = [];
  const add = (method, path, handlers) => stack.push({ method, ...(path ? compile(path) : {}), handlers: handlers.flat() });
  const router = {};
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) router[m] = (path, ...h) => (add(m.toUpperCase(), path, h), router);
  router.use = (...h) => (typeof h[0] === 'string' ? add(null, h.shift(), h) : add(null, null, h), router);

  router.handle = (req, res) => {
    let i = 0;
    const next = (err) => {
      while (i < stack.length) {
        const layer = stack[i++];
        if (layer.method && layer.method !== req.method) continue;
        if (layer.regex) {
          const m = layer.regex.exec(req.path);
          if (!m) continue;
          req.params = Object.fromEntries(layer.keys.map((k, j) => [k, decodeURIComponent(m[j + 1])]));
        }
        return run(layer.handlers, err, next);
      }
      if (!res.finished) res.status(err ? 500 : 404).json({ message: err ? 'Server error' : 'Not found' });
    };
    const run = (handlers, err, outer) => {
      let j = 0;
      const step = (e) => {
        const h = handlers[j++];
        if (!h) return outer(e);
        const isErrorHandler = h.length === 4;
        if (e ? !isErrorHandler : isErrorHandler) return step(e);
        try {
          const out = e ? h(e, req, res, step) : h(req, res, step);
          if (out && typeof out.catch === 'function') out.catch(step);
        } catch (x) {
          step(x);
        }
      };
      step(err);
    };
    next();
    return res.done;
  };
  return router;
}

function createResponse(base) {
  let resolve;
  const res = {
    statusCode: 200,
    finished: false,
    done: new Promise((r) => (resolve = r)),
    status(c) { res.statusCode = c; return res; },
    json(obj) { return finish(new Response(JSON.stringify(obj), { status: res.statusCode, headers: { 'Content-Type': 'application/json' } })); },
    send(body) { return finish(new Response(body, { status: res.statusCode })); },
    sendStatus(c) { res.statusCode = c; return finish(new Response(null, { status: c })); },
    redirect(url) { return finish(Response.redirect(new URL(url.startsWith('/') ? base + url : url, self.location.origin).href, 302)); },
  };
  const finish = (r) => { if (!res.finished) { res.finished = true; resolve(r); } return res; };
  return res;
}

const express = () => { throw new Error('express() app is not available in the browser build'); };
express.Router = Router;
express.createResponse = createResponse;
module.exports = express;
