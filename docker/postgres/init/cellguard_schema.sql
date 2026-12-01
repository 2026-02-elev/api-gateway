-- =====================================================================
-- CellGuard DB 스키마 v1 (PostgreSQL 14 이상)
-- 실행: psql -v ON_ERROR_STOP=1 -d cellguard -f cellguard_schema.sql
--
-- 기본 원칙
--  - 시간 컬럼은 전부 UTC 기준 TIMESTAMPTZ.
--  - MQTT로 받은 JSON 원본은 payload(JSONB)에 통째로 저장한다.
--    (AI 학습/재현용이라 필드 하나도 버리지 않음. JSON 필드마다 컬럼 만들지 말 것)
--  - 조회에 자주 쓰는 값만 별도 컬럼으로 뽑아둠.
--  - JSON 형식 검증은 게이트웨이에서 JSON Schema로 한다. 여기 CHECK는 최소한의 안전장치.
--  - 자동 삭제(보관기간) 없음.
--
-- MQTT 토픽 → 저장 테이블
--  cellguard/v1/{device_id}/telemetry   → telemetry_samples (+ InfluxDB)
--  cellguard/v1/{device_id}/events      → fault_events (fault_event_v1), ai_predictions (ai_prediction_v1)
--  cellguard/v1/{device_id}/selftest    → health_reports
--  cellguard/v1/{device_id}/diagnostics → diagnostic_records
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS cellguard;


-- ---------------------------------------------------------------------
-- devices : 측정 장비(Nano/Pi) 목록
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.devices (
    device_id          TEXT PRIMARY KEY,                  -- 장비 ID (MQTT 토픽의 {device_id})
    hardware_revision  TEXT,                              -- 하드웨어 리비전
    firmware_version   TEXT,                              -- 펌웨어 버전
    metadata           JSONB NOT NULL DEFAULT '{}'::jsonb, -- 기타 정보 (자유 형식)
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(), -- 최초 등록 시각
    last_seen_at       TIMESTAMPTZ,                       -- 마지막으로 데이터 받은 시각
    CONSTRAINT devices_metadata_object CHECK (jsonb_typeof(metadata) = 'object')
);


-- ---------------------------------------------------------------------
-- packs : 배터리 팩 (셀 4개짜리 고정)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.packs (
    pack_id       TEXT PRIMARY KEY,                                 -- 팩 ID
    cell_count    SMALLINT NOT NULL DEFAULT 4 CHECK (cell_count = 4), -- 셀 개수 (항상 4)
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT packs_metadata_object CHECK (jsonb_typeof(metadata) = 'object')
);


-- ---------------------------------------------------------------------
-- runs : 실험 1회 단위 (어떤 장비로, 어떤 팩을, 어떤 시나리오로 돌렸는지)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.runs (
    run_id            TEXT PRIMARY KEY,                              -- 실험 ID (전역 유일해야 함)
    device_id         TEXT NOT NULL REFERENCES cellguard.devices(device_id),
    pack_id           TEXT NOT NULL REFERENCES cellguard.packs(pack_id),
    scenario_id       TEXT NOT NULL,                                 -- 시나리오 ID
    -- 데이터 출처: synthetic(합성) / measured(실측) / mixed(섞임)
    -- 주의: 실측 run 하나 안에 정상 구간과 고장주입 구간이 섞일 수 있음.
    --       첫 샘플의 source만 보고 run 전체 출처를 정하면 안 됨.
    --       샘플별 source는 telemetry_samples.payload 안에 있음.
    source_group      TEXT CHECK (source_group IN ('synthetic','measured','mixed')),
    first_sample_at   TIMESTAMPTZ,                                   -- 첫 샘플 시각
    last_sample_at    TIMESTAMPTZ,                                   -- 마지막 샘플 시각
    -- 진행 상태: OPEN(진행 중) / FINISHED(정상 종료) / ABORTED(중단)
    status            TEXT NOT NULL DEFAULT 'OPEN'
                      CHECK (status IN ('OPEN','FINISHED','ABORTED')),
    metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT runs_metadata_object CHECK (jsonb_typeof(metadata) = 'object'),
    CONSTRAINT runs_time_order CHECK (last_sample_at IS NULL OR
                                      first_sample_at IS NULL OR
                                      last_sample_at >= first_sample_at)
);
-- 장비별 최근 실험 조회용
CREATE INDEX IF NOT EXISTS runs_device_created_idx
    ON cellguard.runs(device_id, created_at DESC);


