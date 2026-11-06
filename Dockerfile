FROM node:26.13.0-alpine AS base
RUN npm install -g pnpm@9.15.9
WORKDIR /app

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/domain/package.json packages/domain/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @funplanet/web build

FROM base AS runtime
ENV NODE_ENV=production
ENV NODE_OPTIONS=--max-old-space-size=384
COPY --from=build /app /app
EXPOSE 3000
CMD ["pnpm", "--filter", "@funplanet/api", "start"]
