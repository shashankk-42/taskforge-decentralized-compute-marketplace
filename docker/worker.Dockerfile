FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache openssl libc6-compat
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @taskforge/db db:generate
ENV NODE_ENV=production
CMD ["pnpm", "--filter", "@taskforge/worker", "start"]
