// 라우트 모듈 전체를 DB·MQTT 없이 불러와 앱을 만들 수 있는지 (스모크), MLOps 프록시 경로, Influx 쿼리 형태
const test = require('node:test');
const assert = require('node:assert/strict');

let server;
let baseUrl;
const savedAuth = process.env.AUTH_REQUIRED;
const savedMlops = process.env.MLOPS_URL;

test.before(async () => {
  process.env.AUTH_REQUIRED = 'false';
  delete process.env.MLOPS_URL;
  const { createApp } = require('../src/app');
  const app = createApp();
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (savedAuth === undefined) delete process.env.AUTH_REQUIRED;
  else process.env.AUTH_REQUIRED = savedAuth;
  if (savedMlops !== undefined) process.env.MLOPS_URL = savedMlops;
  server.close();
  // pg Pool 은 연결하지 않았으므로 바로 끝난다
  await require('../src/db/postgres').end?.();
});

test('health 응답', async () => {
  for (const path of ['/health', '/api/v1/health']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
  }
});

test('잘못된 JSON 본문은 400 (JSON 오류 형식)', async () => {
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{not json',
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'BAD_REQUEST');
});

test('JWT_SECRET 이 없으면 로그인은 503', async () => {
  const saved = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'a', password: 'b' }),
    });
    assert.equal(response.status, 503);
  } finally {
    if (saved !== undefined) process.env.JWT_SECRET = saved;
  }
});

test('MLOps 프록시 대상 URL 은 MLOPS_URL 아래로만', () => {
  const { buildTargetUrl } = require('../src/routes/mlopsProxyRoutes');
  assert.equal(buildTargetUrl('http://mlops:8000', '/monitoring/drift', '?days=7').href,
    'http://mlops:8000/monitoring/drift?days=7');
  assert.equal(buildTargetUrl('http://mlops:8000/api/', '/health', '').href, 'http://mlops:8000/api/health');
  assert.equal(buildTargetUrl('http://mlops:8000', '/../etc/passwd', ''), null);
  assert.equal(buildTargetUrl('http://mlops:8000', '/a/%2e%2e/b', ''), null);
  assert.equal(buildTargetUrl('http://mlops:8000', '//evil.example/x', '').origin, 'http://mlops:8000');
});

test('Influx 집계 쿼리: filter 바로 뒤에 aggregateWindow (pushdown), 범위는 항상 고정', () => {
  const { buildAggregateQuery, clampToRun } = require('../src/db/web/telemetryRepository');
  const flux = buildAggregateQuery(
    { runId: 'run-1', from: '2026-11-01T00:00:00Z', to: '2026-11-01T06:00:00Z' },
    { resolution: '1m', agg: 'mean', limit: 500 },
  );
  assert.doesNotMatch(flux, /range\(start: 0/);
  for (const pipeline of flux.split(/\n\s*\n/).filter((p) => p.includes('aggregateWindow'))) {
    const beforeWindow = pipeline.slice(0, pipeline.indexOf('aggregateWindow'));
    assert.doesNotMatch(beforeWindow, /group\(|pivot\(/, 'aggregateWindow 앞에 group/pivot 이 있으면 pushdown 안 됨');
  }

  const run = { first_sample_at: '2026-11-01T00:00:00Z', last_sample_at: '2026-11-01T01:00:00Z' };
  assert.deepEqual(clampToRun(run, {}, Date.parse('2026-11-02T00:00:00Z')), {
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-01T01:00:01.000Z',
  });
  assert.equal(clampToRun(run, { from: '2026-11-03T00:00:00Z' }), null);
  assert.equal(clampToRun({ first_sample_at: null, last_sample_at: null }, {}), null);
});
