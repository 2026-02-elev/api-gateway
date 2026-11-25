# CellGuard MQTT 연결 스타터

이 폴더는 **기존 api-gateway 프로젝트에 합쳐 쓰는 예제**입니다. 기존 package.json/server.js는 덮어쓰지 마세요.

## 1. 기존 api-gateway 폴더에서

```bash
npm install mqtt
```

`src/mqttClient.js` 파일을 복사하고, 기존 Express 서버 시작 파일에 다음 두 줄을 추가합니다.

```js
const { startMqtt } = require('./src/mqttClient'); // server.js가 프로젝트 루트에 있을 때
startMqtt();
```

## 2. 로컬 Mosquitto 실행

이 예제의 `compose.yaml`, `mosquitto/`를 api-gateway 루트로 복사한 다음:

```bash
docker compose up -d
```

## 3. 모의 하드웨어 실행

`scripts/mockHardware.js`를 복사한 다음 **별도 터미널**에서:

```bash
node scripts/mockHardware.js
```

Gateway 콘솔에 `telemetry` 메시지가 1초마다 출력되고, 15초마다 `event`가 출력되면 성공입니다.

## 주의

- `allow_anonymous true`, 비암호화 MQTT, loopback 포트 바인딩은 **로컬 개발용만**입니다. 실제 엣지 연결 전 MQTTS/TLS, 계정 인증, 네트워크 설정을 적용하세요.
- MQTT Topic과 event/status 페이로드는 회의용 초안이며 확정되지 않았습니다.
- 이 스타터는 MQTT 수신/검증까지만 수행하며 DB 저장 및 OTA는 미구현입니다.
- Docker를 쓰지 않는다면 로컬 Mosquitto를 별도 설치·실행해도 됩니다.


프로젝트 폴더 구조

api-gateway/
├── src/
│   ├── mqtt/           # MQTT 연결 및 메시지 수신
│   ├── database/       # PostgreSQL, InfluxDB 연동
│   ├── websocket/      # 웹 대시보드 실시간 통신
│   ├── mlops/          # AI(MLOps) 연동
│   └── ota/            # AI 모델 OTA 배포
├── scripts/            # 테스트용 Mock Hardware
├── mosquitto/          # MQTT Broker 설정
├── server.js           # Express 서버
├── compose.yaml        # Docker Compose 설정
└── package.json        # 프로젝트 의존성

※ 기능별 폴더는 개발 과정에서 추가하며, 현재 src/mqttClient.js는 추후 src/mqtt/로 분리할 예정입니다.

기능별 역할

기능

주요 작업

MQTT

센서 데이터·이벤트·상태 수신, JSON 검증, 재연결

Database

PostgreSQL·InfluxDB 데이터 저장 및 조회

WebSocket

웹 대시보드에 실시간 센서 데이터·이벤트 전달

MLOps

AI 이상 탐지 결과 및 모델 정보 연동

OTA

모델 버전 확인 및 다운로드 API 제공

Git 브랜치 관리

브랜치 구조

main                  # 안정적인 최종 버전
└── develop           # 개발 기능 통합
    ├── feat/mqtt
    ├── feat/database
    ├── feat/websocket
    ├── feat/mlops
    └── feat/ota