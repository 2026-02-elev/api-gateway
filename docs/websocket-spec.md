# CellGuard Gateway WebSocket 명세

대시보드가 실시간 데이터(텔레메트리, 이벤트, AI 판정, 장비 상태, OTA 결과)를 받는 채널입니다.
구현: `src/websocket/wsServer.js`, `src/websocket/deviceStatusMonitor.js`

## 1. 접속

```text
ws://<host>:3000/api/v1/ws            (로컬)
wss://<도메인>/api/v1/ws              (운영, nginx 뒤)
```

| 항목 | 값 |
|---|---|
| 최대 동시 연결 | 50 (초과 시 1013 으로 닫음) |
| 최대 수신 메시지 | 16KB |
| 바이너리 메시지 | 받지 않음 (`INVALID_MESSAGE`) |
| Heartbeat | 서버가 30초마다 ping, 응답 없으면 종료 |
| 느린 클라이언트 | 전송 버퍼 1MB 초과 시 종료 |

## 2. 인증 (계약 F)

`AUTH_REQUIRED=true`(기본)이면 **관리자 JWT**(`POST /api/v1/auth/login` 으로 받은 토큰, admin·viewer 역할 모두 가능)가 있어야 합니다.
MLOps·엣지 서비스 토큰으로는 접속할 수 없습니다.

두 가지 방법 중 하나를 씁니다.

1. 접속 URL 에 토큰: `wss://<도메인>/api/v1/ws?token=<JWT>`
2. 접속 후 첫 메시지로 인증

   ```json
   { "action": "auth", "token": "<JWT>" }
   ```

   성공 응답

   ```json
   { "type": "auth_ok", "user": { "username": "admin", "role": "admin" } }
   ```

| 상황 | 서버 동작 |
|---|---|
| URL 토큰이 틀림·만료 | 즉시 close **4401** `Unauthorized` |
| `auth` 메시지의 토큰이 틀림·만료 | `error`(`AUTH_FAILED`) 후 close **4401** |
| 접속 후 10초 안에 인증하지 않음 | close **4401** `Authentication timeout` |
| 인증 전 `subscribe` 등 | `error`(`NOT_AUTHENTICATED`) — `ping` 은 허용 |
| 연결 중 토큰 만료 | Heartbeat 때 close **4401** `Token expired` → 다시 로그인 후 재접속 |

인증 전 연결에는 어떤 데이터도 보내지 않습니다.
`AUTH_REQUIRED=false` 이면 인증 없이 바로 구독할 수 있고, `auth` 메시지에는 `{"type":"auth_ok","user":null}` 로 답합니다.

## 3. 토픽과 메시지 type

| 구독 토픽 | 메시지 type | 발생 시점 | data |
|---|---|---|---|
| `telemetry` | `telemetry` | MQTT `.../telemetry` 저장 성공 | normalized_sample_v1 원본 |
| `events` | `event` | MQTT `.../events` 의 fault_event_v1 저장 | fault_event_v1 원본 |
| `ai` | `ai_prediction` | MQTT `.../events` 의 ai_prediction_v1 저장 (엣지 AI) | ai_prediction_v1 원본 + `received_at` |
| `ai` | `ai_result` | `POST /api/v1/ai/results` (서버 AI) | 저장된 결과 요약 |
| `device_status` | `device_status` | 장비 온라인/오프라인 변경 | `{device_id, online, last_seen_at}` |
| `ota` | `ota_status` | `POST /api/v1/ota/deployments` | OTA 적용 결과 |

`ai_prediction` 의 data 에는 계약 B 필드가 그대로 들어 있습니다:
`pack_id`, `cell_id`, `stage`, `probability`, `scores`, `match`, `protection_requested`, `event`,
`is_anomaly`, `anomaly_score`, `predicted_fault_type`(`ANOMALY` 포함), `model_name`, `model_version` 등.

## 4. 클라이언트 → 서버

### subscribe

```json
{
  "action": "subscribe",
  "topics": ["telemetry", "ai", "device_status"],
  "filter": { "device_id": "device001" }
}
```

- `topics`: 위 표의 구독 토픽 1개 이상
- `filter`(선택): `device_id`, `run_id` (영문·숫자·`_.:-`, 128자 이하). 지정하면 data 의 같은 필드가 일치하는 메시지만 받습니다.
- 같은 토픽을 다시 구독하면 필터가 바뀝니다.

### unsubscribe

```json
{ "action": "unsubscribe", "topics": ["telemetry"] }
```

### ping

```json
{ "action": "ping" }
```

응답: `{ "type": "pong", "ts": "..." }`

## 5. 서버 → 클라이언트

데이터 메시지

```json
{
  "type": "ai_prediction",
  "ts": "2026-12-01T00:00:00.000Z",
  "data": { "...": "..." }
}
```

오류 메시지

```json
{ "type": "error", "code": "INVALID_TOPIC", "message": "..." }
```

| code | 의미 |
|---|---|
| `INVALID_JSON` | JSON 이 아님 |
| `INVALID_MESSAGE` | 객체가 아니거나 바이너리 |
| `INVALID_ACTION` | 모르는 action |
| `INVALID_TOPIC` | 토픽 목록이 비었거나 모르는 토픽 |
| `INVALID_FILTER` | 필터 키·값 형식 오류 |
| `NOT_AUTHENTICATED` | 인증 전 요청 |
| `AUTH_FAILED` | 토큰이 틀리거나 만료 (곧 4401 로 닫힘) |

## 6. Close code

| code | 의미 | 클라이언트 처리 |
|---|---|---|
| 1013 | 동시 연결 수 초과 | 잠시 후 재접속 |
| 4401 | 인증 실패·시간 초과·토큰 만료 | 로그인 화면으로 (재접속 반복 금지) |
| 1006 등 | 네트워크 끊김, Heartbeat 실패 | 지수 백오프로 재접속 |

## 7. 장비 상태 판단

- PostgreSQL `devices.last_seen_at` 기준, 마지막 수신 후 `DEVICE_ONLINE_THRESHOLD_S`(기본 10초) 이내면 online
- 1초마다 확인하고, 처음 확인할 때와 상태가 바뀔 때만 `device_status` 를 보냅니다.
