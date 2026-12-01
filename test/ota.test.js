// GET /api/v1/ota/targets/:model_name 응답 형식 (계약 A) — modelRepository 를 가짜로 바꿔 DB 없이 검사
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const express = require('express');

function mockModule(relativePath, exports) {
  const filename = require.resolve(relativePath);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.loaded = true;
  mod.exports = exports;
  require.cache[filename] = mod;
}

let target = null;
mockModule('../src/db/modelRepository', {
  getModelByVersion: async () => null,
  setDeploymentTarget: async () => null,
  getDeploymentTarget: async () => target,
});
mockModule('../src/db/otaDeploymentRepository', { saveOtaDeployment: async () => null });

const otaRoutes = require('../src/routes/otaRoutes');

let server;
let baseUrl;

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', otaRoutes);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(() => server.close());

async function getTarget(name, currentVersion) {
  const response = await fetch(`${baseUrl}/ota/targets/${name}?current_version=${encodeURIComponent(currentVersion)}`);
  return { status: response.status, body: await response.json() };
}

test('새 버전이 있으면 target_model 에 metadata 까지 담는다', async () => {
  target = {
    model_name: 'fault_classifier',
    model_version: 'fault_classifier-v3',
    sha256_hex: `${'a'.repeat(64)}  `,
    size_bytes: '12345',
    metadata: { gate_passed: true, package_sha256: 'b'.repeat(64), metrics: { f1: 0.91 } },
  };

  const { status, body } = await getTarget('fault_classifier', 'fault_classifier-v2');
  assert.equal(status, 200);
  assert.equal(body.model_name, 'fault_classifier');
  assert.equal(body.update_available, true);
  assert.equal(body.current_version, 'fault_classifier-v2');
  assert.deepEqual(body.target_model, {
    model_version: 'fault_classifier-v3',
    sha256_hex: 'a'.repeat(64),
    size_bytes: 12345,
    download_url: '/api/v1/ota/models/fault_classifier-v3/download',
    metadata: { gate_passed: true, package_sha256: 'b'.repeat(64), metrics: { f1: 0.91 } },
  });
});

test('metadata 가 없으면 빈 객체', async () => {
  target = { model_version: 'residual-v2', sha256_hex: 'c'.repeat(64), size_bytes: 10, metadata: null };
  const { body } = await getTarget('residual', 'residual-v1');
  assert.deepEqual(body.target_model.metadata, {});
});

test('같은 버전이면 update_available=false, target_model=null', async () => {
  target = { model_version: 'residual-v2', sha256_hex: 'c'.repeat(64), size_bytes: 10, metadata: {} };
  const { status, body } = await getTarget('residual', 'residual-v2');
  assert.equal(status, 200);
  assert.equal(body.update_available, false);
  assert.equal(body.target_model, null);
});

test('잘못된 model_name 은 400, 대상이 없으면 404', async () => {
  assert.equal((await getTarget('unknown_model', 'v1')).status, 400);
  target = null;
  assert.equal((await getTarget('residual', 'v1')).status, 404);
});
