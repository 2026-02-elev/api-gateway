# api-gateway
## CellGuard API Gateway

CellGuard IoT 시스템의 API Gateway 서버입니다.

### 기술 스택
- Node.js
- Express

### 설치 방법

```bash
git clone <repository-url>
cd api-gateway
npm ci
```

### 서버 실행

```bash
node server.js
```

### 서버 상태 확인

서버 실행 후 다음 주소로 접속합니다.

`http://localhost:3000/health`

정상 응답:
```json
{
  "status": "ok"
}
```