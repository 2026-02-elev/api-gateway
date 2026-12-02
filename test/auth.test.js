// 인증 정책(src/middleware/auth.js) 조합 테스트: AUTH_REQUIRED × 토큰 종류 × API
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

const { authGate, authenticateAdminToken } = require('../src/middleware/auth');
const { sign } = require('../src/auth/jwt');

const ENV_KEYS = ['AUTH_REQUIRED', 'JWT_SECRET', 'MLOPS_API_TOKEN', 'EDGE_API_TOKEN'];
const SECRET = crypto.randomBytes(32).toString('hex');
const MLOPS = `mlops-${crypto.randomBytes(8).toString('hex')}`;
const EDGE = `edge-${crypto.randomBytes(8).toString('hex')}`;

const adminJwt = sign({ sub: 'root', role: 'admin' }, SECRET, { expiresInS: 600 });
const viewerJwt = sign({ sub: 'watcher', role: 'viewer' }, SECRET, { expiresInS: 600 });
const expiredJwt = sign({ sub: 'root', role: 'admin' }, SECRET, {
  expiresInS: 10, nowS: Math.floor(Date.now() / 1000) - 3600,
});

let server;
let baseUrl;
const saved = {};

test.before(async () => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  const app = express();
  app.use('/api/v1', authGate);
  app.use('/api/v1', (req, res) => res.json({ ok: true, auth: req.auth?.kind ?? null }));
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  server.close();
});

function setEnv(values) {
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);
}

async function call(method, path, token) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: response.status, body: await response.json() };
}

const FULL = { JWT_SECRET: SECRET, MLOPS_API_TOKEN: MLOPS, EDGE_API_TOKEN: EDGE };

test('AUTH_REQUIRED=true: 대시보드 읽기 API', async () => {
  setEnv({ AUTH_REQUIRED: 'true', ...FULL });
  assert.equal((await call('GET', '/devices')).status, 401);
  assert.equal((await call('GET', '/devices', 'garbage')).status, 401);
  assert.equal((await call('GET', '/devices', adminJwt)).status, 200);
  assert.equal((await call('GET', '/devices', viewerJwt)).status, 200);
  assert.equal((await call('GET', '/devices', MLOPS)).status, 200);
  assert.equal((await call('GET', '/devices', EDGE)).status, 403);

  const expired = await call('GET', '/devices', expiredJwt);
  assert.equal(expired.status, 401);
  assert.equal(expired.body.error.code, 'TOKEN_EXPIRED');
});

test('AUTH_REQUIRED=true: 쓰기(제어 명령)는 admin 역할만', async () => {
  setEnv({ AUTH_REQUIRED: 'true', ...FULL });
  assert.equal((await call('POST', '/devices/d1/commands', adminJwt)).status, 200);
  assert.equal((await call('POST', '/devices/d1/commands', viewerJwt)).status, 403);
  assert.equal((await call('POST', '/devices/d1/commands', MLOPS)).status, 403);
  assert.equal((await call('POST', '/devices/d1/commands')).status, 401);
});

test('AUTH_REQUIRED=false: 대시보드 API 는 열리고 서비스·관리 API 는 그대로 막힌다', async () => {
  setEnv({ AUTH_REQUIRED: 'false', ...FULL });
  assert.equal((await call('GET', '/devices')).status, 200);
  assert.equal((await call('POST', '/devices/d1/commands')).status, 200);
  assert.equal((await call('GET', '/ota/targets/residual')).status, 200);

  assert.equal((await call('POST', '/models')).status, 401);
  assert.equal((await call('POST', '/models', MLOPS)).status, 200);
  assert.equal((await call('POST', '/models', EDGE)).status, 403);
  assert.equal((await call('POST', '/ota/deployments', EDGE)).status, 200);
  assert.equal((await call('POST', '/ota/deployments', MLOPS)).status, 403);
  assert.equal((await call('PUT', '/packs/P1/calibration', MLOPS)).status, 200);
  assert.equal((await call('PUT', '/packs/P1/calibration', adminJwt)).status, 403);
  assert.equal((await call('GET', '/datasets/export')).status, 401);
  assert.equal((await call('GET', '/datasets/export', adminJwt)).status, 200);
  assert.equal((await call('GET', '/telemetry', MLOPS)).status, 200);
  assert.equal((await call('GET', '/mlops/health')).status, 200);       // 읽기는 AUTH_REQUIRED 를 따른다
  assert.equal((await call('POST', '/mlops/train')).status, 401);       // 쓰기는 항상 관리자
  assert.equal((await call('POST', '/mlops/train', MLOPS)).status, 403);
  assert.equal((await call('POST', '/mlops/train', adminJwt)).status, 200);
  assert.equal((await call('POST', '/mlops/train', viewerJwt)).status, 403);
  assert.equal((await call('GET', '/auth/me')).status, 401);
});

test('AUTH_REQUIRED 기본값은 true, false/0/no/off 로 끈다', async () => {
  setEnv({ ...FULL });
  assert.equal((await call('GET', '/devices')).status, 401);
  for (const value of ['false', '0', 'no', 'off', ' FALSE ']) {
    setEnv({ AUTH_REQUIRED: value, ...FULL });
    assert.equal((await call('GET', '/devices')).status, 200, value);
  }
});

test('엣지 토큰은 OTA·보정값 조회만', async () => {
  setEnv({ AUTH_REQUIRED: 'true', ...FULL });
  assert.equal((await call('GET', '/ota/targets/residual?current_version=v1', EDGE)).status, 200);
  assert.equal((await call('GET', '/ota/models/v2/download', EDGE)).status, 200);
  assert.equal((await call('GET', '/packs/P1/calibration', EDGE)).status, 200);
  assert.equal((await call('GET', '/runs', EDGE)).status, 403);
  assert.equal((await call('GET', '/ota/targets/residual')).status, 401);
});

test('공개 경로는 토큰 없이 통과', async () => {
  setEnv({ AUTH_REQUIRED: 'true' });
  assert.equal((await call('POST', '/auth/login')).status, 200);
  assert.equal((await call('POST', '/auth/logout')).status, 200);
  assert.equal((await call('GET', '/health')).status, 200);
});

test('필요한 인증 수단이 설정되지 않으면 503', async () => {
  setEnv({ AUTH_REQUIRED: 'true' });
  const r = await call('GET', '/devices');
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'AUTH_NOT_CONFIGURED');
  assert.equal((await call('POST', '/models', 'x')).status, 503);

  // AUTH_REQUIRED=false 면 JWT_SECRET 없이도 대시보드 API 는 열린다
  setEnv({ AUTH_REQUIRED: 'false' });
  assert.equal((await call('GET', '/devices')).status, 200);
  assert.equal((await call('GET', '/mlops/health')).status, 200);
  assert.equal((await call('POST', '/mlops/train')).status, 503);
});

test('WebSocket 인증은 관리자 JWT 만', () => {
  const config = { required: true, jwtSecret: SECRET, mlopsToken: MLOPS, edgeToken: EDGE };
  assert.equal(authenticateAdminToken(adminJwt, config).username, 'root');
  assert.equal(authenticateAdminToken(viewerJwt, config).role, 'viewer');
  assert.equal(authenticateAdminToken(MLOPS, config), null);
  assert.equal(authenticateAdminToken(expiredJwt, config), null);
  assert.equal(authenticateAdminToken(null, config), null);
});
