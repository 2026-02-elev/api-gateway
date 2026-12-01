// 관리자 비밀번호 해시 (scrypt, node:crypto 내장 — 네이티브 의존성 없음)
//
// 저장 형식: scrypt$N$r$p$<salt base64url>$<hash base64url>
const crypto = require('node:crypto');

const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
const MAX_MEM = 64 * 1024 * 1024;

function scrypt(password, salt, { n = N, r = R, p = P, keyLength = KEY_LENGTH } = {}) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password).normalize('NFKC'), salt, keyLength, { N: n, r, p, maxmem: MAX_MEM }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new TypeError('비밀번호가 비어 있습니다.');
  }
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

function parseHash(stored) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [, n, r, p, salt, hash] = parts;
  const params = { n: Number(n), r: Number(r), p: Number(p) };
  if (!Number.isInteger(params.n) || !Number.isInteger(params.r) || !Number.isInteger(params.p)) return null;
  // 지나치게 큰 파라미터로 CPU/메모리를 쓰게 하지 않는다
  if (params.n > 1 << 20 || params.r > 32 || params.p > 16) return null;
  const expected = Buffer.from(hash, 'base64url');
  if (expected.length < 16) return null;
  return { ...params, salt: Buffer.from(salt, 'base64url'), expected };
}

async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);
  if (!parsed || typeof password !== 'string') return false;
  const key = await scrypt(password, parsed.salt, { ...parsed, keyLength: parsed.expected.length });
  return crypto.timingSafeEqual(key, parsed.expected);
}

// 없는 사용자로 로그인할 때도 비슷한 시간이 걸리게 한다 (사용자 존재 여부 노출 방지)
let dummyHash = null;
async function verifyDummy(password) {
  if (!dummyHash) dummyHash = await hashPassword('cellguard-dummy-password');
  await verifyPassword(String(password ?? ''), dummyHash);
  return false;
}

module.exports = { hashPassword, verifyPassword, verifyDummy };
