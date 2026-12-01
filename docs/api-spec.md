# CellGuard Gateway REST API 명세

Base URL: `/api/v1` (로컬 `http://localhost:3000/api/v1`)
요청·응답 본문은 JSON(UTF-8), 시각은 ISO 8601 UTC 입니다.

## 0. 공통

### 0.1 인증 (계약 F)

모든 요청은 `Authorization: Bearer <토큰>` 헤더로 인증합니다. 토큰은 세 종류입니다.

| 주체 | 토큰 | 발급 |
|---|---|---|
| admin | 관리자 JWT (HS256, 기본 12시간) | `POST /auth/login` |
| mlops | `MLOPS_API_TOKEN` | 서버 환경변수 (MLOps 서버가 사용) |
| edge | `EDGE_API_TOKEN` | 서버 환경변수 (Pi 엣지가 사용) |

관리자 계정의 역할은 `admin`(읽기·쓰기)과 `viewer`(읽기만)입니다.

**AUTH_REQUIRED** (기본 `true`)

- `true`: 아래 표의 모든 규칙을 적용합니다.
- `false`: "항상" 표시가 있는 API 만 인증하고, 나머지(대시보드 읽기·제어 명령)는 토큰 없이 통과합니다. 관리자 계정을 만들기 전 단계적 적용용입니다.

| API | 허용 주체 | AUTH_REQUIRED=false 에서도 |
|---|---|---|
| `POST /auth/login`, `POST /auth/logout`, `GET /health` | 공개 | - |
| `GET /auth/me` | admin | 항상 |
| `POST /models`, `POST /ai/results`, `PUT /ota/targets/:model_name`, `PUT /packs/:pack_id/calibration` | mlops | 항상 |
| `POST /ota/deployments` | edge | 항상 |
| `GET /datasets/export`, `GET /telemetry` | mlops, admin | 항상 |
| `GET|POST /mlops/*` | admin (viewer 는 GET 만) | 항상 |
| `GET /ota/*`, `GET /packs/:pack_id/calibration` | admin, mlops, edge | |
| 그 밖의 GET | admin, mlops | |
| 그 밖의 쓰기 (`POST /devices/:id/commands` 등) | admin (viewer 불가) | |

| 상태 | code | 의미 |
|---|---|---|
| 401 | `UNAUTHORIZED` | 토큰 없음·틀림 (`WWW-Authenticate: Bearer`) |
| 401 | `TOKEN_EXPIRED` | 관리자 JWT 만료 → 다시 로그인 |
| 403 | `FORBIDDEN` | 토큰은 맞지만 이 API 권한 없음 |
| 503 | `AUTH_NOT_CONFIGURED` | 이 API 에 필요한 비밀값(JWT_SECRET 등)이 서버에 없음 |

### 0.2 오류 형식