-- ---------------------------------------------------------------------
-- telemetry_samples : 1Hz 측정 샘플 원본 (normalized_sample_v1)
--   - 학습/재현용 원본 보관소. 받은 JSON을 payload에 그대로 저장.
--   - 같은 샘플을 InfluxDB(cellguard_telemetry)에도 넣음 → 대시보드용.
--   - 중복 판단 키: (run_id, sample_at). 같은 키가 또 오면 덮어쓰지 말고 무시.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.telemetry_samples (
    run_id             TEXT NOT NULL REFERENCES cellguard.runs(run_id),
    sample_at          TIMESTAMPTZ NOT NULL,          -- 샘플 시각 (payload.timestamp_utc)
    -- OK(정상 수신) / MISSING_TELEMETRY(그 1초 슬롯 데이터 누락)
    record_status      TEXT NOT NULL
                       CHECK (record_status IN ('OK','MISSING_TELEMETRY')),
    payload            JSONB NOT NULL,                -- 받은 JSON 전체
    received_at        TIMESTAMPTZ NOT NULL DEFAULT now(), -- 서버 수신 시각
    -- InfluxDB 쓰기 성공한 시각. NULL이면 아직 Influx에 안 들어간 것 → 재시도 대상
    influx_synced_at   TIMESTAMPTZ,
    PRIMARY KEY (run_id, sample_at),
    CONSTRAINT telemetry_payload_object CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT telemetry_schema_version CHECK
        (payload->>'schema_version' = 'normalized_sample_v1'),
    -- 컬럼 값과 payload 안의 값이 서로 맞아야 함
    CONSTRAINT telemetry_run_matches CHECK (payload->>'run_id' = run_id),
    CONSTRAINT telemetry_status_matches CHECK (payload->>'record_status' = record_status)
);
-- Influx 미반영 샘플만 빠르게 찾기 위한 부분 인덱스
CREATE INDEX IF NOT EXISTS telemetry_pending_influx_idx
    ON cellguard.telemetry_samples(received_at)
    WHERE influx_synced_at IS NULL;


-- ---------------------------------------------------------------------
-- fault_events : 고장 주입/트립 등 이벤트 (fault_event_v1)
--   - 자주 쓰는 값은 컬럼으로, 나머지(근거 데이터 등)는 payload에.
--   - 중복 판단 키: event_id
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.fault_events (
    event_id       TEXT PRIMARY KEY,               -- 이벤트 ID (수집기가 생성, 전역 유일)
    -- runs FK 일부러 안 걸었음: BOOT 같은 이벤트는 첫 샘플보다 먼저 올 수 있어서
    run_id         TEXT NOT NULL,
    occurred_at    TIMESTAMPTZ NOT NULL,           -- 이벤트 발생 시각
    -- 이벤트 종류
    --   REQUESTED(고장 요청) → COMMANDED(명령 전송) → APPLIED(적용됨)
    --   → OBSERVABLE(측정값에 나타남) → RELEASED(해제)
    --   TRIPPED(보호 동작) / RESET(리셋) / BOOT(부팅) / FAULT_REJECTED(요청 거부)
    event_type     TEXT NOT NULL CHECK (event_type IN
                       ('REQUESTED','COMMANDED','APPLIED','OBSERVABLE',
                        'RELEASED','TRIPPED','RESET','BOOT','FAULT_REJECTED')),
    -- 고장 종류: NONE / ESR(내부저항) / LEAK(누설) / HEAT(발열)
    --            / SENSOR(센서) / UART / I2C(통신)
    fault_type     TEXT NOT NULL CHECK (fault_type IN
                       ('NONE','ESR','LEAK','HEAT','SENSOR','UART','I2C')),
    cell_id        SMALLINT CHECK (cell_id BETWEEN 1 AND 4), -- 대상 셀 번호 (팩 전체면 NULL)
    payload        JSONB NOT NULL,                 -- 받은 JSON 전체
    received_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT event_payload_object CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT event_schema_version CHECK
        (payload->>'schema_version' = 'fault_event_v1'),
    CONSTRAINT event_id_matches CHECK (payload->>'event_id' = event_id),
    CONSTRAINT event_run_matches CHECK (payload->>'run_id' = run_id)
);
-- 실험별 이벤트 타임라인 조회용
CREATE INDEX IF NOT EXISTS fault_events_run_time_idx
    ON cellguard.fault_events(run_id, occurred_at);
