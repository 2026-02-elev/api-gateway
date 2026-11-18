# CellGuard API Gateway (Express + MQTT 수신 + PostgreSQL/InfluxDB 저장)
FROM node:22-alpine

WORKDIR /app

# 의존성 먼저 설치 (코드만 바뀌면 캐시 재사용)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

ENV NODE_ENV=production
USER node
EXPOSE 3000

CMD ["node", "server.js"]
