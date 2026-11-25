
const { InfluxDB, Point } = require('@influxdata/influxdb-client');

const url = process.env.INFLUXDB_URL || 'http://localhost:8086';
const token = process.env.INFLUXDB_TOKEN;
const org = process.env.INFLUXDB_ORG;
const bucket = process.env.INFLUXDB_BUCKET;

if (!token || !org || !bucket) {
  throw new Error('InfluxDB 환경변수가 설정되지 않았습니다.');
}

async function writePoint(point) {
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
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    throw new Error(
      `InfluxDB HTTP ${response.status}: ${await response.text()}`
    );
  }
}

module.exports = { Point, writePoint };

// InfluxDB Flux 조회 클라이언트
const queryApi = new InfluxDB({ url, token }).getQueryApi(org);

module.exports.queryApi = queryApi;
module.exports.bucket = bucket;