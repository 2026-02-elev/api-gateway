// InfluxDB에 Telemetry 데이터를 저장하는 Repository

const { Point, writePoint } = require('./influx');
const db = require('./postgres');

const scalarFields = {
  record_status: 'string',
  source: 'string',
  scenario_id: 'string',
  t_sim_s: 'float',
  pack_current_a: 'float',
  current_quality: 'string',
  current_age_s: 'float',
  charge_commanded: 'boolean',
  discharge_commanded: 'boolean',
  pack_relay_commanded: 'boolean',
  pack_relay_commanded_known: 'boolean',
  esr_command_mask: 'integer',
  leak_command_mask: 'integer',
  trip_reason: 'string',
  trip_code: 'integer',
  controller_state: 'string',
  command_state_source: 'string',
  voltage_quality: 'string',
  voltage_quality_bits: 'integer',
  temperature_quality_mask: 'integer',
  nano_boot_epoch: 'integer',
  nano_millis: 'integer',
  telemetry_seq: 'integer',
};

const arrayFields = {
  cell_voltage_v: ['cell', '_voltage_v', 'float'],
  cumulative_tap_voltage_v: ['tap', '_voltage_v', 'float'],
  cell_temperature_c: ['cell', '_temperature_c', 'float'],
  temperature_quality: ['cell', '_temperature_quality', 'string'],
  nano_adc_tap_raw: ['cell', '_adc_tap_raw', 'integer'],
  nano_adc_ntc_raw: ['cell', '_adc_ntc_raw', 'integer'],
  heater_pwm_command: ['cell', '_heater_pwm', 'integer'],
};

function addField(point, name, value, type) {
  if (value === null || value === undefined) return;

  if (type === 'string') point.stringField(name, String(value));
  if (type === 'float') point.floatField(name, value);
  if (type === 'integer') point.intField(name, value);
  if (type === 'boolean') point.booleanField(name, value);
}

function toPoint(data) {
  const timestampMs = Date.parse(data.timestamp_utc);
  if (!Number.isFinite(timestampMs)) {
    throw new Error('유효하지 않은 timestamp_utc');
  }

  const point = new Point('cellguard_telemetry')
    .tag('device_id', data.device_id)
    .tag('pack_id', data.pack_id)
    .tag('run_id', data.run_id);

  const missing = data.record_status === 'MISSING_TELEMETRY';

  for (const [name, type] of Object.entries(scalarFields)) {
    if (missing && ![
      'record_status', 'current_quality', 'voltage_quality'
    ].includes(name)) continue;

    addField(
      point,
      name,
      name === 'record_status' ? (data[name] ?? 'OK') : data[name],
      type
    );
  }

  if (!missing) {
    for (const [name, [prefix, suffix, type]] of Object.entries(arrayFields)) {
      if (!Array.isArray(data[name])) continue;

      data[name].slice(0, 4).forEach((value, index) => {
        addField(point, `${prefix}${index + 1}${suffix}`, value, type);
      });
    }

    const transport = {
      crc_errors_since_last: 'uart_crc_errors',
      duplicates_since_last: 'uart_duplicates',
      format_errors_since_last: 'uart_format_errors',
    };

    for (const [source, target] of Object.entries(transport)) {
      addField(point, target, data.transport?.[source], 'integer');
    }
  }

  // Date는 밀리초 정밀도. ns write API가 나노초로 변환.
  point.timestamp(new Date(timestampMs));

  return point;
}

async function saveInfluxTelemetry(data) {
  const point = toPoint(data);

  // InfluxDB 저장 성공 응답 확인
  await writePoint(point);

  // 성공했을 때만 PostgreSQL 동기화 시각 갱신
  await db.query(`
    UPDATE cellguard.telemetry_samples
    SET influx_synced_at = NOW()
    WHERE run_id = $1 AND sample_at = $2
  `, [data.run_id, data.timestamp_utc]);
}

async function retryUnsyncedTelemetry() {
  const result = await db.query(`
    SELECT payload
    FROM cellguard.telemetry_samples
    WHERE influx_synced_at IS NULL
    ORDER BY sample_at ASC
    LIMIT 100
  `);

  for (const row of result.rows) {
    try {
      const data = typeof row.payload === 'string'
        ? JSON.parse(row.payload)
        : row.payload;

      await saveInfluxTelemetry(data);

      console.log(
        `[InfluxDB] 재동기화 성공: ${data.run_id}`
      );
    } catch (error) {
      console.error(
        '[InfluxDB] 재동기화 실패:',
        error.message
      );
    }
  }
}

module.exports = { 
  saveInfluxTelemetry, 
  retryUnsyncedTelemetry, 
};
