# One image for the five programs. This is the version of Node.js of package.json.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base
WORKDIR /app
# Without this, each command of Prisma tells its servers that it ran.
ENV CHECKPOINT_DISABLE=1

# pnpm, and the list of what it has to install.
FROM base AS pnpm
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
# Node.js is already here: without this, pnpm downloads it again.
ENV pnpm_config_runtime=false

# To develop. It has no code: compose.yaml adds the one of each machine.
FROM pnpm AS development
# VS Code uses it when it opens the code in here.
RUN apk add --no-cache git
RUN chown node:node .
USER node
RUN pnpm install --frozen-lockfile

# What the programs need to run.
FROM pnpm AS dependencies
RUN pnpm install --frozen-lockfile --prod
# The first command of Prisma downloads its engine. In the servers it would not have permission.
RUN node_modules/.bin/prisma version

# What is only needed to compile stays here.
FROM dependencies AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

FROM base
# Linux does not let the first process of a container kill itself, and a program that is stuck has
# to do it. So the first one is this.
RUN apk add --no-cache tini
ENV NODE_ENV=production
COPY package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY prisma.config.ts ./
COPY prisma ./prisma
USER node
# The tag of the image, for the log. It changes in every build, so it goes last.
ARG APP_VERSION
ENV APP_VERSION=$APP_VERSION
# The name of the program goes after it: api, image-worker, video-worker, scheduler, migrate or
# create-admin.
ENTRYPOINT ["tini", "--", "node", "dist/main.js"]
