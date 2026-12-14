# Flappy Evolution API server
# Build from the repository root:  docker build -f apps/server/Dockerfile -t flappy-api .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @flappy/server --include-workspace-root
COPY packages/core packages/core
COPY apps/server apps/server
RUN npm run build -w @flappy/server

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @flappy/server --omit=dev && npm cache clean --force
COPY --from=build /app/apps/server/dist apps/server/dist
# Migrations are applied with AUTO_MIGRATE=true or `node apps/server/dist/migrate-cli.js`.
COPY supabase/migrations supabase/migrations
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]
