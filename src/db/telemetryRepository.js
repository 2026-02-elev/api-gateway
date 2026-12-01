// Postgres에 Telemetry 데이터를 저장·조회하는 Repository

const db = require('./postgres');
const { upsertDevice } = require('./deviceUpsert');

// 샘플 source → runs.source_group (synthetic / measured)
function sourceGroupOf(source) {
  if (source === 'synthetic') return 'synthetic';
  if (typeof source === 'string' && source.startsWith('measured')) return 'measured';
  return null;
}

// 트립으로 끝났는지: trip_reason 이 비었거나 NONE/0/OK 면 트립 아님
const TRIPPED_SAMPLE_SQL = `
  COALESCE(NULLIF(UPPER(t.payload->>'trip_reason'), ''), 'NONE') NOT IN ('NONE', '0', 'OK')
`;

async function saveTelemetry(data) {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // 1. 장비 등록 (펌웨어·하드웨어 버전, 마지막 수신 시각)
    await upsertDevice(data.device_id, data, { client });

    // 2. 팩 등록
    await client.query(`
      INSERT INTO cellguard.packs (pack_id)
      VALUES ($1)
      ON CONFLICT (pack_id) DO NOTHING
    `, [data.pack_id]);

    const sourceGroup = sourceGroupOf(data.source);

    // 3. 실험 등록
    const newRun = await client.query(`
      INSERT INTO cellguard.runs
        (run_id, device_id, pack_id, scenario_id, source_group)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (run_id) DO NOTHING
      RETURNING run_id
    `, [
      data.run_id,
      data.device_id,
      data.pack_id,
      data.scenario_id,
      sourceGroup
    ]);

    // 3-1. 같은 장비에서 새 실험이 시작되면 이전에 열린 실험을 닫는다.
    //      마지막 샘플이 트립 상태면 ABORTED, 아니면 FINISHED. (PK 로 마지막 샘플 1행만 읽는다)
    if (newRun.rowCount > 0) {
      await client.query(`
        UPDATE cellguard.runs AS r
        SET status = CASE WHEN EXISTS (
              SELECT 1 FROM cellguard.telemetry_samples AS t
              WHERE t.run_id = r.run_id AND t.sample_at = r.last_sample_at
                AND ${TRIPPED_SAMPLE_SQL}
            ) THEN 'ABORTED' ELSE 'FINISHED' END
        WHERE r.device_id = $1
          AND r.run_id <> $2
          AND r.status = 'OPEN'
          AND (r.last_sample_at IS NULL OR r.last_sample_at <= $3::timestamptz)
      `, [data.device_id, data.run_id, data.timestamp_utc]);
    }

    // 4. 원본 Telemetry 저장
    const result = await client.query(`
      INSERT INTO cellguard.telemetry_samples
        (run_id, sample_at, record_status, payload)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (run_id, sample_at) DO NOTHING
      RETURNING run_id, sample_at
    `, [
      data.run_id,
      data.timestamp_utc,
      data.record_status ?? 'OK',  // record_status를 'OK'로 설정
      JSON.stringify(data)
    ]);


    // 5. 실험의 최초·마지막 샘플 시각, 데이터 출처(source_group) 갱신
    //    출처가 다른 샘플이 섞이면 mixed. 닫힌 실험을 다시 열지는 않는다.
    if (result.rowCount > 0) {
      await client.query(`
        UPDATE cellguard.runs
        SET
          first_sample_at = LEAST(first_sample_at, $2::timestamptz),
          last_sample_at = GREATEST(last_sample_at, $2::timestamptz),
          source_group = CASE
            WHEN $3::text IS NULL THEN source_group
            WHEN source_group IS NULL OR source_group = $3::text THEN $3::text
            ELSE 'mixed'
          END
        WHERE run_id = $1
      `, [data.run_id, data.timestamp_utc, sourceGroup]);
    }

    await client.query('COMMIT');

    return result.rows[0] ?? null;

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { saveTelemetry, sourceGroupOf, TRIPPED_SAMPLE_SQL };
