# --- Build -------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY apps/api apps/api
RUN npm run build -w apps/api && npm prune --omit=dev

# --- Runtime -----------------------------------------------------------------
FROM node:24-alpine
ENV NODE_ENV=production TZ=UTC
WORKDIR /repo
COPY --from=build /repo/node_modules node_modules
COPY --from=build /repo/apps/api/node_modules apps/api/node_modules
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/apps/api/prisma apps/api/prisma
COPY --from=build /repo/apps/api/package.json apps/api/
WORKDIR /repo/apps/api
EXPOSE 4100
# Applique les migrations puis démarre (migrate deploy est idempotent).
CMD ["sh", "-c", "node ../../node_modules/prisma/build/index.js migrate deploy && node dist/main.js"]