-- 종류별 최근 이벤트 조회용 (예: 최근 TRIPPED 목록)
CREATE INDEX IF NOT EXISTS fault_events_type_time_idx
    ON cellguard.fault_events(event_type, occurred_at DESC);


-- ---------------------------------------------------------------------
-- health_reports : 장비 자가진단 결과 (selftest_report_v1)
--   - 아직 JSON Schema가 확정 안 됨 → 원본 그대로 payload에 저장.
--   - 중복 판단 키: report_hash = JSON을 정규화(canonical)한 바이트의 SHA-256 (게이트웨이가 계산)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.health_reports (
    report_hash     CHAR(64) PRIMARY KEY,          -- SHA-256 hex (64자)
    device_id       TEXT NOT NULL REFERENCES cellguard.devices(device_id),
    run_id          TEXT,                          -- 실험 중 진단이면 run ID, 아니면 NULL
    started_at      TIMESTAMPTZ NOT NULL,          -- 진단 시작 시각
    finished_at     TIMESTAMPTZ,                   -- 진단 종료 시각
    result          TEXT NOT NULL CHECK (result IN ('PASS','WARN','FAIL')), -- 통과/경고/실패
    payload         JSONB NOT NULL,
    received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT health_payload_object CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT health_schema_version CHECK
        (payload->>'schema_version' = 'selftest_report_v1')
);
-- 장비별 최근 진단 조회용
CREATE INDEX IF NOT EXISTS health_reports_device_time_idx
    ON cellguard.health_reports(device_id, started_at DESC);


