// 기동 시 실행하는 idempotent 스키마 마이그레이션
//
// docker/postgres/init/cellguard_schema.sql 은 DB 가 처음 만들어질 때만 실행된다.
// 운영 DB 는 이미 데이터가 있으므로, 새 테이블·컬럼·이름 변경은 여기서도 반드시 적용한다.
//
// 규칙 (test/migrations.test.js 가 정적으로 검사한다)
//  - CREATE TABLE / CREATE INDEX 는 IF NOT EXISTS, ADD COLUMN 은 IF NOT EXISTS.
//  - 이름 변경은 "옛 것이 있고 새 것이 없을 때만" (DO 블록 + to_regclass).
//  - DROP TABLE 금지. telemetry_samples(수십만 행)는 건드리지 않는다 (재작성·백필·인덱스 생성 금지).
//  - 전체를 한 트랜잭션으로 실행하고, 동시에 두 번 돌지 않게 advisory lock 을 잡는다.

const MIGRATION_LOCK_KEY = 4242001; // pg_advisory_xact_lock 키 (임의 상수)

const STATEMENTS = [
  // -------------------------------------------------------------------
  // 1. edge_ai_results → ai_predictions (명세 5.4). 운영에서 0행이라 이름만 바꾼다.
  // -------------------------------------------------------------------
  `DO $$
  BEGIN
    IF to_regclass('cellguard.edge_ai_results') IS NOT NULL
       AND to_regclass('cellguard.ai_predictions') IS NULL THEN
      ALTER TABLE cellguard.edge_ai_results RENAME TO ai_predictions;
    END IF;
  END $$`,

  `CREATE TABLE IF NOT EXISTS cellguard.ai_predictions (
    prediction_id         TEXT PRIMARY KEY,
    device_id             TEXT NOT NULL REFERENCES cellguard.devices(device_id),
    run_id                TEXT NOT NULL,
    predicted_at          TIMESTAMPTZ NOT NULL,
    model_name            TEXT NOT NULL
                          CHECK (model_name IN ('residual','fault_classifier','load_classifier')),
    model_version         TEXT NOT NULL,
    is_anomaly            BOOLEAN NOT NULL,
    anomaly_score         DOUBLE PRECISION NOT NULL,
    predicted_fault_type  TEXT,
    payload               JSONB NOT NULL,
    received_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ai_predictions_payload_object CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT ai_predictions_schema_version CHECK (payload->>'schema_version' = 'ai_prediction_v1'),
    CONSTRAINT ai_predictions_id_matches CHECK (payload->>'prediction_id' = prediction_id),
    CONSTRAINT ai_predictions_device_matches CHECK (payload->>'device_id' = device_id)
  )`,

  // 명세 5.4 속성 중 기존 테이블에 없던 것
  `ALTER TABLE cellguard.ai_predictions ADD COLUMN IF NOT EXISTS pack_id TEXT`,
  `ALTER TABLE cellguard.ai_predictions ADD COLUMN IF NOT EXISTS cell_id SMALLINT CHECK (cell_id BETWEEN 1 AND 4)`,
  `ALTER TABLE cellguard.ai_predictions ADD COLUMN IF NOT EXISTS stage TEXT`,
  `ALTER TABLE cellguard.ai_predictions ADD COLUMN IF NOT EXISTS probability DOUBLE PRECISION`,
  `ALTER TABLE cellguard.ai_predictions ADD COLUMN IF NOT EXISTS protection_requested BOOLEAN`,
  `ALTER TABLE cellguard.ai_predictions ADD COLUMN IF NOT EXISTS event TEXT`,

  // 옛 제약: anomaly_score 0~1, predicted_fault_type 에 ANOMALY 없음 → 계약 B 와 맞지 않아 푼다 (검증은 JSON Schema)
  `ALTER TABLE cellguard.ai_predictions DROP CONSTRAINT IF EXISTS edge_ai_results_anomaly_score_check`,
  `ALTER TABLE cellguard.ai_predictions DROP CONSTRAINT IF EXISTS edge_ai_results_predicted_fault_type_check`,

  // 인덱스 이름도 맞춘다 (옛 이름이 ai_predictions 에 붙어 있고 새 이름이 없을 때만)
  `DO $$
  DECLARE
    pair TEXT[];
  BEGIN
    FOREACH pair SLICE 1 IN ARRAY ARRAY[
      ['edge_ai_results_pkey', 'ai_predictions_pkey'],
      ['edge_ai_results_run_time_idx', 'ai_predictions_run_time_idx'],
      ['edge_ai_results_device_time_idx', 'ai_predictions_device_time_idx']
    ] LOOP
      IF EXISTS (
           SELECT 1 FROM pg_indexes
           WHERE schemaname = 'cellguard' AND tablename = 'ai_predictions' AND indexname = pair[1])
         AND to_regclass('cellguard.' || pair[2]) IS NULL THEN
        EXECUTE format('ALTER INDEX cellguard.%I RENAME TO %I', pair[1], pair[2]);
      END IF;
    END LOOP;
  END $$`,
  `CREATE INDEX IF NOT EXISTS ai_predictions_run_time_idx
     ON cellguard.ai_predictions(run_id, predicted_at DESC)`,
  `CREATE INDEX IF NOT EXISTS ai_predictions_device_time_idx
     ON cellguard.ai_predictions(device_id, predicted_at DESC)`,

  // -------------------------------------------------------------------
  // 2. 팩 보정값 (계약 A): 최신 1개 + 이력
  // -------------------------------------------------------------------
  `CREATE TABLE IF NOT EXISTS cellguard.pack_calibrations (
    pack_id      TEXT PRIMARY KEY,
    calibration  JSONB NOT NULL,
    computed_at  TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pack_calibrations_object CHECK (jsonb_typeof(calibration) = 'object')
  )`,
  `CREATE TABLE IF NOT EXISTS cellguard.pack_calibration_history (
    id           BIGSERIAL PRIMARY KEY,
    pack_id      TEXT NOT NULL,
    calibration  JSONB NOT NULL,
    computed_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pack_calibration_history_object CHECK (jsonb_typeof(calibration) = 'object')
  )`,
  `CREATE INDEX IF NOT EXISTS pack_calibration_history_pack_idx
     ON cellguard.pack_calibration_history(pack_id, computed_at DESC)`,

  // -------------------------------------------------------------------
  // 3. 관리자 계정 (계약 F)
  // -------------------------------------------------------------------
  `CREATE TABLE IF NOT EXISTS cellguard.admin_users (
    id             BIGSERIAL PRIMARY KEY,
    username       TEXT NOT NULL UNIQUE,
    password_hash  TEXT NOT NULL,
    role           TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','viewer')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at  TIMESTAMPTZ
  )`,

  // -------------------------------------------------------------------
  // 4. InfluxDB 재동기화 실패 기록 (telemetry_samples 를 ALTER 하지 않으려고 별도 테이블)
  // -------------------------------------------------------------------
  `CREATE TABLE IF NOT EXISTS cellguard.influx_sync_failures (
    run_id           TEXT NOT NULL,
    sample_at        TIMESTAMPTZ NOT NULL,
    attempts         INTEGER NOT NULL DEFAULT 0,
    last_error       TEXT,
    last_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, sample_at)
  )`,

  // -------------------------------------------------------------------
  // 5. 데이터 정리: 같은 장비에서 더 나중 실험이 시작된 OPEN 실험을 닫는다 (계약 C).
  //    runs 는 수백 행 수준이고, 마지막 샘플은 PK 로 1행만 읽는다. 이미 닫힌 실험은 건드리지 않는다.
  //    마지막 샘플이 트립 상태면 ABORTED, 아니면 FINISHED.
  // -------------------------------------------------------------------
  `UPDATE cellguard.runs AS r
   SET status = CASE WHEN EXISTS (
         SELECT 1 FROM cellguard.telemetry_samples AS t
         WHERE t.run_id = r.run_id AND t.sample_at = r.last_sample_at
           AND COALESCE(NULLIF(UPPER(t.payload->>'trip_reason'), ''), 'NONE') NOT IN ('NONE', '0', 'OK')
       ) THEN 'ABORTED' ELSE 'FINISHED' END
   WHERE r.status = 'OPEN'
     AND r.last_sample_at IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM cellguard.runs AS n
       WHERE n.device_id = r.device_id
         AND n.run_id <> r.run_id
         AND n.first_sample_at > r.last_sample_at
     )`,
];

async function runMigrations(pool, { log = console } = {}) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    // 운영 중 다른 세션이 잡은 잠금 뒤에서 무한정 기다리지 않는다
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_KEY]);

    for (const sql of STATEMENTS) {
      await client.query(sql);
    }

    await client.query('COMMIT');
    log.log(`[Migration] 스키마 확인 완료 (${STATEMENTS.length}개 문)`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// DB 가 아직 안 떠 있으면 몇 번 다시 시도한다. SQL 오류는 바로 포기한다(재시도해도 같으므로).
const CONNECTION_ERRORS = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET',
  '57P03', // cannot_connect_now (DB 기동 중)
]);

async function runMigrationsWithRetry(pool, { attempts = 30, delayMs = 5000, log = console } = {}) {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      await runMigrations(pool, { log });
      return true;
    } catch (error) {
      const retryable = CONNECTION_ERRORS.has(error.code);
      log.error(`[Migration] 실패 (${i}/${attempts}): ${error.code ?? ''} ${error.message}`);
      if (!retryable || i === attempts) return false;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}

module.exports = {
  STATEMENTS,
  runMigrations,
  runMigrationsWithRetry,
};
