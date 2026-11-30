# --- Build -------------------------------------------------------------------
FROM node:24-alpine AS build
# Le moteur Prisma requiert OpenSSL (absent de l'image Alpine).
RUN apk add --no-cache openssl
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY apps/api apps/api
RUN npm run build -w apps/api && npm prune --omit=dev

# --- Runtime -----------------------------------------------------------------
FROM node:24-alpine
RUN apk add --no-cache openssl
ENV NODE_ENV=production TZ=UTC
WORKDIR /repo
COPY --from=build /repo/node_modules node_modules
COPY --from=build /repo/apps/api/node_modules apps/api/node_modules
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/apps/api/prisma apps/api/prisma
COPY --from=build /repo/apps/api/package.json apps/api/
WORKDIR /repo/apps/api
EXPOSE 4100
# Au démarrage (tout est idempotent) : migrations de la base plateforme, opérateur initial,
# mise à jour de toutes les bases cabinet, puis lancement de l'API.
CMD ["sh", "-c", "node ../../node_modules/prisma/build/index.js migrate deploy --schema prisma/platform/schema.prisma && node dist/cli/platform-seed.js && node dist/cli/migrate-tenants.js && node dist/main.js"]
