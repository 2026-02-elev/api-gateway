
const { InfluxDB } = require('@influxdata/influxdb-client');
const path = require('path');

require('dotenv').config({
  path: path.resolve(__dirname, '../.env'),
});

const db = require('../src/db/postgres');

const influx = new InfluxDB({
  url: process.env.INFLUXDB_URL || 'http://localhost:8086',
  token: process.env.INFLUXDB_TOKEN,
});

const queryApi = influx.getQueryApi(process.env.INFLUXDB_ORG);
const bucket = process.env.INFLUXDB_BUCKET;

const LIMIT = 20;

// PostgreSQL 원본 필드 → InfluxDB 필드
function expectedFields(data) {
  const fields = {};

  const scalarFields = [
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
  ];

  const missing = data.record_status === 'MISSING_TELEMETRY';

  for (const field of scalarFields) {
    if (
      missing &&
      !['record_status', 'current_quality', 'voltage_quality'].includes(field)
    ) {
      continue;
    }

    const value = field === 'record_status'
      ? (data[field] ?? 'OK')
      : data[field];

    if (value !== null && value !== undefined) {
      fields[field] = value;
    }
  }

  if (!missing) {
    const arrays = {
      cell_voltage_v: ['cell', '_voltage_v'],
      cumulative_tap_voltage_v: ['tap', '_voltage_v'],
      cell_temperature_c: ['cell', '_temperature_c'],
      temperature_quality: ['cell', '_temperature_quality'],
      nano_adc_tap_raw: ['cell', '_adc_tap_raw'],
      nano_adc_ntc_raw: ['cell', '_adc_ntc_raw'],
      heater_pwm_command: ['cell', '_heater_pwm'],
    };

    for (const [source, [prefix, suffix]] of Object.entries(arrays)) {
      if (!Array.isArray(data[source])) continue;

      data[source].slice(0, 4).forEach((value, index) => {
        if (value !== null && value !== undefined) {
          fields[`${prefix}${index + 1}${suffix}`] = value;
        }
      });
    }

    const transport = {
      crc_errors_since_last: 'uart_crc_errors',
      duplicates_since_last: 'uart_duplicates',
      format_errors_since_last: 'uart_format_errors',
    };

    for (const [source, target] of Object.entries(transport)) {
      const value = data.transport?.[source];

      if (value !== null && value !== undefined) {
        fields[target] = value;
      }
    }
  }

  return fields;
}

function equalValues(expected, actual) {
  if (typeof expected === 'number') {
    return Number.isFinite(Number(actual)) &&
      Math.abs(expected - Number(actual)) <=
        1e-9 * Math.max(1, Math.abs(expected));
  }

  if (typeof expected === 'boolean') {
    return expected === actual ||
      String(expected) === String(actual);
  }

  return String(expected) === String(actual);
}

// InfluxDB에서 특정 샘플 조회
async function getInfluxSample(data) {
  const timestamp = new Date(data.timestamp_utc);

  if (Number.isNaN(timestamp.getTime())) {
    throw new Error('유효하지 않은 timestamp_utc');
  }

  // 현재 저장 코드의 Date 밀리초 정밀도에 맞춤
  const start = new Date(timestamp.getTime() - 1).toISOString();
  const stop = new Date(timestamp.getTime() + 1).toISOString();

  const flux = `
    from(bucket: ${JSON.stringify(bucket)})
      |> range(
        start: time(v: ${JSON.stringify(start)}),
        stop: time(v: ${JSON.stringify(stop)})
      )
      |> filter(fn: (r) => r._measurement == "cellguard_telemetry")
      |> filter(fn: (r) => r.device_id == ${JSON.stringify(data.device_id)})
      |> filter(fn: (r) => r.pack_id == ${JSON.stringify(data.pack_id)})
      |> filter(fn: (r) => r.run_id == ${JSON.stringify(data.run_id)})
  `;

  const rows = await queryApi.collectRows(flux);
  const fields = {};

  for (const row of rows) {
    if (new Date(row._time).getTime() === timestamp.getTime()) {
      fields[row._field] = row._value;
    }
  }

  return fields;
}

async function verify() {
  let passed = 0;
  let failed = 0;

  try {
    const result = await db.query(`
      SELECT run_id, sample_at, payload
      FROM cellguard.telemetry_samples
      WHERE influx_synced_at IS NOT NULL
      ORDER BY sample_at DESC
      LIMIT $1
    `, [LIMIT]);

    console.log(`[검증 시작] ${result.rows.length}건`);

    for (const row of result.rows) {
      const data = typeof row.payload === 'string'
        ? JSON.parse(row.payload)
        : row.payload;

      const expected = expectedFields(data);
      const actual = await getInfluxSample(data);

      const errors = [];

      if (Object.keys(actual).length === 0) {
        errors.push('InfluxDB 데이터 없음');
      } else {
        for (const [field, value] of Object.entries(expected)) {
          if (!(field in actual)) {
            errors.push(`${field}: 필드 없음`);
          } else if (!equalValues(value, actual[field])) {
            errors.push(
              `${field}: PostgreSQL=${value}, InfluxDB=${actual[field]}`
            );
          }
        }

        for (const field of Object.keys(actual)) {
          if (!(field in expected)) {
            errors.push(`${field}: 예상하지 않은 필드`);
          }
        }
      }

      const id = `${row.run_id} / ${new Date(row.sample_at).toISOString()}`;

      if (errors.length === 0) {
        passed++;
        console.log(`PASS ${id}`);
      } else {
        failed++;
        console.error(`FAIL ${id}`);

        for (const error of errors) {
          console.error(`  - ${error}`);
        }
      }
    }

    console.log('\n===== 검증 결과 =====');
    console.log(`일치: ${passed}건`);
    console.log(`불일치: ${failed}건`);
    console.log(`총 검증: ${passed + failed}건`);

    if (failed > 0) {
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
