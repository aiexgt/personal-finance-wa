FROM node:22-bookworm-slim

WORKDIR /app

# Build tools for native modules (better-sqlite3)
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ curl && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --include=dev

COPY tsconfig.json ./
COPY src ./src
COPY public ./public

RUN npm run build && npm prune --omit=dev

RUN mkdir -p /app/data/whatsapp-auth

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/finance.db
ENV WHATSAPP_AUTH_DIR=/app/data/whatsapp-auth
ENV TZ=America/Guatemala

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://localhost:3000/health || exit 1

CMD ["node", "dist/index.js"]
