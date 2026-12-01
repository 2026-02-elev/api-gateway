// InfluxDB 쓰기·조회
//
// 환경변수가 없어도 모듈을 불러오는 것만으로는 죽지 않는다 (테스트·스크립트에서 라우트 모듈을 불러올 수 있게).
// 실제로 쓰거나 조회할 때 설정이 없으면 그때 오류를 낸다.
const { InfluxDB, Point } = require('@influxdata/influxdb-client');

const url = process.env.INFLUXDB_URL || 'http://localhost:8086';
const token = process.env.INFLUXDB_TOKEN;
const org = process.env.INFLUXDB_ORG;
const bucket = process.env.INFLUXDB_BUCKET;

// 조회 타임아웃 (클라이언트 기본 10초에서는 긴 기간 집계가 RequestTimedOutError 로 끊겼다)
const QUERY_TIMEOUT_MS = Number(process.env.INFLUXDB_QUERY_TIMEOUT_MS) > 0
  ? Number(process.env.INFLUXDB_QUERY_TIMEOUT_MS)
  : 20000;
const WRITE_TIMEOUT_MS = 5000;

const configured = Boolean(token && org && bucket);
if (!configured) {
  console.error('[InfluxDB] 환경변수(INFLUXDB_TOKEN/ORG/BUCKET)가 설정되지 않았습니다. Influx 기록·조회가 실패합니다.');
}

function assertConfigured() {
  if (!configured) throw new Error('InfluxDB 환경변수가 설정되지 않았습니다.');
}

class InfluxWriteError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'InfluxWriteError';
    this.status = status; // HTTP 상태 (네트워크 오류면 undefined)
  }
}

async function writePoint(point) {
  assertConfigured();
  const endpoint = new URL('/api/v2/write', url);

  endpoint.searchParams.set('org', org);
  endpoint.searchParams.set('bucket', bucket);
  endpoint.searchParams.set('precision', 'ns');

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Token ${token}`,
      'Content-Type': 'text/plain; charset=utf-8',
    },
    body: point.toLineProtocol(),
    signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
  });

  if (!response.ok) {
    const text = (await response.text()).slice(0, 300);
    throw new InfluxWriteError(response.status, `InfluxDB HTTP ${response.status}: ${text}`);
  }
}

// Flux 조회 클라이언트 (처음 쓸 때 만든다)
let queryApiInstance = null;
function getQueryApi() {
  assertConfigured();
  if (!queryApiInstance) {
    queryApiInstance = new InfluxDB({ url, token, timeout: QUERY_TIMEOUT_MS }).getQueryApi(org);
  }
  return queryApiInstance;
}

// 대시보드 시스템 상태용: Influx /health (짧은 타임아웃)
async function checkHealth(timeoutMs = 2000) {
  const response = await fetch(new URL('/health', url), { signal: AbortSignal.timeout(timeoutMs) });
  return response.ok;
}

module.exports = {
  Point,
  InfluxWriteError,
  writePoint,
  getQueryApi,
  checkHealth,
  bucket,
  configured,
  QUERY_TIMEOUT_MS,
};

// 기존 코드 호환: queryApi.collectRows(...) 형태로 쓰는 곳
Object.defineProperty(module.exports, 'queryApi', {
  enumerable: true,
  get: getQueryApi,
});
