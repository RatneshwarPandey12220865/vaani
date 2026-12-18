# Build context: repository root
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/voice/package.json apps/voice/
RUN npm install --workspace @vaani/voice --workspace @vaani/core --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY apps/voice apps/voice
RUN npm run build -w @vaani/voice

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/voice/dist ./dist
COPY apps/voice/package.json ./
EXPOSE 4200
# SIGTERM starts a graceful drain: no new calls, live calls finish (see src/capacity.ts).
STOPSIGNAL SIGTERM
CMD ["node", "dist/server.js"]
