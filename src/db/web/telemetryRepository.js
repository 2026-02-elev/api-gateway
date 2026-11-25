// 웹 대시보드용 텔레메트리 조회 Repository


const { queryApi } = require('../influx');
const db = require('../postgres');

const BUCKET =
  process.env.INFLUXDB_BUCKET || 'cellguard_telemetry';

const MEASUREMENT = 'cellguard_telemetry';

const ARRAY_FIELDS = {
  cell_voltage_v: ['cell', '_voltage_v'],
  cumulative_tap_voltage_v: ['tap', '_voltage_v'],
  cell_temperature_c: ['cell', '_temperature_c'],
  temperature_quality: ['cell', '_temperature_quality'],
  nano_adc_tap_raw: ['cell', '_adc_tap_raw'],
  nano_adc_ntc_raw: ['cell', '_adc_ntc_raw'],
  heater_pwm_command: ['cell', '_heater_pwm']
};

const SCALAR_FIELDS = [
  'record_status',
  'source',
  'scenario_id',
  't_sim_s',
  'pack_current_a',
  'current_quality',
  'current_age_s',
  'charge_commanded',
  'discharge_commanded',
  'pack_relay_commanded',
  'pack_relay_commanded_known',
  'esr_command_mask',
  'leak_command_mask',
  'trip_reason',
  'trip_code',
  'controller_state',
  'command_state_source',
  'voltage_quality',
  'voltage_quality_bits',
  'temperature_quality_mask',
  'nano_boot_epoch',
  'nano_millis',
  'telemetry_seq',
  'uart_crc_errors',
  'uart_duplicates',
  'uart_format_errors'
];

const NUMERIC_FIELDS = [
  'pack_current_a',
  ...Array.from({ length: 4 }, (_, i) =>
    `cell${i + 1}_voltage_v`
  ),
  ...Array.from({ length: 4 }, (_, i) =>
    `cell${i + 1}_temperature_c`
  ),
  ...Array.from({ length: 4 }, (_, i) =>
    `tap${i + 1}_voltage_v`
  )
];

const AVAILABLE_FIELDS = [
  ...SCALAR_FIELDS,
  ...Object.keys(ARRAY_FIELDS)
];

// Flux 문자열 이스케이프
function quote(value) {
  return JSON.stringify(String(value))
    .replace(/\$\{/g, '\\${');
}

// 실험 존재 여부 확인
async function findRun(runId) {
  const result = await db.query(`
    SELECT run_id, first_sample_at, last_sample_at
    FROM cellguard.runs
    WHERE run_id = $1
  `, [runId]);

  return result.rows[0] ?? null;
}

// 공통 Flux 조회 조건 생성
function buildBaseQuery({
  runId,
  deviceId,
  packId,
  from,
  to
}) {
  let flux = `
    from(bucket: ${quote(BUCKET)})
      |> range(
        start: ${from ? `time(v: ${quote(from)})` : '0'},
        stop: ${to ? `time(v: ${quote(to)})` : 'now()'}
      )
      |> filter(fn: (r) =>
        r._measurement == ${quote(MEASUREMENT)}
      )
  `;

  const filters = {
    run_id: runId,
    device_id: deviceId,
    pack_id: packId
  };

  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) {
      flux += `
        |> filter(fn: (r) =>
          r.${key} == ${quote(value)}
        )
      `;
    }
  }

  return flux;
}

// InfluxDB 행을 웹 응답 형식으로 변환
function formatSample(row, { cell, fields } = {}) {
  const sample = {
    timestamp_utc: row._time,
    record_status: row.record_status ?? null
  };

  const missing =
    row.record_status === 'MISSING_TELEMETRY';

  const selected = fields || AVAILABLE_FIELDS;

  for (const name of SCALAR_FIELDS) {
    if (!selected.includes(name)) continue;

    if (
      missing &&
      !['record_status', 'current_quality',
        'voltage_quality'].includes(name)
    ) {
      continue;
    }

    if (row[name] !== undefined) {
      sample[name] = row[name];
    }
  }

  if (missing) {
    sample.current_quality =
      row.current_quality ?? 'MISSING';

    sample.voltage_quality =
      row.voltage_quality ?? 'MISSING';

    return sample;
  }

  for (const [name, [prefix, suffix]]
    of Object.entries(ARRAY_FIELDS)) {

    if (!selected.includes(name)) continue;

    const values = Array.from(
      { length: 4 },
      (_, i) => row[
        `${prefix}${i + 1}${suffix}`
      ] ?? null
    );

    sample[name] = cell
      ? [values[cell - 1]]
      : values;
  }

  if (cell) sample.cell_id = cell;

  return sample;
}

