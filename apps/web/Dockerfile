# syntax=docker/dockerfile:1
FROM node:24-trixie-slim AS build
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1 WJBANK_CONTAINER_BUILD=1
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
COPY next.config.mjs next-env.d.ts tsconfig.json postcss.config.mjs ./
COPY scripts ./scripts
COPY public ./public
COPY src ./src
RUN npm run typecheck && npm run build

# The supported Node 24 distroless image has the runtime, not npm, yarn, or shell.
# Build and runtime both use Debian 13/glibc, so native dependencies are compatible.
FROM gcr.io/distroless/nodejs24-debian13:nonroot AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=65532:65532 /src/.next/standalone ./
COPY --from=build --chown=65532:65532 /src/.next/static ./.next/static
COPY --from=build --chown=65532:65532 /src/public ./public
USER 65532:65532
# Distroless has Node as its exec-form entrypoint.
CMD ["server.js"]
