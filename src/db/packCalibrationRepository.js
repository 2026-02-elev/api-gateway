// 팩 보정값 (계약 A) — MLOps packs.py 가 만든 보정 JSON 을 그대로 보관한다.
//   pack_calibrations        : 팩마다 최신 1개 (computed_at 이 가장 늦은 것)
//   pack_calibration_history : 받은 것 전부
const db = require('./postgres');

// 반환: { latest: 저장 후 최신 보정값 행, updated: 이번 값이 최신이 되었는지 }
async function savePackCalibration(packId, calibration, computedAt) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      INSERT INTO cellguard.pack_calibration_history (pack_id, calibration, computed_at)
      VALUES ($1, $2::jsonb, $3)
    `, [packId, JSON.stringify(calibration), computedAt]);

    // 더 늦게 구한 값만 최신으로 덮어쓴다 (순서가 바뀌어 도착해도 최신이 유지되게)
    const upsert = await client.query(`
      INSERT INTO cellguard.pack_calibrations (pack_id, calibration, computed_at, updated_at)
      VALUES ($1, $2::jsonb, $3, now())
      ON CONFLICT (pack_id) DO UPDATE
        SET calibration = EXCLUDED.calibration,
            computed_at = EXCLUDED.computed_at,
            updated_at = now()
        WHERE cellguard.pack_calibrations.computed_at <= EXCLUDED.computed_at
      RETURNING pack_id
    `, [packId, JSON.stringify(calibration), computedAt]);

    const latest = await client.query(`
      SELECT pack_id, calibration, computed_at, updated_at
      FROM cellguard.pack_calibrations
      WHERE pack_id = $1
    `, [packId]);

    await client.query('COMMIT');
    return { latest: latest.rows[0], updated: upsert.rowCount > 0 };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getPackCalibration(packId) {
  const result = await db.query(`
    SELECT pack_id, calibration, computed_at, updated_at
    FROM cellguard.pack_calibrations
    WHERE pack_id = $1
  `, [packId]);
  return result.rows[0] ?? null;
}

module.exports = { savePackCalibration, getPackCalibration };
