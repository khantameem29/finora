// Small browser stand-ins for `path`, `crypto` and `process`.
const path = {
  sep: '/',
  join: (...p) => '/' + p.join('/').split('/').filter(Boolean).join('/'),
  resolve: (...p) => path.join(...p),
  dirname: (p) => '/' + String(p).split('/').filter(Boolean).slice(0, -1).join('/'),
  basename: (p) => String(p).split('/').filter(Boolean).pop() || '',
  extname: (p) => {
    const b = path.basename(p);
    const i = b.lastIndexOf('.');
    return i > 0 ? b.slice(i) : '';
  },
};

const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const crypto = {
  randomBytes(n) {
    const u8 = self.crypto.getRandomValues(new Uint8Array(n));
    return { toString: () => hex(u8), bytes: u8 };
  },
  randomUUID: () => self.crypto.randomUUID(),
};

const process = { env: {}, argv: [], platform: 'browser', on() {}, exit() {}, cwd: () => '/' };

module.exports = { path, crypto, process, hex };
