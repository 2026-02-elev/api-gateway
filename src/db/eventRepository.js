const db = require('./postgres');
const { upsertDevice } = require('./deviceUpsert');

async function saveEvent(data) {
  // 장비의 펌웨어·하드웨어 버전과 마지막 수신 시각 갱신
  await upsertDevice(data.device_id, data);

  const result = await db.query(`
    INSERT INTO cellguard.fault_events
      (event_id, run_id, occurred_at, event_type,
       fault_type, cell_id, payload)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (event_id) DO NOTHING
    RETURNING event_id
  `, [
    data.event_id,
    data.run_id,
    data.occurred_at,
    data.event_type,
    data.fault_type,
    data.cell_id ?? null,
    JSON.stringify(data)
  ]);

  return result.rows[0] ?? null;
}

module.exports = { saveEvent };
