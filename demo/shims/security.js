// Browser version of server/security.js with the same API: salted, iterated
// SHA-256 password hashes and HS256 JSON Web Tokens.
const fs = require('fs');
const { sha256, hmacSha256 } = require('./sha256');
const { hex } = require('./node-lite');

const enc = new TextEncoder();
const b64u = (u8) => {
  let s = '';
  u8.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};
const randomHex = (n) => hex(self.crypto.getRandomValues(new Uint8Array(n)));

function loadSecret(dataDir) {
  const file = `${dataDir}/.jwt-secret`;
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const s = randomHex(48);
  fs.writeFileSync(file, s);
  return s;
}

const ROUNDS = 2000;
function derive(pw, salt) {
  let h = sha256(enc.encode(`${salt}:${pw}`));
  for (let i = 1; i < ROUNDS; i++) h = sha256(h);
  return hex(h);
}
function hashPassword(pw) {
  const salt = randomHex(16);
  return `sha256x${ROUNDS}$${salt}$${derive(String(pw), salt)}`;
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [, salt, hash] = stored.split('$');
  return !!salt && derive(String(pw), salt) === hash;
}

const sign = (data, secret) => b64u(hmacSha256(enc.encode(secret), enc.encode(data)));
function signToken(payload, secret, expiresInSec) {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64u(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))}.${b64u(enc.encode(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSec })))}`;
  return `${data}.${sign(data, secret)}`;
}
function verifyToken(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || sign(`${parts[0]}.${parts[1]}`, secret) !== parts[2]) return null;
  try {
    const body = JSON.parse(fromB64u(parts[1]));
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch {
    return null;
  }
}

module.exports = { loadSecret, hashPassword, verifyPassword, signToken, verifyToken };
