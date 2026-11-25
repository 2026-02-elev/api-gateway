// Postgres에 Telemetry 데이터를 저장·조회하는 Repository

const db = require('./postgres');

async function saveTelemetry(data) {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // 1. 장비 등록
    await client.query(`
      INSERT INTO cellguard.devices (device_id, last_seen_at)
      VALUES ($1, NOW())
      ON CONFLICT (device_id) 
      DO UPDATE SET last_seen_at = NOW()
    `, [data.device_id]);

    // 2. 팩 등록
    await client.query(`
      INSERT INTO cellguard.packs (pack_id)
      VALUES ($1)
      ON CONFLICT (pack_id) DO NOTHING
    `, [data.pack_id]);

    // 3. 실험 등록
    await client.query(`
      INSERT INTO cellguard.runs
        (run_id, device_id, pack_id, scenario_id)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (run_id) DO NOTHING
    `, [
      data.run_id,
      data.device_id,
      data.pack_id,
      data.scenario_id
    ]);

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


    // 5. 실험의 최초·마지막 샘플 시각 갱신
    if (result.rowCount > 0) {
      await client.query(`
        UPDATE cellguard.runs
        SET
          first_sample_at = LEAST(first_sample_at, $2::timestamptz),
          last_sample_at = GREATEST(last_sample_at, $2::timestamptz)
        WHERE run_id = $1
      `, [data.run_id, data.timestamp_utc]);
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

module.exports = { saveTelemetry };
