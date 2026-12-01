# 🔋 CellGuard API Gateway

CellGuard는 배터리 셀의 상태를 실시간으로 모니터링하고 AI 기반 이상 탐지, 열화 분석 및 잔여 수명 예측을 수행하는 IoT 시스템입니다.

API Gateway는 하드웨어, 데이터베이스, MLOps, 웹 대시보드를 연결하는 중앙 서버로, 데이터 수집·검증·저장, REST API, WebSocket 통신 및 OTA 모델 배포를 담당합니다.

## 1. System Architecture

```mermaid
flowchart LR
    A[Arduino Nano] <-->|UART| B[Raspberry Pi Zero 2 WH]
    B <-->|MQTT| C[Mosquitto]
    C <-->|MQTT| D[API Gateway]
    D <--> E[(PostgreSQL)]
    D <--> F[(InfluxDB)]
    D <-->|REST API| G[MLOps]
    D <-->|REST API / WebSocket| H[Web Dashboard]
    B <-->|OTA API| D
```

| Component | Role |
|---|---|
| Hardware | 배터리 상태 측정, 이상 탐지 및 보호 동작 |
| Mosquitto | MQTT 메시지 중개 |
| API Gateway | 데이터 수집·검증·저장 및 서비스 간 인터페이스 제공 |
| PostgreSQL | 원본 데이터, 이벤트, AI 분석 결과 및 모델 배포 이력 저장 |
| InfluxDB | 시계열 측정 데이터 저장 및 조회 |
| MLOps | AI 모델 학습·분석·등록 및 배포 대상 관리 |
| Web Dashboard | 실시간 모니터링, 데이터 시각화 및 장비 제어 |

## 2. Tech Stack

| Category | Technology |
|---|---|
| Language | JavaScript |
| Runtime | Node.js 22 (Docker) |
| Framework | Express 5 |
| Message Broker | Eclipse Mosquitto 2 |
| Communication | MQTT, REST API, WebSocket |
| Validation | AJV, JSON Schema Draft 2020-12 |
| Database | PostgreSQL 17, InfluxDB 2.7 |
| File Upload | Multer |
| Authentication | Bearer Token, Command PIN |
| Infrastructure | Docker, Docker Compose |
| Target Environment | Raspberry Pi 4 |
| Version Control | Git, GitHub |

## 3. Main Features

### 3.1 MQTT 데이터 수집 및 검증

- MQTT 기반 배터리 측정 데이터 수신
- QoS 1 기반 메시지 전달
- JSON Schema 기반 메시지 유효성 검증
- Topic과 Payload의 device_id 일치 여부 확인
- 메시지 유형별 분류 및 저장
- MQTT 연결 상태 관리 및 자동 재연결
- 웹 대시보드 제어 명령 발행

### 3.2 데이터베이스 연동 및 데이터 신뢰성

- PostgreSQL 기반 원본 데이터 및 운영 이력 저장
- InfluxDB 기반 시계열 데이터 저장
- UNIQUE 제약조건을 활용한 중복 저장 방지
- PostgreSQL과 InfluxDB 간 데이터 일관성 관리
- InfluxDB 저장 실패 데이터 자동 재동기화
- 장비·실험·측정 데이터 간 관계 관리

### 3.3 AI 및 MLOps 연동

- 기간별 텔레메트리 데이터 조회
- AI 학습용 데이터 추출
- 측정값 품질 및 유효성 정보 제공
- 엣지 AI 이상 판정 결과 수신 및 저장
- 서버 AI 분석 결과 검증 및 저장
- 장비별 열화 추세 분석 결과 조회
- 장비별 잔여 수명(RUL) 예측 결과 조회
- 실험별 오토인코더 이상 탐지 결과 조회
- AI 모델 파일 등록 및 버전 관리

### 3.4 OTA 모델 배포

- Pull 방식 OTA 모델 배포
- 모델별 배포 대상 버전 지정
- 배포 대상 모델 정보 조회
- 모델 파일 업로드 및 다운로드
- SHA-256 해시 기반 파일 무결성 검증
- 모델 적용 성공·실패 및 롤백 이력 관리
- 배포 대상 버전 변경을 통한 이전 모델 선택 지원

### 3.5 웹 대시보드 연동

- 장비 목록 및 상세 정보 조회
- 실험 목록, 상세 정보 및 요약 통계 조회
- 실시간 및 과거 텔레메트리 조회
- 기간별 측정 데이터 집계
- 이상 이벤트 및 실험 타임라인 조회
- 자가진단 결과 및 진단 로그 조회
- AI 분석 결과 및 모델 정보 조회
- OTA 배포 이력 조회
- WebSocket 기반 실시간 데이터 전달
- 장비 Online/Offline 상태 자동 감지

### 3.6 장비 제어

