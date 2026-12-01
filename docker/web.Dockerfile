FROM node:20-alpine AS build
WORKDIR /app
RUN apk add --no-cache libc6-compat
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @taskforge/web build

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S taskforge && adduser -S taskforge -G taskforge
COPY --from=build --chown=taskforge:taskforge /app/apps/web/.next/standalone ./
COPY --from=build --chown=taskforge:taskforge /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=taskforge:taskforge /app/apps/web/public ./apps/web/public
USER taskforge
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
