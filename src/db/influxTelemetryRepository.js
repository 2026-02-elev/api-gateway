// InfluxDB에 Telemetry 데이터를 저장·조회하는 Repository

const { Point, writePoint, InfluxWriteError, getQueryApi, bucket } = require('./influx');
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
  // 숫자가 아닌 값(문자열 등)이 섞여 들어와도 Influx 쓰기 전체가 400 으로 실패하지 않게 건너뛴다
  if (type === 'float' && Number.isFinite(value)) point.floatField(name, value);
  if (type === 'integer' && Number.isInteger(value)) point.intField(name, value);
  if (type === 'boolean' && typeof value === 'boolean') point.booleanField(name, value);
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

// key: PostgreSQL 행 키 {runId, sampleAt}. 재동기화에서는 DB 값을 그대로 쓴다.
async function saveInfluxTelemetry(data, key = { runId: data.run_id, sampleAt: data.timestamp_utc }) {
  const point = toPoint(data);

  // InfluxDB 저장 성공 응답 확인
  await writePoint(point);

  // 성공했을 때만 PostgreSQL 동기화 시각 갱신
  await db.query(`
    UPDATE cellguard.telemetry_samples
    SET influx_synced_at = NOW()
    WHERE run_id = $1 AND sample_at = $2
  `, [key.runId, key.sampleAt]);
}

// ---------------------------------------------------------------------------
// 미동기화 행 재동기화 (server.js 가 30초마다 호출)
//
//  - 오래 받은 것부터(received_at, 부분 인덱스 telemetry_pending_influx_idx) 최대 RESYNC_BATCH 개.
//  - 영구 오류(잘못된 payload, Influx 4xx)는 influx_sync_failures 에 횟수를 쌓고 지수 백오프로 미룬다.
//    INFLUX_RESYNC_MAX_ATTEMPTS 번(기본 5) 실패하면 더 이상 시도하지 않는다 → 같은 행이 앞을 막지 않는다.
//  - 일시 오류(네트워크·타임아웃·5xx·429)는 횟수를 세지 않고 이번 묶음을 멈춘다 (Influx 가 내려간 상태에서
//    100번씩 두드리지 않게).
//  - 방금 받은 행(10초 이내)은 실시간 경로가 쓰는 중이라 건너뛴다.
// ---------------------------------------------------------------------------
const RESYNC_BATCH = 100;
const MAX_ATTEMPTS = Number(process.env.INFLUX_RESYNC_MAX_ATTEMPTS) > 0
  ? Math.floor(Number(process.env.INFLUX_RESYNC_MAX_ATTEMPTS))
  : 5;
const MAX_BACKOFF_S = 60 * 60;

function isPermanentError(error) {
  if (error instanceof InfluxWriteError) {
    return error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
  }
  // toPoint·JSON 파싱 오류 (Influx 응답과 무관)
  return error.permanent === true;
}

function backoffSeconds(attempts) {
  return Math.min(60 * 2 ** Math.max(attempts - 1, 0), MAX_BACKOFF_S);
}

async function recordFailure(runId, sampleAt, attempts, message) {
  const next = attempts + 1;
  await db.query(`
    INSERT INTO cellguard.influx_sync_failures
      (run_id, sample_at, attempts, last_error, last_attempt_at, next_attempt_at)
    VALUES ($1, $2, $3, $4, now(), now() + make_interval(secs => $5))
    ON CONFLICT (run_id, sample_at) DO UPDATE
      SET attempts = EXCLUDED.attempts,
          last_error = EXCLUDED.last_error,
          last_attempt_at = EXCLUDED.last_attempt_at,
          next_attempt_at = EXCLUDED.next_attempt_at
  `, [runId, sampleAt, next, String(message).slice(0, 300), backoffSeconds(next)]);
  return next;
}

function parsePayload(payload) {
  try {
    const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
    if (!data || typeof data !== 'object') throw new Error('payload 가 객체가 아닙니다.');
    return data;
  } catch (error) {
    error.permanent = true;
    throw error;
  }
}

