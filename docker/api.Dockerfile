FROM node:20-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl libc6-compat
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @taskforge/db db:generate

ENV NODE_ENV=production
EXPOSE 4000
CMD ["pnpm", "--filter", "@taskforge/api", "start"]
