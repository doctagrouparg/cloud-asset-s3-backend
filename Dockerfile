# One image for the five programs. This is the version of Node.js of package.json.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
WORKDIR /app

# What the programs need to run.
FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
# Node.js is already here: without --no-runtime, pnpm downloads it again.
RUN pnpm install --frozen-lockfile --no-runtime --prod

# What is only needed to compile stays here.
FROM dependencies AS build
RUN pnpm install --frozen-lockfile --no-runtime
COPY . .
RUN pnpm run build

FROM base
ENV NODE_ENV=production
COPY package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
# The name of the program goes after it: api, image-worker, video-worker, scheduler or migrate.
ENTRYPOINT ["node", "dist/main.js"]
