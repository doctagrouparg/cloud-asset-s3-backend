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
| `pnpm run lint`      | Checks format, code and the Prisma schema   |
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

## Branches

| Branch          | Use                                   | Enters through                                                             |
| --------------- | ------------------------------------- | -------------------------------------------------------------------------- |
| `develop`       | Latest finished work                  | Squash, from `feature/CAS3-ID-description` or `bugfix/CAS3-ID-description` |
| `release/X.Y.0` | One version. It leaves from `develop` | Squash, from `bugfix/CAS3-ID-description`                                  |
| `staging`       | The version that is being validated   | Merge commit, from `release/X.Y.0`                                         |
| `master`        | Released versions                     | Merge commit, from `release/X.Y.0`                                         |

- Nothing is pushed directly to any of them.
- The pull request title starts with `feat`, `fix`, `refactor`, `test`, `docs` or `chore`. It becomes the commit message on `develop`.
- A hotfix, `hotfix/CAS3-ID-description`, leaves from `master` and only carries the correction. It goes into `develop` first and, once it was tested there, into `master` and `staging`: always with a merge commit.
- A version is a `vX.Y.Z` tag on `master`. Once published, it is never moved or deleted: a mistake is fixed in the next version.
- After each version, `master` is merged into `develop`.

The checks come from [platform-cicd](https://github.com/doctagrouparg/platform-cicd) and are required to merge into these branches.

## License

`UNLICENSED`. The code can be read, but no permission is granted to use it.