- 웹 대시보드에서 MQTT 기반 제어 명령 발행
- 장비 동작 모드 변경
- 충전 및 방전 명령 전달
- 고장 재현 명령 전달
- 이력 초기화 명령 전달
- 장비의 명령 처리 결과(COMMAND_ACK) 조회
- PIN 인증 및 요청 빈도 제한

## 4. Project Structure

```text
api-gateway/
├── docker/
│   ├── mosquitto/
│   │   └── mosquitto.conf
│   └── postgres/
│       └── init/
│           └── cellguard_schema.sql
├── docs/
│   ├── README.md
│   ├── api-spec.md
│   └── websocket-spec.md
├── schemas/
│   ├── normalized_sample_v1.schema.json
│   ├── fault_event_v1.schema.json
│   ├── selftest_report_v1.schema.json
│   ├── diagnostic_record_v1.schema.json
│   ├── ai_prediction_v1.schema.json
│   ├── ai_result_v1.schema.json
│   └── ota_deployment_v1.schema.json
├── scripts/
│   ├── mockHardware_v1.js
│   ├── mockHardware_v2.js
│   ├── mockAiPrediction.js
│   ├── verifyTelemetryConsistency.js
│   ├── verifyTelemetryDuplicate.js
│   └── *-test.json
├── src/
│   ├── db/
│   │   ├── postgres.js
│   │   ├── influx.js
│   │   ├── telemetryRepository.js
│   │   ├── influxTelemetryRepository.js
│   │   ├── 기타 Repository 파일
│   │   └── web/
│   ├── middleware/
│   │   └── tokenAuth.js
│   ├── mqtt/
│   │   ├── mqttClient.js
│   │   └── schemaValidator.js
│   ├── routes/
│   │   ├── aiDataRoutes.js
│   │   ├── aiResultRoutes.js
│   │   ├── modelRoutes.js
│   │   ├── otaRoutes.js
│   │   └── web/
│   ├── utils/
│   │   └── memoAsync.js
│   └── websocket/
│       ├── wsServer.js
│       └── deviceStatusMonitor.js
├── storage/
│   └── models/
├── .env.example
├── .gitignore
├── cellguard_influx_schema.md
├── compose.yaml
├── Dockerfile
├── package.json
├── package-lock.json
├── server.js
└── README.md
```

| Directory | Description |
|---|---|
| docker/ | 데이터베이스 초기화 및 MQTT Broker 설정 |
| docs/ | API 및 통신 명세서 |
| schemas/ | 메시지 유효성 검증용 JSON Schema |
| scripts/ | 모의 데이터 생성 및 저장 검증 테스트 |
| src/db/ | 데이터베이스 연결 및 저장·조회 로직 |
| src/db/web/ | 웹 대시보드 전용 데이터 조회 및 집계 |
| src/middleware/ | API 인증 미들웨어 |
| src/mqtt/ | MQTT 메시지 수신·검증·발행 |
| src/routes/ | MLOps 및 OTA REST API |
| src/routes/web/ | 웹 대시보드 REST API |
| src/utils/ | 공통 유틸리티 및 캐싱 |
| src/websocket/ | WebSocket 연결 및 장비 상태 관리 |
| storage/ | AI 모델 파일 저장 |

## 5. MQTT Interface

### Topic Format

```text
cellguard/v1/{device_id}/{message_type}
```

### Subscribe Topics

| Message Type | Schema | Description |
|---|---|---|
| telemetry | normalized_sample_v1 | 배터리 측정 데이터 |
| events | fault_event_v1 | 이상 및 보호 동작 이벤트 |
| events | ai_prediction_v1 | 엣지 AI 판정 결과 |
| selftest | selftest_report_v1 | 하드웨어 자가진단 결과 |
| diagnostics | diagnostic_record_v1 | 시스템 진단 로그 |

엣지 AI 판정 결과는 events 토픽으로 수신하며, schema_version에 따라 일반 이상 이벤트와 구분합니다.

### Publish Topic

| Topic | Description |
|---|---|
| cellguard/v1/{device_id}/command | 웹 대시보드의 장비 제어 명령 전달 |

### MQTT Configuration

| Configuration | Value |
|---|---|
| QoS | 1 |
| Reconnect Period | 2,000ms |
| Client ID | cellguard-gateway-{process.pid} |
| Subscribe Filter | cellguard/v1/+/{message_type} |
| Authentication | 환경변수 기반 계정·비밀번호 설정 지원 |