// raw 조회 쿼리
function buildRawQuery(base, {
  includeMissing = true,
  limit,
  descending = false
}) {
  let flux = base + `
    |> pivot(
      rowKey: ["_time"],
      columnKey: ["_field"],
      valueColumn: "_value"
    )
  `;

  if (!includeMissing) {
    flux += `
      |> filter(fn: (r) =>
        exists r.record_status and
        r.record_status != "MISSING_TELEMETRY"
      )
    `;
  }

  flux += `
    |> group(columns: [])
    |> sort(
      columns: ["_time"],
      desc: ${descending}
    )
    |> limit(n: ${limit})
  `;

  return flux;
}

// 시간 구간별 집계 쿼리
function buildAggregateQuery(base, {
  resolution,
  agg,
  limit,
  includeMissing = true
}) {
  const numericFilter = NUMERIC_FIELDS
    .map(name => `r._field == ${quote(name)}`)
    .join(' or ');

  return `
    data = ${base}

    numeric = data
      |> filter(fn: (r) => ${numericFilter})
      |> group(columns: ["_field"])
      |> aggregateWindow(
        every: ${resolution},
        fn: ${agg},
        createEmpty: false
      )

    quality = data
      |> filter(fn: (r) =>
        r._field == "record_status" or
        r._field == "current_quality" or
        r._field == "voltage_quality"
      )
      |> group(columns: ["_field"])
      |> aggregateWindow(
        every: ${resolution},
        fn: last,
        createEmpty: false
      )

    union(tables: [numeric, quality])
      |> pivot(
        rowKey: ["_time"],
        columnKey: ["_field"],
        valueColumn: "_value"
      )
      |> group(columns: [])
      ${includeMissing ? '' : `
      |> filter(fn: (r) =>
        not exists r.record_status or
        r.record_status != "MISSING_TELEMETRY"
      )
      `}
      |> sort(columns: ["_time"])
      |> limit(n: ${limit})
  `;
}

// 1. 실험별 텔레메트리 조회
async function getRunTelemetry(runId, {
  from,
  to,
  cell,
  fields,
  resolution = 'raw',
  agg = 'mean',
  includeMissing = true,
  limit = 2000
} = {}) {
  const run = await findRun(runId);

  if (!run) return null;

  const base = buildBaseQuery({
    runId,
    from,
    to
  });

  const flux = resolution === 'raw'
    ? buildRawQuery(base, {
        includeMissing,
        limit: limit + 1
      })
    : buildAggregateQuery(base, {
        resolution,
        agg,
        includeMissing,
        limit: limit + 1
      });

  const rows = await queryApi.collectRows(flux);

  return {
    run_id: runId,
    resolution,
    agg: resolution === 'raw' ? null : agg,
    items: rows.slice(0, limit).map(row =>
      formatSample(row, { cell, fields })
    ),
    has_more: rows.length > limit
  };
}

// 2. 실험별 최신 텔레메트리 조회
async function getLatestTelemetry(runId) {
  const run = await findRun(runId);

  if (!run) return null;

  // 최신 1건은 PostgreSQL 에서 읽는다 (PK run_id, sample_at 의 마지막 행).
  // InfluxDB 는 시작 시각 없이(range start: 0) 전체 기간을 훑어서, 데이터가 쌓인 서버에서는 10초 넘게 걸려 503 이 났다.
  const result = await db.query(`
    SELECT payload
    FROM cellguard.telemetry_samples
    WHERE run_id = $1
    ORDER BY sample_at DESC
    LIMIT 1
  `, [runId]);

  const payload = result.rows[0]?.payload;

  return {
    run_id: runId,
    item: payload
      ? { timestamp_utc: payload.timestamp_utc, record_status: payload.record_status ?? null, ...payload }
      : null
  };
}

// 3. 여러 실험에 걸친 텔레메트리 집계
async function getAggregateTelemetry({
  deviceId,
  packId,
  from,
  to,
  cell,
  fields,
  resolution = '1m',
  agg = 'mean',
  limit = 2000
}) {
  const base = buildBaseQuery({
    deviceId,
    packId,
    from,
    to
  });

  const flux = buildAggregateQuery(base, {
    resolution,
    agg,
    limit: limit + 1
  });

  const rows = await queryApi.collectRows(flux);

  return {
    device_id: deviceId ?? null,
    pack_id: packId ?? null,
    resolution,
    agg,
    items: rows.slice(0, limit).map(row =>
      formatSample(row, { cell, fields })
    ),
    has_more: rows.length > limit
  };
}

module.exports = {
  AVAILABLE_FIELDS,
  getRunTelemetry,
  getLatestTelemetry,
  getAggregateTelemetry
};
