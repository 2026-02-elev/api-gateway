// JWT(HS256)·비밀번호 해시·로그인 실패 제한 단위 테스트
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { sign, verify } = require('../src/auth/jwt');
const { hashPassword, verifyPassword } = require('../src/auth/password');
const { FailureLimiter } = require('../src/auth/rateLimiter');

const SECRET = crypto.randomBytes(32).toString('hex');
const NOW = 1_800_000_000;
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('서명한 토큰은 검증되고 payload·iat·exp 가 들어 있다', () => {
  const token = sign({ sub: 'admin', role: 'admin' }, SECRET, { expiresInS: 60, nowS: NOW });
  const payload = verify(token, SECRET, { nowS: NOW + 1 });
  assert.equal(payload.sub, 'admin');
  assert.equal(payload.role, 'admin');
  assert.equal(payload.iat, NOW);
  assert.equal(payload.exp, NOW + 60);
});

test('만료된 토큰은 TOKEN_EXPIRED (시계 오차 30초 허용)', () => {
  const token = sign({ sub: 'a', role: 'admin' }, SECRET, { expiresInS: 60, nowS: NOW });
  assert.doesNotThrow(() => verify(token, SECRET, { nowS: NOW + 60 + 29 }));
  assert.throws(() => verify(token, SECRET, { nowS: NOW + 60 + 31 }), { code: 'TOKEN_EXPIRED' });
});

test('다른 비밀값·변조된 payload·서명은 TOKEN_INVALID', () => {
  const token = sign({ sub: 'a', role: 'viewer' }, SECRET, { expiresInS: 60, nowS: NOW });
  assert.throws(() => verify(token, 'other-secret', { nowS: NOW }), { code: 'TOKEN_INVALID' });

  const [h, , s] = token.split('.');
  const forged = enc({ sub: 'a', role: 'admin', exp: NOW + 60 });
  assert.throws(() => verify(`${h}.${forged}.${s}`, SECRET, { nowS: NOW }), { code: 'TOKEN_INVALID' });
  assert.throws(() => verify(`${token}x`, SECRET, { nowS: NOW }), { code: 'TOKEN_INVALID' });
  assert.throws(() => verify('a.b', SECRET, { nowS: NOW }), { code: 'TOKEN_INVALID' });
});

test('alg none·다른 alg 는 거부', () => {
  const body = enc({ sub: 'a', role: 'admin', exp: NOW + 60 });
  assert.throws(() => verify(`${enc({ alg: 'none', typ: 'JWT' })}.${body}.`, SECRET, { nowS: NOW }), { code: 'TOKEN_INVALID' });
  const hs512 = `${enc({ alg: 'HS512', typ: 'JWT' })}.${body}`;
  const sig = crypto.createHmac('sha512', SECRET).update(hs512).digest('base64url');
  assert.throws(() => verify(`${hs512}.${sig}`, SECRET, { nowS: NOW }), { code: 'TOKEN_INVALID' });
});

test('exp 없는 토큰은 거부', () => {
  const input = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: 'a', role: 'admin' })}`;
  const sig = crypto.createHmac('sha256', SECRET).update(input).digest('base64url');
  assert.throws(() => verify(`${input}.${sig}`, SECRET, { nowS: NOW }), { code: 'TOKEN_INVALID' });
});

test('비밀번호 해시는 매번 다르고 맞는 비밀번호만 통과', async () => {
  const a = await hashPassword('correct horse battery');
  const b = await hashPassword('correct horse battery');
  assert.notEqual(a, b);
  assert.match(a, /^scrypt\$/);
  assert.equal(await verifyPassword('correct horse battery', a), true);
  assert.equal(await verifyPassword('wrong password!!', a), false);
  assert.equal(await verifyPassword('x', 'not-a-hash'), false);
});

test('로그인 실패 제한: limit 번 실패하면 창이 끝날 때까지 막힌다', () => {
  let t = 0;
  const limiter = new FailureLimiter({ limit: 3, windowMs: 60_000, now: () => t });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(limiter.blockedFor('k'), 0);
    limiter.fail('k');
  }
  assert.ok(limiter.blockedFor('k') > 0);
  t = 61_000;
  assert.equal(limiter.blockedFor('k'), 0);
  limiter.fail('k');
  limiter.reset('k');
  assert.equal(limiter.blockedFor('k'), 0);
});