새로 추가한 API 와 인증 오류는 다음 형식입니다.

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "...", "detail": {} } }
```

기존 일부 API(모델 등록, OTA, AI 결과 등록, 데이터 조회)는 `{ "error": "메시지" }` 형식을 그대로 씁니다.

### 0.3 공통 파라미터

- ID(`device_id`, `run_id`, `pack_id` 등): 영문·숫자·`_.:-`, 1~128자
- 목록 API 의 `offset`(기본 0), `limit`(기본 100, 최대 1000), `include_payload`(`true|false`, 기본 false)
- `from`/`to`: ISO 8601. `from < to`

---

## 1. 인증

### POST /auth/login

```json
{ "username": "admin", "password": "..." }
```

200

```json
{
  "access_token": "<JWT>",
  "token_type": "Bearer",
  "expires_in": 43200,
  "user": { "username": "admin", "role": "admin" }
}
```

- 400 형식 오류, 401 아이디·비밀번호 불일치(어느 쪽이 틀렸는지 알려주지 않음)
- 429 `TOO_MANY_ATTEMPTS` + `Retry-After`: 같은 IP·계정 15분에 5회, 같은 IP 15분에 30회 실패 시
- 503 `JWT_SECRET` 미설정

### GET /auth/me

200 `{ "user": { "username", "role", "last_login_at" }, "expires_at": "..." }`

### POST /auth/logout

204. JWT 는 서버에 저장하지 않으므로 클라이언트가 토큰을 지웁니다.

---

## 2. 시스템 (계약 G)

### GET /health

200 `{ "status": "ok", "service": "cellguard-gateway" }` (`/health` 도 동일, 인증 없음)

### GET /system/metrics

관리 콘솔용 서버 상태. 5초 동안 캐시합니다.

```json
{
  "collected_at": "...",
  "host": {
    "hostname": "...", "uptime_s": 0,
    "cpu": { "cores": 2, "loadavg": [0.1, 0.2, 0.3] },
    "memory": { "total_bytes": 0, "available_bytes": 0, "used_ratio": 0.5 },
    "disk": { "path": "/", "total_bytes": 0, "used_bytes": 0, "available_bytes": 0, "used_ratio": 0.4 }
  },
  "gateway": { "pid": 1, "node_version": "v22", "uptime_s": 0,
               "memory": { "rss_bytes": 0, "heap_used_bytes": 0, "heap_total_bytes": 0 } },
  "dependencies": {
    "postgres": { "status": "up", "latency_ms": 3 },
    "influxdb": { "status": "up", "latency_ms": 5 },
    "mqtt": { "status": "up" },
    "mlops": { "status": "unconfigured" }
  }
}
```

`status`: `up` | `down`(+`error`) | `unconfigured`. 각 점검은 2초 제한. 디스크 경로는 `DISK_PATH`(기본 `/`).

### GET|POST /mlops/{path}

MLOps 서버(`MLOPS_URL`)로 전달하는 프록시. **관리자 JWT 필수**(viewer 는 GET 만).

- 예: `GET /api/v1/mlops/health` → `${MLOPS_URL}/health`, 쿼리 문자열 그대로 전달
- 클라이언트의 `Authorization`·쿠키는 전달하지 않습니다. `Accept`, `Content-Type` 만 전달
- POST 본문은 JSON 만(그 외 415). 다른 메서드는 405
- 응답 상태·본문을 그대로 돌려줌 (최대 5MB, `Content-Type`·`Cache-Control`·`Content-Disposition` 헤더 전달)
- 503 `MLOPS_NOT_CONFIGURED`, 504 `UPSTREAM_TIMEOUT`(`MLOPS_PROXY_TIMEOUT_MS`, 기본 15초), 502 `UPSTREAM_UNAVAILABLE`/`UPSTREAM_TOO_LARGE`, 400 경로 오류(`..` 등)

---

## 3. MLOps 연동

### GET /telemetry

AI 분석용 텔레메트리(InfluxDB). mlops·admin.

| 파라미터 | 필수 | 설명 |
|---|---|---|
| start, end | O | ISO 8601 |
| device_id, run_id | | 필터 |
| limit | | 1~1000, 기본 1000 |

### GET /datasets/export

재학습용 원본 데이터(PostgreSQL). mlops·admin.

| 파라미터 | 필수 | 설명 |
|---|---|---|
| start, end | O | ISO 8601 |
| device_id, run_id | | 필터 |
| limit | | 텔레메트리 행 수 1~10000, 기본 1000 |

```json
{
  "schema_version": "cellguard_dataset_export_v1",
  "label_included": false,
  "counts": { "telemetry": 0, "runs": 0, "fault_events": 0, "diagnostics": 0, "ai_predictions": 0, "ai_results": 0 },
  "data": { "samples": [], "runs": [], "fault_events": [], "diagnostics": [], "ai_predictions": [], "ai_results": [] }
}
```

`ai_predictions`(엣지 AI 판정), `ai_results`(서버 AI 결과)는 내보낸 실험(run)과 시간 범위에 해당하는 것만 들어갑니다.

### POST /ai/results

서버 AI 분석 결과 등록(`ai_result_v1`). mlops. 201(같은 result_id 재전송은 200), 저장 후 WebSocket `ai_result` 전송.

### POST /models

모델 파일 등록. mlops. `multipart/form-data`

| 필드 | 설명 |
|---|---|
| file | 모델 파일 (최대 50MB). 확장자 `.onnx .tflite .pt .pth .bin .zip .json .npz .npy` |
| model_name | `residual` \| `fault_classifier` \| `load_classifier` |
| model_version | `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` |
| metadata | (선택) JSON 객체 문자열 — metrics, gate_passed, package_sha256 등. OTA 응답에 그대로 실림 |

201: 등록된 모델 정보(sha256, size_bytes 등). 같은 이름·버전이 있으면 409.

---

## 4. OTA (계약 A)

### PUT /ota/targets/:model_name

배포 대상 버전 지정·롤백. mlops. 본문 `{ "model_version": "..." }` → 200, 등록되지 않은 버전이면 404.

### GET /ota/targets/:model_name?current_version=...

엣지가 업데이트 여부를 확인. admin·mlops·edge.

```json
{
  "model_name": "fault_classifier",
  "update_available": true,
  "current_version": "fault_classifier-v2",
  "target_model": {
    "model_version": "fault_classifier-v3",
    "sha256_hex": "<64 hex>",
    "size_bytes": 12345,
    "download_url": "/api/v1/ota/models/fault_classifier-v3/download",
    "metadata": { "gate_passed": true, "package_sha256": "...", "metrics": {} }
  }
}
```

같은 버전이면 `update_available: false`, `target_model: null`. 대상 미지정 404.
`metadata` 는 모델 등록 때 받은 JSON(없으면 `{}`).

### GET /ota/models/:model_version/download

모델 파일. admin·mlops·edge. 헤더 `X-Model-Name`, `X-Model-Version`, `X-Model-SHA256`.

### POST /ota/deployments

엣지의 OTA 적용 결과(`ota_deployment_v1`). edge. 장비가 처음 보이면 `devices` 에 등록합니다.
저장 후 WebSocket `ota_status` 전송.

### GET /ota/deployments, GET /devices/:device_id/ota/deployments

OTA 이력. 파라미터 `device_id`, `model_name`, `model_version`, `status`(`success|failed|rolled_back`), `from`, `to`, `include_payload`, `offset`, `limit`.

---

## 5. 팩 보정값 (계약 A)

### PUT /packs/:pack_id/calibration

MLOps 가 계산한 팩 보정값 저장. mlops. 본문은 JSON 객체(최대 256KB). 본문에 `pack_id` 가 있으면 경로와 같아야 합니다.

```json
{ "pack_id": "PACK-01", "computed_at": "2026-11-30T00:00:00Z", "...": "보정값" }
```

- 이력(`pack_calibration_history`)에는 항상 쌓고, 최신값(`pack_calibrations`)은 `computed_at` 이 더 새로울 때만 바꿉니다.
- `computed_at` 이 없으면 `created_at`, 그것도 없으면 받은 시각.

200 `{ "pack_id": "PACK-01", "updated": true, "computed_at": "...", "updated_at": "..." }`

### GET /packs/:pack_id/calibration

최신 보정값(PUT 으로 받은 JSON 그대로). admin·mlops·edge. 없으면 404.

---

## 6. 장비·실험

| Method | Endpoint | 파라미터 |
|---|---|---|
| GET | /devices | `online_only`(true\|false), `offset`, `limit` |
| GET | /devices/:device_id | |
| GET | /devices/:device_id/runs | `status`(OPEN\|FINISHED\|ABORTED), `source_group`(synthetic\|measured\|mixed), `from`, `to`, `offset`, `limit` |
| GET | /devices/:device_id/health | 장비 상태 요약 |
| GET | /runs | `device_id`, `pack_id`, `scenario_id`, `status`, `from`, `to`, `offset`, `limit` |
| GET | /runs/:run_id | |
| GET | /runs/:run_id/summary | 실험 통계 |

`devices` 에는 장비가 보고한 `firmware_version`, `hardware_revision` 이 들어갑니다(텔레메트리·이벤트·AI 판정에 있으면 갱신).

실험(run) 상태 (계약 C)

- `OPEN`: 진행 중. 같은 장비에서 새 실험이 시작되면 이전 OPEN 실험을 닫습니다.
- `FINISHED`: 정상 종료, `ABORTED`: 마지막 샘플이 트립 상태(`trip_reason` 이 NONE/0/OK 가 아님)로 끝남.
- `source_group`: 샘플 `source` 가 모두 synthetic 이면 `synthetic`, 모두 measured_* 이면 `measured`, 섞이면 `mixed`.

## 7. 텔레메트리

| Method | Endpoint | 설명 |
|---|---|---|
| GET | /runs/:run_id/telemetry | 실험 텔레메트리 |
| GET | /runs/:run_id/telemetry/latest | 최신 1개 |
| GET | /telemetry/aggregate | 장비·팩 단위 구간 집계 (`device_id` 또는 `pack_id`, `from`·`to` 필수) |

| 파라미터 | 설명 |
|---|---|
| from, to | ISO 8601 UTC(`Z`). 실험 조회는 실험의 첫·마지막 샘플 시각으로 잘라서 조회 |
| resolution | `raw`(기본, aggregate 는 `1m`) \| `1s` \| `10s` \| `1m` \| `5m` |
| agg | `mean`(기본) \| `min` \| `max` \| `last` |
| cell | 1~4 (해당 셀 값만) |
| fields | 쉼표 구분 필드 목록 |
| include_missing | `true`(기본) \| `false` — MISSING_TELEMETRY 행 포함 여부 |
| limit | 1~20000, 기본 2000 |

- 2시간 이하 `1s|10s|1m` 평균은 PostgreSQL, 나머지는 InfluxDB 에서 읽습니다. 같은 조건은 5초 캐시.
- InfluxDB 조회 시간 제한 `INFLUXDB_QUERY_TIMEOUT_MS`(기본 20초). 실패 시 503.

## 8. 이벤트·진단

| Method | Endpoint | 파라미터 |
|---|---|---|
| GET | /events | `run_id`, `device_id`, `event_type`, `fault_type`, `cell_id`, `from`, `to`, `include_payload`, `offset`, `limit` |
| GET | /runs/:run_id/timeline | 실험의 이벤트·AI 판정 타임라인 |
| GET | /devices/:device_id/health-reports | `result`(PASS\|WARN\|FAIL), `from`, `to`, `offset`, `limit` |
| GET | /runs/:run_id/health-reports | 동일 |
| GET | /health-reports/:report_hash | |
| GET | /devices/:device_id/diagnostics | `kind`, `run_id`, `from`, `to`, `offset`, `limit` |
| GET | /diagnostics/:diagnostic_hash | |

## 9. AI 판정·결과 (계약 B)

### 엣지 AI 판정 (`ai_predictions`)

| Method | Endpoint |
|---|---|
| GET | /devices/:device_id/ai-predictions |
| GET | /runs/:run_id/ai-predictions |

파라미터: `model_name`, `model_version`, `is_anomaly`, `predicted_fault_type`(NONE, ESR, LEAK, HEAT, SENSOR, UART, I2C, ANOMALY), `from`, `to`, `include_payload`, `offset`, `limit`

항목: `prediction_id, device_id, pack_id, run_id, cell_id, predicted_at, stage, model_name, model_version, is_anomaly, anomaly_score, probability, predicted_fault_type, protection_requested, event, received_at` (+ `payload`)

엣지는 MQTT `cellguard/v1/{device_id}/events` 로 `ai_prediction_v1` 을 보냅니다. 저장 후 WebSocket `ai` 토픽으로 `ai_prediction` 이 나갑니다.

### 서버 AI 결과 (`ai_results`)

| Method | Endpoint | 파라미터 |
|---|---|---|
| GET | /devices/:device_id/ai-results | `model_version`, `kind`(degradation\|rul\|anomaly), `from`, `to`, `include_payload`, `offset`, `limit` |
| GET | /runs/:run_id/ai-results | 동일 |
| GET | /ai-results/:result_id | |
| GET | /devices/:device_id/degradation | 최신 열화 결과 |
| GET | /devices/:device_id/rul | 최신 RUL |
| GET | /runs/:run_id/anomalies | 실험의 이상 결과 |

## 10. 모델

| Method | Endpoint | 파라미터 |
|---|---|---|
| GET | /models | `model_name`, `offset`, `limit` |
| GET | /models/latest | `model_name` (필수) |
| GET | /models/:model_version | |

## 11. 장비 제어

### POST /devices/:device_id/commands

관리자 JWT(admin 역할) **와** `X-Command-Pin: <COMMAND_PIN>` 헤더가 모두 필요합니다. MQTT `cellguard/v1/{device_id}/command` 로 전달 후 202.

| command | 추가 필드 |
|---|---|
| `mode` | `mode`: demo \| hold \| discharge \| passive, `target_mv`(선택, 150~950) |
| `charge`, `discharge` | `target_mv`(선택) |
| `inject` | `kind`: heat \| leak \| esr, `cell`: 1~4, `ai_cutoff`(기본 true) |
| `reset_history` | |

- 503 `COMMANDS_DISABLED`(COMMAND_PIN 미설정), 401 PIN 불일치, 404 모르는 장비
- 429: 같은 장비에 1초 안에 다시 보냄, 또는 1분에 PIN 20회 이상 실패

### GET /devices/:device_id/commands/last

최근 30분의 COMMAND_ACK 최대 5건 `{ device_id, items: [{ received_at, ok, command, message }] }`
