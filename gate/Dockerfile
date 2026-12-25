# To develop. The gate runs on Cloudflare, so this image is never published. This is the version of
# Node.js of package.json. It is not the one of Alpine because the engine of Workers needs glibc.
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /app
# Without the certificates, the engine does not start.
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# When it starts, the engine asks Cloudflare for the data of a sample request. Nothing uses it.
ENV CLOUDFLARE_CF_FETCH_ENABLED=false
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
# Node.js is already here: without this, pnpm downloads it again.
ENV pnpm_config_runtime=false
RUN mkdir /storage && chown node:node . /storage
USER node
RUN pnpm install --frozen-lockfile
