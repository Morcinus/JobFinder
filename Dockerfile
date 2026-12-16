FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json yarn.lock .yarnrc.yml ./
RUN yarn install --immutable
COPY . .
RUN yarn build && YARN_ENABLE_IMMUTABLE_INSTALLS=true yarn workspaces focus --production

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global @openai/codex@0.160.1 \
    && git config --system --add safe.directory /repository \
    && install -d -o node -g node /home/node/.jobfinder-codex
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 JOBFINDER_REPO=/repository CODEX_HOME=/home/node/.jobfinder-codex
USER node
EXPOSE 3000
CMD ["node", "dist/server.mjs"]
