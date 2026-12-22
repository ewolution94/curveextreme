# syntax=docker/dockerfile:1

# The build only produces static files, which are identical on every CPU, so it runs
# natively on the build machine. Only the tiny runtime stage is per-platform.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The server has zero dependencies, so the runtime image is just Node + the built app, plus
# Folio's shared server and the config helper it imports (Dashboard's defaults). Rooms live in memory
# and end with the container; the saved feel profiles live in /data.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 TZ=Europe/Berlin DATA_DIR=/data
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY vendor/ewo/server ./vendor/ewo/server
COPY vendor/ewo/elements/config-server.js vendor/ewo/elements/config-core.js ./vendor/ewo/elements/
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
# Shell form so $PORT expands: the NAS stack runs on a different port than the default.
# Every ~10 minutes, each of the NAS's containers on its own interval so they never line up
# (development/plans/nas-load.md); CurveExtreme's slot is 789 s.
HEALTHCHECK --interval=789s --timeout=10s --start-period=60s --retries=3 CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "server/server.mjs"]
