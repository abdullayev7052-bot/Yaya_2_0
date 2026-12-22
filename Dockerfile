# 1) Web build of the collector app (same code as the APK) for the in-panel tester.
FROM node:22-slim AS webapp
WORKDIR /m
ENV CI=1 EXPO_NO_TELEMETRY=1
COPY mobile/package.json mobile/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY mobile ./
RUN npx expo export --platform web --output-dir /webapp
# the Yaya Agent app: the same project, its own variant (mobile/app.config.js)
RUN EXPO_PUBLIC_VARIANT=agent npx expo export --platform web --clear --output-dir /agentapp
# Avto yangilanish of the Yaya Agent APK (server/src/updates.js): its Android JS with the agent's
# own native packages (agent.json), the config (runtimeVersion) and agent.json. If it cannot be
# built, the release goes on and the phones keep what they have.
RUN (npm install --no-save --no-audit --no-fund $(node -p "Object.entries(require('./agent.json').dependencies).map(([n, v]) => n + '@' + v).join(' ')") \
  && EXPO_PUBLIC_VARIANT=agent npx expo export --platform android --output-dir /agentota \
  && EXPO_PUBLIC_VARIANT=agent npx expo config --type public --json > /agentota/expoconfig.json \
  && cp agent.json /agentota/agent.json) || (echo "agent update: not built" && rm -rf /agentota && mkdir /agentota)

# 2) The sample company (/demo/): the same web apps with the server inside the browser. If it
# cannot be built, the release goes on without it.
FROM node:22-slim AS demo
WORKDIR /d/demo
COPY demo/package.json demo/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY demo ./
COPY server/src /d/server/src
COPY --from=webapp /webapp /d/webapp
COPY --from=webapp /agentapp /d/agentapp
RUN node build.mjs /d/webapp /d/agentapp /demo || (echo "demo: not built" && rm -rf /demo && mkdir /demo)

# 3) Server + admin panel.
FROM node:22-slim
WORKDIR /app
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund
COPY server ./server
COPY admin ./admin
COPY desktop/release ./desktop/release
COPY --from=webapp /webapp ./webapp
COPY --from=webapp /agentapp ./agentapp
COPY --from=webapp /agentota ./agentota
COPY --from=demo /demo ./demo
ENV NODE_ENV=production DB_FILE=/data/yaya.db WEBAPP_DIR=/app/webapp AGENTAPP_DIR=/app/agentapp AGENT_OTA_DIR=/app/agentota DESKTOP_DIR=/app/desktop/release DEMO_DIR=/app/demo
WORKDIR /app/server
CMD ["node", "src/index.js"]
