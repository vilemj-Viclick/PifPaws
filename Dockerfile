# syntax=docker/dockerfile:1

# Build the client and the server. The output is plain JS, so this stage runs on the build machine's own CPU.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci
COPY client client
COPY server server
COPY shared shared
RUN npm run build

# Runtime image: the built files plus the server's only production dependency (ws).
FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/vilemj-Viclick/PifPaws"
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --omit=dev --workspace=@pifpaws/server && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/client/dist client/dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/" || exit 1
CMD ["node", "server/dist/server/src/index.js"]
