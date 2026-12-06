# Production image for the daily mini (ADR 0016).
# Both stages use the same Debian base, so better-sqlite3's native binary,
# built or downloaded in the build stage, runs unchanged in the final stage.

FROM node:24-bookworm-slim AS build
# Compilers for better-sqlite3, used only when no prebuilt binary matches the
# image's Node version. They stay in this stage.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    PORT=3001 \
    DB_PATH=/data/xword.db \
    PUZZLES_DIR=/app/puzzles
WORKDIR /app
COPY package.json package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY puzzles ./puzzles
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist-server/server/index.js"]
