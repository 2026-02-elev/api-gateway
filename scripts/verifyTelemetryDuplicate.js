
const path = require('path');
require('dotenv').config({
  path: path.resolve(__dirname, '../.env'),
});

const { InfluxDB } = require('@influxdata/influxdb-client');
const db = require('../src/db/postgres');

const influx = new InfluxDB({
  url: process.env.INFLUXDB_URL || 'http://localhost:8086',
  token: process.env.INFLUXDB_TOKEN,
});

const queryApi = influx.getQueryApi(process.env.INFLUXDB_ORG);
const bucket = process.env.INFLUXDB_BUCKET;

async function verify() {
  try {
    // 1. PostgreSQL에서 가장 최근 mock telemetry 조회
    const result = await db.query(`
      SELECT run_id, sample_at, payload, influx_synced_at
      FROM cellguard.telemetry_samples
      WHERE run_id LIKE 'mock-run-%'
      ORDER BY sample_at DESC
      LIMIT 1
    `);

    if (result.rows.length === 0) {
      throw new Error('테스트 telemetry 데이터가 없습니다.');
    }

    const row = result.rows[0];
    const data = typeof row.payload === 'string'
      ? JSON.parse(row.payload)
      : row.payload;

    const timestamp = new Date(row.sample_at).toISOString();

    console.log('[검증 대상]');
    console.log(`run_id: ${row.run_id}`);
    console.log(`timestamp: ${timestamp}`);

    // 2. PostgreSQL 중복 개수 확인
    const pgResult = await db.query(`
      SELECT COUNT(*)::int AS count
      FROM cellguard.telemetry_samples
      WHERE run_id = $1 AND sample_at = $2
    `, [row.run_id, row.sample_at]);

    const pgCount = pgResult.rows[0].count;

    // 3. InfluxDB에서 동일 포인트 조회
    const start = new Date(
      new Date(timestamp).getTime() - 1
    ).toISOString();

    const stop = new Date(
      new Date(timestamp).getTime() + 1
    ).toISOString();

    const flux = `
      from(bucket: ${JSON.stringify(bucket)})
        |> range(
          start: time(v: ${JSON.stringify(start)}),
          stop: time(v: ${JSON.stringify(stop)})
        )
        |> filter(fn: (r) =>
          r._measurement == "cellguard_telemetry"
        )
        |> filter(fn: (r) =>
          r.run_id == ${JSON.stringify(data.run_id)}
        )
        |> filter(fn: (r) =>
          r.device_id == ${JSON.stringify(data.device_id)}
        )
        |> filter(fn: (r) =>
          r.pack_id == ${JSON.stringify(data.pack_id)}
        )
        |> keep(columns: ["_time", "_field"])
    `;

    const influxRows = await queryApi.collectRows(flux);

    // InfluxDB는 필드마다 행이 생성되므로
    // 고유 timestamp 개수로 포인트 수 확인
    const uniqueTimes = new Set(
      influxRows.map(r => new Date(r._time).getTime())
    );

    const influxCount = uniqueTimes.size;

    console.log('\n===== 중복 저장 검증 =====');

    console.log(
      `PostgreSQL: ${pgCount === 1 ? 'PASS' : 'FAIL'} (${pgCount}건)`
    );

    console.log(
      `InfluxDB: ${influxCount === 1 ? 'PASS' : 'FAIL'} (${influxCount}개 포인트)`
    );

    console.log(
      `InfluxDB 동기화: ${row.influx_synced_at ? '완료' : '미완료'}`
    );

    if (pgCount === 1 && influxCount === 1) {
      console.log('\n최종 결과: PASS');
    } else {
      console.log('\n최종 결과: FAIL');
      process.exitCode = 1;
    }

  } catch (error) {
    console.error('[검증 오류]', error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

verify();
