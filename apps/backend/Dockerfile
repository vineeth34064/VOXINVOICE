FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/

COPY apps/connector/package.json apps/connector/
COPY apps/desktop/package.json apps/desktop/
RUN pnpm install --frozen-lockfile --filter @voxinvoice/shared --filter @voxinvoice/backend

COPY packages/shared packages/shared
COPY apps/backend apps/backend

RUN pnpm --filter @voxinvoice/shared build \
 && pnpm --filter @voxinvoice/backend prisma:generate \
 && pnpm --filter @voxinvoice/backend build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable && mkdir -p /app/generated-pdfs && chown node:node /app/generated-pdfs
COPY --from=builder --chown=node:node /app ./
USER node
EXPOSE 4000
CMD ["node", "apps/backend/dist/index.js"]
