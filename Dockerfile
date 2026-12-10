ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack pnpm install --frozen-lockfile
COPY app ./app
COPY src ./src
COPY tsconfig.json tsconfig.build.json vite.config.ts ./
RUN corepack pnpm build && corepack pnpm prune --prod

FROM ${NODE_IMAGE} AS release
ENV NODE_ENV=production HOST=0.0.0.0 HR_STATE_DIR=/app/data
WORKDIR /app
COPY --from=build --chown=1000:1000 /app/package.json ./
COPY --from=build --chown=1000:1000 /app/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /app/dist ./dist
RUN mkdir /app/data && chown 1000:1000 /app/data
USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/server/main.js"]
