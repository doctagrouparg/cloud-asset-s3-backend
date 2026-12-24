# cloud-asset-s3-backend

API, workers, scheduler, migrations and delivery gate of cloud-asset-s3, the media asset management, optimization, and delivery platform for images and video.

> Work in progress: the API starts, but it has no endpoints yet.

> This repository is public. It holds no keys, addresses, domains or client names, and that includes the tests and `.env.example`.

## Requirements

pnpm, in the version set by `packageManager` in `package.json`. The scripts run on Node.js 26, in the exact version set by `devEngines`; pnpm downloads it if it is missing.

## Development

```bash
pnpm install
cp .env.example .env
pnpm run dev
```

| Command              | What it does                                |
| -------------------- | ------------------------------------------- |
| `pnpm run dev`       | Starts the API with the variables of `.env` |
| `pnpm run lint`      | Checks format and code                      |
| `pnpm run lint:fix`  | Fixes what can be fixed automatically       |
| `pnpm run typecheck` | Checks types                                |
| `pnpm test`          | Runs the tests                              |
| `pnpm run build`     | Compiles to `dist/`                         |

Direct dependencies use exact versions, and `pnpm-lock.yaml` is always committed.

## Environment variables

`src/config/env.ts` checks them when the API starts. If one is missing or is not valid, the API does not start and says which one. The rest of the code imports `env` from there: `pnpm run lint` rejects `process.env` anywhere else.

| Variable       | What it is                                                                       |
| -------------- | -------------------------------------------------------------------------------- |
| `APP_ENV`      | Where it runs: `local`, `develop`, `staging` or `production`                     |
| `NODE_ENV`     | `production` in the three deployed environments. If it is missing, `development` |
| `PORT`         | Port where the API listens                                                       |
| `DATABASE_URL` | PostgreSQL connection. It is a secret                                            |

## Structure

| Folder             | What goes in it                                                                     |
| ------------------ | ----------------------------------------------------------------------------------- |
| `src/entrypoints/` | One file for each program: API, workers, scheduler and migrations. For now, the API |
| `src/config/`      | Environment variables                                                               |
| `src/lib/`         | Database, Redis, queues and storage                                                 |
| `src/modules/`     | One folder for each module of the API                                               |
| `src/processing/`  | Image and video processing                                                          |
| `src/shared/`      | Errors, middlewares and logger                                                      |
| `src/generated/`   | Prisma client. `pnpm exec prisma generate` writes it, and it is not committed       |
| `gate/`            | Delivery gate. It runs on Cloudflare, so it is not in the image                     |
| `prisma/`          | Database schema and migrations                                                      |
| `tests/`           | Tests of the program as a whole. The ones of a single file go next to it            |

## License

`UNLICENSED`. The code can be read, but no permission is granted to use it.
