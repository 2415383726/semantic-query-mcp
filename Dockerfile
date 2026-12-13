ARG NODE_IMAGE=node:24-bookworm-slim
ARG NPM_REGISTRY=
FROM ${NODE_IMAGE} AS build
ARG NPM_REGISTRY
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN if [ -n "$NPM_REGISTRY" ]; then export COREPACK_NPM_REGISTRY="$NPM_REGISTRY"; corepack pnpm config set registry "$NPM_REGISTRY"; fi && corepack pnpm install --frozen-lockfile
COPY app ./app
COPY src ./src
COPY tsconfig.json tsconfig.build.json vite.config.ts ./
RUN corepack pnpm build && corepack pnpm prune --prod

FROM ${NODE_IMAGE} AS release
LABEL org.opencontainers.image.source="https://github.com/2415383726/semantic-query-mcp" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.description="Semantic-catalog-driven governed SQL query MCP server and Web Admin Console"
ENV NODE_ENV=production HOST=0.0.0.0 HR_STATE_DIR=/app/data
WORKDIR /app
COPY --from=build --chown=1000:1000 /app/package.json ./
COPY --from=build --chown=1000:1000 /app/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /app/dist ./dist
RUN mkdir /app/data && chown 1000:1000 /app/data
USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/server/main.js"]