Mosquitto 는 익명 접속을 막고(`allow_anonymous false`, `password_file`) 외부 장비용 TLS 1.3 리스너(8883)를 엽니다. 설정 방법은 [12.5 MQTT 브로커 인증·TLS](#125-mqtt-브로커-인증tls) 참고.

## 6. Database

### 6.1 PostgreSQL

Schema: `cellguard`

| Table | Description |
|---|---|
| devices | 장비 정보 및 마지막 수신 시각 |
| packs | 배터리 팩 정보 |
| runs | 실험 정보 |
| telemetry_samples | 원본 텔레메트리 데이터 |
| fault_events | 이상 및 보호 동작 이벤트 |
| health_reports | 하드웨어 자가진단 결과 |
| diagnostic_records | 시스템 진단 로그 |
| raw_artifacts | 원본 아티팩트 정보 |
| ai_predictions | 엣지 AI 판정 결과 (예전 이름 edge_ai_results) |
| pack_calibrations | 팩별 최신 보정값 (+ pack_calibration_history 이력) |
| admin_users | 관리자 계정 (scrypt 해시) |
| influx_sync_failures | InfluxDB 재동기화 실패 기록 (재시도 간격·횟수) |
| ai_results | 서버 AI 분석 결과 |
| models | AI 모델 및 버전 정보 |
| model_deployment_targets | 모델별 배포 대상 버전 |
| ota_deployments | OTA 모델 배포 이력 |
| run_summary_state | 실험별 증분 집계 상태 |

run_summary_state 테이블은 실험 통계 집계 로직에서 생성 및 관리합니다.

`docker/postgres/init/cellguard_schema.sql` 은 DB 를 처음 만들 때만 실행됩니다. 이미 데이터가 있는 DB 는 게이트웨이가 기동할 때 `src/db/migrations.js` 가 같은 변경(테이블 이름 변경, 새 테이블·컬럼)을 idempotent 하게 적용합니다. 실패하면 게이트웨이는 종료하고 컨테이너가 재시작됩니다.

### 6.2 InfluxDB

| Configuration | Value |
|---|---|
| Organization | cellguard |
| Bucket | cellguard_telemetry |
| Measurement | cellguard_telemetry |
| Tags | device_id, pack_id, run_id |
| Fields | 셀별 전압·온도, 팩 전류, 측정 품질 등 |
| Timestamp | timestamp_utc |
| Precision | ns |

상세 스키마: [cellguard_influx_schema.md](./cellguard_influx_schema.md)

## 7. REST API

Base URL: `/api/v1`

### 7.1 System

| Method | Endpoint | Description |
|---|---|---|
| GET | /health | Gateway 서버 응답 상태 확인 |
| POST | /auth/login | 관리자 로그인 (JWT 발급) |
| GET | /auth/me | 로그인한 관리자 정보 |
| POST | /auth/logout | 로그아웃 |
| GET | /system/metrics | 서버·의존 서비스 상태 (관리 콘솔) |
| GET, POST | /mlops/* | MLOps 서버 프록시 (관리자 전용) |

### 7.2 AI & MLOps

| Method | Endpoint | Description |
|---|---|---|
| GET | /telemetry | AI 분석용 텔레메트리 조회 |
| GET | /datasets/export | 학습용 데이터 추출 |
| POST | /ai/results | 서버 AI 분석 결과 등록 |
| POST | /models | AI 모델 파일 및 메타데이터 등록 |
| PUT | /packs/:pack_id/calibration | 팩 보정값 저장 |
| GET | /packs/:pack_id/calibration | 팩 보정값 조회 (엣지 포함) |

### 7.3 OTA

| Method | Endpoint | Description |
|---|---|---|
| GET | /ota/targets/:model_name | 배포 대상 모델 조회 |
| PUT | /ota/targets/:model_name | 모델별 배포 대상 버전 지정 |
| GET | /ota/models/:id/download | 모델 파일 다운로드 |
| POST | /ota/deployments | OTA 적용 결과 등록 |

### 7.4 Web — Device

| Method | Endpoint | Description |
|---|---|---|
| GET | /devices | 장비 목록 조회 |
| GET | /devices/:device_id | 장비 상세 조회 |
| GET | /devices/:device_id/runs | 장비별 실험 목록 조회 |
| GET | /devices/:device_id/health | 장비 상태 조회 |

### 7.5 Web — Run

| Method | Endpoint | Description |
|---|---|---|
| GET | /runs | 전체 실험 목록 조회 |
| GET | /runs/:run_id | 실험 상세 조회 |
| GET | /runs/:run_id/summary | 실험 요약 통계 조회 |

### 7.6 Web — Telemetry

| Method | Endpoint | Description |
|---|---|---|
| GET | /runs/:run_id/telemetry | 실험별 측정 데이터 조회 |
| GET | /runs/:run_id/telemetry/latest | 실험별 최신 측정 데이터 조회 |
| GET | /telemetry/aggregate | 측정 데이터 집계 조회 |

### 7.7 Web — Event

| Method | Endpoint | Description |
|---|---|---|
| GET | /events | 이상 이벤트 목록 조회 |
| GET | /runs/:run_id/timeline | 실험별 이벤트 타임라인 조회 |

### 7.8 Web — Health & Diagnostics

| Method | Endpoint | Description |
|---|---|---|
| GET | /devices/:device_id/health-reports | 장비별 자가진단 결과 조회 |
| GET | /health-reports/:report_hash | 자가진단 상세 조회 |
| GET | /runs/:run_id/health-reports | 실험별 자가진단 결과 조회 |
| GET | /devices/:device_id/diagnostics | 장비별 진단 로그 조회 |
| GET | /diagnostics/:diagnostic_hash | 진단 로그 상세 조회 |

### 7.9 Web — AI Results

| Method | Endpoint | Description |
|---|---|---|
| GET | /devices/:device_id/ai-results | 장비별 서버 AI 분석 결과 조회 |
| GET | /runs/:run_id/ai-results | 실험별 서버 AI 분석 결과 조회 |
| GET | /ai-results/:result_id | AI 분석 결과 상세 조회 |
| GET | /devices/:device_id/degradation | 장비별 열화 추세 조회 |
| GET | /devices/:device_id/rul | 장비별 잔여 수명 예측 결과 조회 |
| GET | /runs/:run_id/anomalies | 실험별 오토인코더 이상 탐지 결과 조회 |
| GET | /devices/:device_id/ai-predictions | 장비별 엣지 AI 판정 결과 조회 |
| GET | /runs/:run_id/ai-predictions | 실험별 엣지 AI 판정 결과 조회 |

### 7.10 Web — Model & OTA

| Method | Endpoint | Description |
|---|---|---|
| GET | /models | AI 모델 목록 조회 |
| GET | /models/latest | 최신 모델 정보 조회 |
| GET | /models/:model_version | 모델 버전별 상세 조회 |
| GET | /devices/:device_id/ota/deployments | 장비별 OTA 배포 이력 조회 |
| GET | /ota/deployments | 전체 OTA 배포 이력 조회 |

### 7.11 Web — Command

| Method | Endpoint | Description |
|---|---|---|
| POST | /devices/:device_id/commands | 장비 제어 명령 발행 |
| GET | /devices/:device_id/commands/last | 최근 장비 명령 처리 결과 조회 |

총 47개의 HTTP API를 제공하며, 상세 요청 및 응답 형식은 API 명세서를 참고합니다.

- [REST API Specification](./docs/api-spec.md)

## 8. WebSocket Interface

### Connection

```text
ws://localhost:3000/api/v1/ws
```

### Topics

| Subscription Topic | Message Type | Description |
|---|---|---|
| telemetry | telemetry | 실시간 배터리 측정값 |
| events | event | 이상 및 보호 동작 이벤트 |
| ai | ai_prediction | 엣지 AI 판정 결과 |
| ai | ai_result | 서버 AI 분석 결과 |
| device_status | device_status | 장비 연결 상태 변경 |
| ota | ota_status | OTA 모델 배포 결과 |

### Subscribe

```json
{
  "action": "subscribe",
  "topics": ["telemetry", "ai", "device_status"],
  "filter": {
    "device_id": "device001"
  }
}
```

device_id 및 run_id 기반 필터링을 지원합니다.

### Unsubscribe

```json
{
  "action": "unsubscribe",
  "topics": ["telemetry"]
}
```

### Ping

```json
{
  "action": "ping"
}
```

### Server Message Format

```json
{
  "type": "telemetry",
  "ts": "2026-11-27T00:00:00.000Z",
  "data": {}
}
```

### Connection Management

- 클라이언트별 독립적인 구독 상태 관리
- 구독 토픽 및 필터 유효성 검증
- 최대 동시 연결 50개
- 최대 수신 메시지 크기 16KB
- 30초 주기 Heartbeat
- 비정상 연결 자동 종료
- 전송 버퍼가 1MB를 초과하는 느린 클라이언트 연결 종료

### Device Status Monitoring

- PostgreSQL의 last_seen_at 기반 연결 상태 판단
- 기본 Online 판단 기준: 마지막 수신 후 10초 이내
- 1초 주기 장비 연결 상태 확인
- 최초 상태 확인 및 상태 변경 시 WebSocket 메시지 발행

상세 명세: [WebSocket Specification](./docs/websocket-spec.md)

## 9. AI & OTA Workflow

```mermaid
flowchart TD
    A[Telemetry 수집] --> B[PostgreSQL / InfluxDB]
    B --> C[Gateway 학습 데이터 API]
    C --> D[MLOps 학습 및 분석]
    D --> E[AI 분석 결과 등록]
    D --> F[AI 모델 등록]
    F --> G[배포 대상 버전 지정]
    G --> H[Edge OTA Agent 버전 조회]
    H --> I[모델 다운로드]
    I --> J[Edge 모델 적용]
    J --> K[OTA 결과 보고]
    E --> L[Web Dashboard]
    K --> L
```

### AI Result Types

| Kind | Scope | Description |
|---|---|---|
| degradation | Device | 배터리 열화 추세 분석 |
| rul | Device | 잔여 수명 예측 |
| anomaly | Run | 실험별 오토인코더 이상 탐지 |

### Model Management

- multipart/form-data 기반 모델 파일 업로드
- SHA-256 해시 계산 및 저장
- 모델명과 버전을 기반으로 모델 관리
- 파일과 메타데이터 분리 저장
- 다운로드 시 파일 무결성 확인
- 배포 대상 모델 및 배포 이력 관리

## 10. Data Reliability

### 10.1 Telemetry 저장 흐름

```mermaid
flowchart TD
    A[MQTT 메시지 수신] --> B[JSON Schema 검증]
    B --> C[PostgreSQL 저장]
    C --> D{신규 데이터?}
    D -->|No| E[중복 무시]
    D -->|Yes| F[WebSocket 전달]
    F --> G[InfluxDB 저장]
    G --> H{저장 성공?}
    H -->|Yes| I[influx_synced_at 갱신]
    H -->|No| J[미동기화 상태 유지]
    J --> K[30초 주기 재동기화]
    K --> G
```

### 10.2 중복 데이터 처리

PostgreSQL의 UNIQUE(run_id, sample_at) 제약조건을 활용하여 동일한 텔레메트리 데이터의 중복 저장을 방지합니다.

신규 데이터만 InfluxDB에 저장하며, 중복 메시지에 대한 InfluxDB 재저장은 별도의 재동기화 로직에서 처리합니다.

### 10.3 InfluxDB 장애 복구

- PostgreSQL에 원본 데이터를 우선 저장
- InfluxDB 저장 성공 시 influx_synced_at 갱신
- 저장 실패 시 미동기화 상태 유지
- 30초 주기 미동기화 데이터 조회
- 회당 최대 100건 재저장 시도
- 이전 복구 작업이 진행 중이면 중복 실행 방지

### 10.4 장애 대응 범위

| 장애 상황 | 대응 방식 |
|---|---|
| MQTT 연결 중단 | 2초 간격 자동 재연결 |
| PostgreSQL 저장 실패 | 오류 로그 기록 |
| InfluxDB 저장 실패 | 원본 데이터 유지 및 자동 재동기화 |
| WebSocket 연결 중단 | Heartbeat 기반 비정상 연결 정리 |
| 모델 파일 무결성 오류 | 다운로드 차단 |

현재 MQTT 설정은 지속 세션 및 DB 저장 완료 시점과 연계된 ACK 처리를 보장하지 않으므로, Gateway 중단이나 PostgreSQL 장애 시 메시지 무손실 복구는 추가 개선 대상으로 관리합니다.

## 11. Performance Optimization

### 11.1 Database Index

장비별·실험별·시간 범위별 데이터 조회에 필요한 인덱스를 구성합니다.

- 텔레메트리 미동기화 데이터 조회 인덱스
- 장비별 실험 조회 인덱스
- 실험별 이상 이벤트 조회 인덱스
- 장비별·실험별 AI 분석 결과 조회 인덱스
- 모델 등록 시각 및 OTA 배포 이력 조회 인덱스

### 11.2 Query Caching

memoAsync 유틸리티를 활용하여 반복적인 조회 요청에 대한 데이터베이스 부하를 줄입니다.

| Query | Cache TTL |
|---|---|
| 실험 상세 조회 | 5초 |
| 실험 요약 통계 조회 | 10초 |

동일한 요청이 동시에 발생하면 진행 중인 조회 작업을 공유합니다.

### 11.3 Incremental Aggregation

실험 요약 통계 조회 시 전체 텔레메트리를 반복 집계하지 않고 이전 집계 이후의 신규 데이터만 처리합니다.

- run_summary_state에 집계 상태 및 마지막 처리 시각 저장
- 신규 측정 데이터에 대한 증분 집계
- 동일 실험의 집계 작업 중복 실행 방지
- 서버 재시작 후 이전 집계 상태부터 처리 재개
- 동일 실험의 집계 갱신 최소 간격 3초

단, 마지막 집계 시각보다 과거의 타임스탬프를 가진 데이터가 뒤늦게 수신되는 경우에는 현재 증분 집계에 반영되지 않을 수 있습니다.

## 12. Authentication & Security

### 12.1 Bearer Token

모든 `/api/v1` 요청은 `src/middleware/auth.js` 의 정책 표를 거칩니다. 토큰은 세 종류입니다.

| 주체 | 토큰 | 주요 API |
|---|---|---|
| 관리자 | JWT (HS256, `JWT_SECRET`, 기본 12시간) | 대시보드 조회·제어, `/mlops/*`, `/system/metrics` |
| MLOps | `MLOPS_API_TOKEN` | `POST /models`, `POST /ai/results`, `PUT /ota/targets/*`, `PUT /packs/*/calibration`, `GET /datasets/export`, `GET /telemetry` |
| Edge | `EDGE_API_TOKEN` | `POST /ota/deployments`, `GET /ota/*`, `GET /packs/*/calibration` |

```text
Authorization: Bearer <토큰>
```

- `AUTH_REQUIRED=true`(기본): 모든 정책 적용. `false`: 서비스 토큰 API·`/mlops/*`·데이터 내보내기만 인증하고 대시보드 API 는 열어 둠 (단계적 전환용)
- 관리자 역할 `admin`(읽기·쓰기), `viewer`(읽기만)
- 토큰 비교는 해시 후 `crypto.timingSafeEqual`. 로그인 실패는 같은 IP·계정 15분 5회, 같은 IP 15분 30회로 제한
- 필요한 비밀값이 없으면 해당 API 는 503 (`AUTH_NOT_CONFIGURED`)
- WebSocket 도 관리자 JWT 필요 (`?token=` 또는 `{"action":"auth"}`), 상세는 [WebSocket 명세](./docs/websocket-spec.md)

#### 관리자 계정 만들기

DB 에 접속할 수 있는 곳(게이트웨이 컨테이너 안 등)에서 실행합니다. 비밀번호는 화면에 표시되지 않는 프롬프트로 입력합니다(10자 이상).

```bash
node scripts/create-admin.js <username>              # admin 역할
node scripts/create-admin.js <username> --role viewer
# Docker 운영 환경
docker exec -it <gateway 컨테이너> node scripts/create-admin.js <username>
```

같은 이름이 있으면 비밀번호·역할을 바꿉니다. 자동화할 때는 `ADMIN_PASSWORD` 환경변수나 표준 입력 첫 줄로 줄 수 있습니다.

#### 운영 전환 순서

1. `JWT_SECRET`, `MLOPS_API_TOKEN`, `EDGE_API_TOKEN` 을 설정하고 `AUTH_REQUIRED=false` 로 배포
2. `create-admin.js` 로 관리자 계정 생성, 대시보드 로그인 확인
3. `AUTH_REQUIRED=true` 로 바꿔 재시작

### 12.2 Command PIN

장비 제어 API는 관리자 JWT(admin 역할)와 함께 COMMAND_PIN 환경변수 기반 PIN 을 요구합니다.

```text
X-Command-Pin: YOUR_COMMAND_PIN
```

- COMMAND_PIN 미설정 시 제어 API 비활성화
- 동일 장비에 대한 명령 전송 최소 간격 1초
- 1분 내 PIN 인증 실패 20회 이상 시 요청 제한
- 등록된 장비인지 확인 후 명령 발행
- 명령 및 파라미터 유효성 검증

### 12.3 Command Result

명령 발행 성공 시 HTTP 202 Accepted를 반환합니다.

실제 장비의 명령 수행 결과는 diagnostics 토픽으로 수신한 COMMAND_ACK를 통해 확인합니다.

최근 30분 이내의 명령 처리 결과를 최대 5건 조회할 수 있습니다.

### 12.4 Security Policy

- 인증 정보는 환경변수로 관리
- 실제 .env 파일은 GitHub에 업로드하지 않음
- 로컬 개발 환경의 데이터베이스 및 MQTT 포트는 loopback 주소에 바인딩
- 운영 환경에서는 TLS, MQTT 인증 및 네트워크 접근 제어 적용 필요

### 12.5 MQTT 브로커 인증·TLS

`docker/mosquitto/mosquitto.conf` 는 익명 접속을 막고, 1883(같은 호스트, 평문)과 8883(외부, TLS 1.3) 리스너를 엽니다.
아래 파일은 저장소에 넣지 않습니다 (`.gitignore`).

```bash
# 1) 사용자·비밀번호 파일 (게이트웨이용, 엣지용 각각)
docker run --rm -it -v "$PWD/docker/mosquitto:/work" eclipse-mosquitto:2   mosquitto_passwd -c /work/passwd gateway
docker run --rm -it -v "$PWD/docker/mosquitto:/work" eclipse-mosquitto:2   mosquitto_passwd /work/passwd edge

# 2) 인증서 (예: 자체 CA). 운영에서는 실제 도메인 인증서를 써도 된다
mkdir -p docker/mosquitto/certs && cd docker/mosquitto/certs
openssl req -x509 -newkey rsa:4096 -nodes -days 3650 -subj "/CN=cellguard-ca" -keyout ca.key -out ca.crt
openssl req -newkey rsa:2048 -nodes -subj "/CN=<브로커 호스트명>" -keyout server.key -out server.csr
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 825 -out server.crt
```

게이트웨이는 `.env` 의 `MQTT_USERNAME` / `MQTT_PASSWORD` 로, 엣지는 `mqtts://<호스트>:8883` 와 `ca.crt` 로 접속합니다.

## 13. Getting Started

### Prerequisites

- Node.js
- npm
- Docker
- Docker Compose

### Step 1. Clone Repository

```bash
git clone https://github.com/2026-02-elev/api-gateway.git
cd api-gateway
```

### Step 2. Install Dependencies

```bash
npm ci
```

### Step 3. Environment Variables

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Linux / macOS:

```bash
cp .env.example .env
```

.env 파일을 생성한 후 환경에 맞는 연결 정보와 인증 정보를 설정합니다.

| Variable | Description | Example |
|---|---|---|
| MQTT_URL | MQTT Broker 주소 | mqtt://localhost:1883 |
| MQTT_USERNAME | MQTT 사용자명 | - |
| MQTT_PASSWORD | MQTT 비밀번호 | - |
| POSTGRES_HOST | PostgreSQL 호스트 | localhost |
| POSTGRES_PORT | PostgreSQL 포트 | 5433 |
| POSTGRES_DB | 데이터베이스명 | cellguard |
| POSTGRES_USER | PostgreSQL 사용자명 | 직접 설정 |
| POSTGRES_PASSWORD | PostgreSQL 비밀번호 | 직접 설정 |
| INFLUXDB_URL | InfluxDB 주소 | http://localhost:8086 |
| INFLUXDB_USERNAME | InfluxDB 사용자명 | 직접 설정 |
| INFLUXDB_PASSWORD | InfluxDB 비밀번호 | 직접 설정 |
| INFLUXDB_TOKEN | InfluxDB 인증 토큰 | 직접 설정 |
| INFLUXDB_ORG | InfluxDB Organization | cellguard |
| INFLUXDB_BUCKET | InfluxDB Bucket | cellguard_telemetry |
| MLOPS_API_TOKEN | MLOps 인증 토큰 | 직접 설정 |
| EDGE_API_TOKEN | Edge 인증 토큰 | 직접 설정 |
| AUTH_REQUIRED | 대시보드 API 인증 적용 여부 | true |
| JWT_SECRET | 관리자 JWT 서명 키 (32자 이상 무작위) | 직접 설정 |
| JWT_TTL_S | 관리자 토큰 유효 시간(초) | 43200 |
| TRUST_PROXY | 신뢰할 프록시 (express trust proxy) | loopback, linklocal, uniquelocal |
| MLOPS_URL | MLOps 서버 주소 (프록시·상태 점검) | http://localhost:8000 |
| MLOPS_PROXY_TIMEOUT_MS | MLOps 프록시 시간 제한 | 15000 |
| INFLUXDB_QUERY_TIMEOUT_MS | InfluxDB 조회 시간 제한 | 20000 |
| INFLUX_RESYNC_MAX_ATTEMPTS | 샘플별 Influx 재동기화 최대 시도 | 5 |
| DEVICE_ONLINE_THRESHOLD_S | 장비 Online 판단 기준 | 10 |
| MODEL_STORAGE_DIR | 모델 파일 저장 경로 | ./storage |
| COMMAND_PIN | 장비 제어 인증 PIN | 직접 설정 |
| DISK_PATH | /system/metrics 디스크 경로 | / |
| PORT | HTTP 포트 | 3000 |

### Step 4. Start Infrastructure

```bash
docker compose up -d postgres influxdb mosquitto
```

Mosquitto 는 `docker/mosquitto/passwd` 와 `docker/mosquitto/certs/` 가 있어야 뜹니다 ([12.5](#125-mqtt-브로커-인증tls)).
게이트웨이까지 컨테이너로 띄우려면 `docker compose --profile gateway up -d --build` (모델 파일은 `model_storage` 볼륨에 저장).

| Service | Container | Host Port |
|---|---|---|
| Mosquitto | cellguard-mosquitto | 1883, 8883(TLS) |
| PostgreSQL | cellguard-postgres | 5433 |
| InfluxDB | cellguard-influxdb | 8086 |

컨테이너 상태 확인:

```bash
docker compose ps
```

### Step 5. Start API Gateway

```bash
node server.js
```

| Interface | Address |
|---|---|
| HTTP Server | http://localhost:3000 |
| REST API | http://localhost:3000/api/v1 |
| WebSocket | ws://localhost:3000/api/v1/ws |

### Step 6. Health Check

```bash
curl http://localhost:3000/health
```

Response:

```json
{
  "status": "ok",
  "service": "cellguard-gateway"
}
```

### Step 7. Stop Infrastructure

Gateway 실행 터미널에서 Ctrl+C를 입력한 후 다음 명령어를 실행합니다.

```bash
docker compose down
```

PostgreSQL 및 InfluxDB 데이터는 Docker Volume에 유지됩니다.

## 14. Docker Deployment

Node.js 22 Alpine 기반 Dockerfile을 제공합니다.

### Build Image

```bash
docker build -t cellguard-gateway .
```

### Dockerfile Configuration

- Node.js 22 Alpine 기반 이미지
- npm ci를 활용한 의존성 설치
- Production 환경 설정
- 비루트 사용자(node) 기반 실행
- 모델 저장 디렉터리 쓰기 권한 설정
- 3000번 포트 사용

현재 compose.yaml은 Mosquitto, PostgreSQL, InfluxDB 실행을 담당합니다.

Gateway를 별도 컨테이너로 실행하는 경우 데이터베이스 및 MQTT 연결 주소를 컨테이너 네트워크에 맞게 설정하고, 모델 저장 디렉터리에 영속 볼륨을 연결해야 합니다.

## 15. Testing

### 15.0 Unit Tests

```bash
npm test
```

DB·MQTT 없이 실행됩니다 (JWT, 인증 정책 조합, JSON Schema, OTA 응답 형식, 마이그레이션 정적 검사, 앱 스모크).
`TEST_PG=postgres://user:pass@host:port/db npm test` 로 실제 PostgreSQL 에 마이그레이션을 두 번 적용해 볼 수 있습니다.

### 15.1 Mock Hardware

실제 하드웨어 없이 MQTT 데이터 수신 및 데이터베이스 저장을 테스트합니다.

```bash
node scripts/mockHardware_v1.js
```

또는

```bash
node scripts/mockHardware_v2.js
```

### 15.2 Data Consistency Test

```bash
node scripts/verifyTelemetryConsistency.js
```

PostgreSQL과 InfluxDB에 저장된 텔레메트리 데이터의 일치 여부를 검증합니다.

### 15.3 Duplicate Data Test

```bash
node scripts/verifyTelemetryDuplicate.js
```

동일한 텔레메트리 데이터의 중복 저장 방지 여부를 검증합니다.

### 15.4 Edge AI Prediction Test

```bash
node scripts/mockAiPrediction.js device001 RUN_ID
```

RUN_ID는 실제 테스트에 사용할 실험 ID로 변경합니다.

### 15.5 InfluxDB Failure Recovery Test

InfluxDB 컨테이너 중단:

```bash
docker stop cellguard-influxdb
```

PostgreSQL 미동기화 데이터 확인:

```sql
SELECT COUNT(*)
FROM cellguard.telemetry_samples
WHERE influx_synced_at IS NULL;
```

InfluxDB 컨테이너 재시작:

```bash
docker start cellguard-influxdb
```

재동기화 작업 수행 후 미동기화 데이터가 감소하는지 확인합니다.

### 15.6 REST API Test Data

| File | Description |
|---|---|
| scripts/ai-prediction-test.json | 엣지 AI 판정 테스트 데이터 |
| scripts/ai-result-test.json | 서버 AI 분석 결과 테스트 데이터 |
| scripts/ota-deployment-test.json | OTA 배포 결과 테스트 데이터 |

### Test Scenarios

| Test | Verification |
|---|---|
| MQTT 정상 수신 | 메시지 검증 및 DB 저장 |
| 데이터 일관성 | PostgreSQL·InfluxDB 저장값 비교 |
| 중복 메시지 | 동일 데이터 중복 저장 방지 |
| InfluxDB 장애 | PostgreSQL 원본 데이터 보존 |
| InfluxDB 복구 | 미동기화 데이터 재저장 |
| AI 판정 | 엣지 AI 판정 결과 수신 및 저장 |
| AI 분석 결과 | REST API 기반 분석 결과 등록 |
| OTA | 모델 등록, 조회, 다운로드 및 배포 이력 |
| WebSocket | 토픽 구독 및 실시간 데이터 전달 |
| 장비 상태 | Online/Offline 상태 변경 감지 |
| 장비 제어 | 명령 인증, 발행 및 ACK 조회 |

## 16. Branch Strategy

```text
main
└── develop
    ├── feat/mqtt
    ├── feat/db
    ├── feat/ai
    ├── feat/ai-api-update
    └── feat/web
```

| Branch | Description |
|---|---|
| main | 통합 및 배포 브랜치 |
| develop | 개발 통합 브랜치 |
| feat/* | 기능별 개발 브랜치 |
| fix/* | 오류 수정 브랜치 |
| perf/* | 성능 개선 브랜치 |
| chore/* | 설정 및 운영 환경 관리 |

기능별 개발 및 검증 후 Pull Request를 통해 변경 사항을 통합합니다.

## 17. Known Limitations & Improvements

- MQTT 지속 세션 및 Broker 영속성 설정 보완
- PostgreSQL 저장 실패 시 메시지 재처리 보장
- MQTT 이벤트 및 독립 ai_prediction 토픽 처리 로직 정합성 개선
- 운영 환경 TLS 및 인증 정책 강화
- 지연 도착 데이터에 대한 증분 집계 보정
- 데이터베이스 연결 상태를 포함하는 Health Check 개선
- Gateway 컨테이너 통합 실행 환경 및 모델 저장소 영속성 관리
- REST API 및 WebSocket 자동화 테스트 확대

## 18. Related Documents

- [REST API Specification](./docs/api-spec.md)
- [WebSocket Specification](./docs/websocket-spec.md)
- [MQTT JSON Schema](./schemas/)
- [PostgreSQL Schema](./docker/postgres/init/cellguard_schema.sql)
- [InfluxDB Schema](./cellguard_influx_schema.md)
- [Docker Compose](./compose.yaml)
- [Dockerfile](./Dockerfile)