async function retryUnsyncedTelemetry({ batchSize = RESYNC_BATCH, maxAttempts = MAX_ATTEMPTS } = {}) {
  const result = await db.query(`
    SELECT t.run_id, t.sample_at, t.payload, f.attempts
    FROM cellguard.telemetry_samples t
    LEFT JOIN cellguard.influx_sync_failures f
      ON f.run_id = t.run_id AND f.sample_at = t.sample_at
    WHERE t.influx_synced_at IS NULL
      AND t.received_at < now() - interval '10 seconds'
      AND (f.run_id IS NULL OR (f.attempts < $1 AND f.next_attempt_at <= now()))
    ORDER BY t.received_at ASC
    LIMIT $2
  `, [maxAttempts, batchSize]);

  const stats = { synced: 0, failed: 0, gaveUp: 0, stoppedBy: null };

  for (const row of result.rows) {
    const key = { runId: row.run_id, sampleAt: row.sample_at };
    try {
      const data = parsePayload(row.payload);
      try {
        toPoint(data);
      } catch (error) {
        error.permanent = true;
        throw error;
      }
      await saveInfluxTelemetry(data, key);
      if (row.attempts !== null && row.attempts !== undefined) {
        await db.query(
          'DELETE FROM cellguard.influx_sync_failures WHERE run_id = $1 AND sample_at = $2',
          [row.run_id, row.sample_at],
        );
      }
      stats.synced += 1;
    } catch (error) {
      if (!isPermanentError(error)) {
        stats.stoppedBy = error.message;
        break;
      }
      const attempts = await recordFailure(row.run_id, row.sample_at, row.attempts ?? 0, error.message);
      stats.failed += 1;
      if (attempts >= maxAttempts) {
        stats.gaveUp += 1;
        console.error(`[InfluxDB] 재동기화 포기 run=${row.run_id} sample_at=${row.sample_at.toISOString?.() ?? row.sample_at}: ${error.message}`);
      }
    }
  }

  if (stats.synced || stats.failed || stats.stoppedBy) {
    console.log(
      `[InfluxDB] 재동기화 대상 ${result.rows.length}개: 성공 ${stats.synced}, 실패 ${stats.failed}`
      + (stats.gaveUp ? ` (포기 ${stats.gaveUp})` : '')
      + (stats.stoppedBy ? `, 일시 오류로 중단: ${stats.stoppedBy}` : ''),
    );
  }

  return stats;
}

module.exports = {
  saveInfluxTelemetry,
  retryUnsyncedTelemetry,
  toPoint,
  isPermanentError,
};


// 서버 AI 분석, 예측용 센서 시계열 데이터 조회
// Flux pivot으로 각 시각의 필드를 한 행으로 변환
function fluxString(value) {
  return JSON.stringify(value);
}

async function getTelemetryForAi({ deviceId, runId, start, end, limit }) {
  const filters = [
    'r._measurement == "cellguard_telemetry"',
    ...(deviceId ? [`r.device_id == ${fluxString(deviceId)}`] : []),
    ...(runId ? [`r.run_id == ${fluxString(runId)}`] : []),
  ].join(' and ');

  const flux = `from(bucket: ${fluxString(bucket)})
    |> range(start: time(v: ${fluxString(start)}), stop: time(v: ${fluxString(end)}))
    |> filter(fn: (r) => ${filters})
    |> pivot(
      rowKey: ["_time", "device_id", "pack_id", "run_id"],
      columnKey: ["_field"],
      valueColumn: "_value"
    )
    |> group()
    |> sort(columns: ["_time"], desc: false)
    |> limit(n: ${limit})`;

  const rows = await getQueryApi().collectRows(flux);

  return rows.map(r => {
    const voltage = [1, 2, 3, 4].map(
      i => r[`cell${i}_voltage_v`] ?? null
    );

    const temperature = [1, 2, 3, 4].map(
      i => r[`cell${i}_temperature_c`] ?? null
    );

    const tq = [1, 2, 3, 4].map(
      i => r[`cell${i}_temperature_quality`] ?? 'MISSING'
    );

    const vq = r.voltage_quality ?? 'MISSING';
    const cq = r.current_quality ?? 'MISSING';

    const validVoltages = voltage.filter(
      v => typeof v === 'number' && Number.isFinite(v)
    );

    const spread = validVoltages.length === 4
      ? Math.max(...validVoltages) - Math.min(...validVoltages)
      : null;

    // 판정 기준 확인 필요
    const suspectZero = voltage.some(v => v === 0);

    // 판정 기준 확인 필요
    const measurementValid =
      r.record_status !== 'MISSING_TELEMETRY' &&
      vq === 'VALID' &&
      tq.every(q => q === 'VALID') &&
      cq === 'VALID' &&
      voltage.every(v => v !== null) &&
      temperature.every(v => v !== null) &&
      r.pack_current_a !== null &&
      r.pack_current_a !== undefined &&
      !suspectZero;

    return {
      device_id: r.device_id,
      pack_id: r.pack_id,
      run_id: r.run_id,
      timestamp_utc: r._time,
      features: {
        cell_voltage_v: voltage,
        cell_temperature_c: temperature,
        pack_current_a: r.pack_current_a ?? null,
        cell_voltage_spread_v: spread,
        quality: {
          measurement_valid: measurementValid,
          voltage_quality: vq,
          temperature_quality: tq,
          current_quality: cq,
          suspect_zero_voltage: suspectZero,
        },
      },
    };
  });
}

module.exports.getTelemetryForAi = getTelemetryForAi;