-- ---------------------------------------------------------------------
-- diagnostic_records : 기타 진단 로그
--   - 형식 미확정. 센서 필드 같은 걸 임의로 가정하지 말고 payload 그대로 저장.
--   - 중복 판단 키: diagnostic_hash = SHA-256(device_id + 정규화된 JSON)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.diagnostic_records (
    diagnostic_hash  CHAR(64) PRIMARY KEY,
    device_id        TEXT NOT NULL REFERENCES cellguard.devices(device_id),
    run_id           TEXT,
    occurred_at      TIMESTAMPTZ,
    kind             TEXT NOT NULL DEFAULT 'UNKNOWN', -- 진단 종류 (정해진 값 없음)
    payload          JSONB NOT NULL,
    received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT diagnostic_payload_object CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX IF NOT EXISTS diagnostics_device_time_idx
    ON cellguard.diagnostic_records(device_id, received_at DESC);


-- ---------------------------------------------------------------------
-- raw_artifacts : 원시 로그 파일(UART/INA219 JSONL 등)의 "위치 목록"
--   - 파일 내용은 여기 안 들어감. 파일은 스토리지에 먼저 올리고 여기엔 경로·해시만 기록.
--   - (선택 테이블)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.raw_artifacts (
    sha256_hex   CHAR(64) PRIMARY KEY,             -- 파일 SHA-256
    run_id       TEXT,
    -- 파일 종류: raw(UART 원시) / ina219(전류센서) / samples / events
    --            / diagnostics / import_report / other
    kind         TEXT NOT NULL CHECK (kind IN
                 ('raw','ina219','samples','events','diagnostics','import_report','other')),
    storage_uri  TEXT NOT NULL,                    -- 저장 위치 (예: s3://..., file://...)
    size_bytes   BIGINT NOT NULL CHECK (size_bytes >= 0),
    stored_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);


-- ---------------------------------------------------------------------
-- ai_results : 서버 AI 분석 결과 (ai_result_v1)
--   - 서버 AI가 계산한 열화 추세, 잔여 수명(RUL), 오토인코더 분석 결과를 저장.
--   - 분석 결과 원본 JSON은 payload에 통째로 저장.
--     (AI 결과 필드가 확정되지 않았으므로 개별 컬럼으로 분리하지 않음)
--   - 자주 조회하는 장비 ID, 실험 ID, 모델 버전, 분석 시각만 별도 컬럼으로 저장.
--   - 중복 판단 키: result_id. 같은 결과가 다시 오면 덮어쓰지 않고 무시.
--   - run_id는 선택 값. 실험 단위가 아닌 장비 분석 결과도 저장 가능.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.ai_results (
    result_id       TEXT PRIMARY KEY,               -- AI 분석 결과 ID (전역 유일)
    run_id          TEXT,                           -- 분석 대상 실험 ID (없으면 NULL)
    device_id       TEXT NOT NULL
                    REFERENCES cellguard.devices(device_id), -- 분석 대상 장비 ID
    model_version   TEXT NOT NULL,                  -- 분석에 사용한 AI 모델 버전
    analyzed_at     TIMESTAMPTZ NOT NULL,           -- AI 분석 수행 시각
    payload         JSONB NOT NULL,                 -- AI 분석 결과 JSON 전체
    received_at     TIMESTAMPTZ NOT NULL DEFAULT now(), -- Gateway 수신 시각

    -- JSON 객체 형식 및 스키마 버전 확인
    CONSTRAINT ai_result_payload_object
        CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT ai_result_schema_version
        CHECK (payload->>'schema_version' = 'ai_result_v1'),

    -- 별도 컬럼과 payload 안의 식별자가 일치해야 함
    CONSTRAINT ai_result_id_matches
        CHECK (payload->>'result_id' = result_id),
    CONSTRAINT ai_result_device_matches
        CHECK (payload->>'device_id' = device_id),
    CONSTRAINT ai_result_model_matches
        CHECK (payload->>'model_version' = model_version)
);

-- 장비별 최근 AI 분석 결과 조회용
CREATE INDEX IF NOT EXISTS ai_results_device_time_idx
    ON cellguard.ai_results(device_id, analyzed_at DESC);

-- 실험별 AI 분석 결과 조회용
CREATE INDEX IF NOT EXISTS ai_results_run_time_idx
    ON cellguard.ai_results(run_id, analyzed_at DESC);

-- 장비별 열화 추세 및 잔여 수명 조회 최적화 
CREATE INDEX IF NOT EXISTS ai_results_device_kind_idx
ON cellguard.ai_results (
    device_id,
    (payload->'results'->>'kind'),
    analyzed_at DESC
);

-- 실험별 오토인코더 이상 탐지 조회 최적화
CREATE INDEX IF NOT EXISTS ai_results_run_kind_idx
ON cellguard.ai_results (
    run_id,
    (payload->'results'->>'kind'),
    analyzed_at DESC
);


-- ---------------------------------------------------------------------
-- models : MLOps 학습 모델 등록 정보 (model_metadata_v1)
--   - MLOps가 학습 완료한 AI 모델의 버전 및 파일 정보를 저장.
--   - 모델 파일 자체는 DB에 저장하지 않고 별도 스토리지에 보관.
--   - 자주 조회하는 버전, 파일 경로, 해시, 크기만 별도 컬럼으로 저장.
--   - 기타 모델 정보(학습 설정, 성능 지표 등)는 metadata에 JSONB로 저장.
--   - 중복 판단 키: model_version. 동일 버전은 다시 등록할 수 없음.
--   - 모델 등록과 실제 엣지 배포는 별개. 배포 성공 여부는 OTA에서 관리.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.models (
    model_version   TEXT PRIMARY KEY,             -- 모델 버전 (예: v1.0.0)
    model_name TEXT NOT NULL                      -- 모델 이름 (예: residual, fault_classifier, load_classifier)
        CHECK (model_name IN (
            'residual',
            'fault_classifier',
            'load_classifier'
        )),
    filename        TEXT NOT NULL,                -- 원본 모델 파일명
    storage_uri     TEXT NOT NULL UNIQUE,         -- 서버 내 모델 파일 상대 경로
    sha256_hex      CHAR(64) NOT NULL,            -- 모델 파일 SHA-256
    size_bytes      BIGINT NOT NULL
                    CHECK (size_bytes > 0),       -- 모델 파일 크기 (byte)
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb, -- 모델 학습 정보 및 성능 지표
    registered_at   TIMESTAMPTZ NOT NULL DEFAULT now(), -- Gateway 등록 시각

    CONSTRAINT models_metadata_object
        CHECK (jsonb_typeof(metadata) = 'object')
);

-- 최신 등록 모델 조회용
CREATE INDEX IF NOT EXISTS models_registered_idx
    ON cellguard.models(registered_at DESC, model_version DESC);

-- 모델 이름별 최신 등록 모델 조회용
CREATE INDEX IF NOT EXISTS models_name_registered_idx
ON cellguard.models (
    model_name,
    registered_at DESC,
    model_version DESC
);


-- ---------------------------------------------------------------------
-- model_deployment_targets : 모델 종류별 배포 대상 버전 관리
--   - MLOps가 엣지에 배포할 모델 버전을 지정.
--   - 모델 종류별로 하나의 배포 대상 버전을 관리.
--   - 이전 버전으로 변경하여 롤백 가능.
--   - 배포 대상 모델은 models 테이블의 model_version을 참조.
--   - 중복 판단 키: model_name. 동일 모델 종류는 배포 대상 갱신.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.model_deployment_targets (
    model_name      TEXT PRIMARY KEY,             -- 모델 종류 (residual 등)
    model_version   TEXT NOT NULL
                    REFERENCES cellguard.models(model_version), -- 배포 대상 모델 버전
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now() -- 배포 대상 변경 시각
);

-- 모델 종류별 배포 대상 조회
-- model_name PRIMARY KEY 인덱스를 사용하므로 별도 인덱스 생성 불필요


-- ---------------------------------------------------------------------
-- ota_deployments : 엣지 AI 모델 적용 결과 (ota_deployment_v1)
--   - 엣지 OTA 에이전트가 보고한 모델 적용 결과를 저장.
--   - 적용 성공, 실패, 롤백 여부를 기록.
--   - 적용 대상 모델은 models 테이블의 model_version을 참조.
--   - 중복 판단 키: deployment_id. 동일 보고는 중복 저장하지 않음.
--   - 원본 보고 메시지는 payload에 JSONB로 보존.
--   - 모델 적용 자체는 엣지에서 수행하며 Gateway는 결과만 저장.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.ota_deployments (
    deployment_id       TEXT PRIMARY KEY,             -- 배포 시도 고유 ID
    device_id           TEXT NOT NULL
                        REFERENCES cellguard.devices(device_id), -- 엣지 장비 ID
    model_version       TEXT NOT NULL
                        REFERENCES cellguard.models(model_version), -- 적용 대상 모델
    previous_version    TEXT,                         -- 적용 전 모델 버전
    -- 적용 결과: success(새 모델 적용 성공) / failed(모델 적용 실패) / rolled_back(문제 발생 후 이전 모델로 롤백)
    status              TEXT NOT NULL
                        CHECK (status IN ('success', 'failed', 'rolled_back')),
    deployed_at         TIMESTAMPTZ NOT NULL,          -- 적용 결과 발생 시각
    error_message       TEXT,                         -- 실패 또는 롤백 사유
    payload             JSONB NOT NULL,               -- 원본 결과 보고 JSON
    received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT ota_payload_object
        CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT ota_schema_version
        CHECK (payload->>'schema_version' = 'ota_deployment_v1'),
    CONSTRAINT ota_deployment_id_matches
        CHECK (payload->>'deployment_id' = deployment_id),
    CONSTRAINT ota_device_id_matches
        CHECK (payload->>'device_id' = device_id),
    CONSTRAINT ota_model_version_matches
        CHECK (payload->>'model_version' = model_version)
);

-- 장비별 배포 이력 조회
CREATE INDEX IF NOT EXISTS ota_deployments_device_time_idx
    ON cellguard.ota_deployments(device_id, deployed_at DESC);

-- 모델별 배포 결과 조회
CREATE INDEX IF NOT EXISTS ota_deployments_model_time_idx
    ON cellguard.ota_deployments(model_version, deployed_at DESC);


-- ------------------------------------------------------------------------------
-- ai_predictions : 엣지 AI 판정 이벤트 (ai_prediction_v1, 명세 5.4)
--  - 엣지 ②잔차·③분류기·부하 점검 판정이 탐지(detected)·해제(cleared)될 때마다 들어온다.
--  - 중복 판단 키: prediction_id (엣지가 결정적으로 만든다)
--  - 원본 메시지를 payload에 JSONB로 보존
--  - 예전 이름 edge_ai_results. 운영 DB는 게이트웨이 기동 시 src/db/migrations.js 가 이름을 바꾼다.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.ai_predictions (
    prediction_id         TEXT PRIMARY KEY,
    device_id             TEXT NOT NULL
                          REFERENCES cellguard.devices(device_id),
    pack_id               TEXT,
    run_id                TEXT NOT NULL,
    predicted_at          TIMESTAMPTZ NOT NULL,             -- 판정 시각 (timestamp_utc)
    cell_id               SMALLINT CHECK (cell_id BETWEEN 1 AND 4),
    stage                 TEXT,                             -- residual(②) / classifier(③) / load_check
    model_name            TEXT NOT NULL
                          CHECK (model_name IN (
                              'residual',
                              'fault_classifier',
                              'load_classifier'
                          )),
    model_version         TEXT NOT NULL,                    -- 게이트웨이 버전 (예: fault_classifier-v3)
    is_anomaly            BOOLEAN NOT NULL,
    anomaly_score         DOUBLE PRECISION NOT NULL,
    probability           DOUBLE PRECISION,
    predicted_fault_type  TEXT,                             -- 명세의 fault_type (HEAT/LEAK/ESR/ANOMALY/NONE ...)
    protection_requested  BOOLEAN,                          -- 이 판정으로 보호 동작을 요청했는지
    event                 TEXT,                             -- detected / cleared
    payload               JSONB NOT NULL,
    received_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT ai_predictions_payload_object
        CHECK (jsonb_typeof(payload) = 'object'),
    CONSTRAINT ai_predictions_schema_version
        CHECK (payload->>'schema_version' = 'ai_prediction_v1'),
    CONSTRAINT ai_predictions_id_matches
        CHECK (payload->>'prediction_id' = prediction_id),
    CONSTRAINT ai_predictions_device_matches
        CHECK (payload->>'device_id' = device_id)
);

CREATE INDEX IF NOT EXISTS ai_predictions_run_time_idx
    ON cellguard.ai_predictions(run_id, predicted_at DESC);

CREATE INDEX IF NOT EXISTS ai_predictions_device_time_idx
    ON cellguard.ai_predictions(device_id, predicted_at DESC);


-- ------------------------------------------------------------------------------
-- pack_calibrations / pack_calibration_history : 팩 보정값 (MLOps packs.py 가 만든 JSON 그대로)
--  - pack_calibrations: 팩마다 최신 1개 (computed_at 이 가장 늦은 것)
--  - pack_calibration_history: 받은 것 전부
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.pack_calibrations (
    pack_id      TEXT PRIMARY KEY,
    calibration  JSONB NOT NULL,
    computed_at  TIMESTAMPTZ NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pack_calibrations_object CHECK (jsonb_typeof(calibration) = 'object')
);

CREATE TABLE IF NOT EXISTS cellguard.pack_calibration_history (
    id           BIGSERIAL PRIMARY KEY,
    pack_id      TEXT NOT NULL,
    calibration  JSONB NOT NULL,
    computed_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pack_calibration_history_object CHECK (jsonb_typeof(calibration) = 'object')
);

CREATE INDEX IF NOT EXISTS pack_calibration_history_pack_idx
    ON cellguard.pack_calibration_history(pack_id, computed_at DESC);


-- ------------------------------------------------------------------------------
-- admin_users : 대시보드 관리자 계정 (명세 2.1·6.1)
--  - password_hash: scrypt (형식 scrypt$N$r$p$salt$hash, base64url)
--  - 계정 만들기: node scripts/create-admin.js <username>
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.admin_users (
    id             BIGSERIAL PRIMARY KEY,
    username       TEXT NOT NULL UNIQUE,
    password_hash  TEXT NOT NULL,
    role           TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','viewer')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at  TIMESTAMPTZ
);


-- ------------------------------------------------------------------------------
-- influx_sync_failures : InfluxDB 재동기화가 영구 오류(4xx 등)로 실패한 샘플
--  - telemetry_samples 를 ALTER 하지 않으려고 따로 둔다.
--  - attempts 가 INFLUX_RESYNC_MAX_ATTEMPTS 이상이면 재동기화에서 건너뛴다.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cellguard.influx_sync_failures (
    run_id           TEXT NOT NULL,
    sample_at        TIMESTAMPTZ NOT NULL,
    attempts         INTEGER NOT NULL DEFAULT 0,
    last_error       TEXT,
    last_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, sample_at)
);
