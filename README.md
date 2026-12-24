# cloud-asset-s3-backend

API, workers, scheduler, migrations and delivery gate of cloud-asset-s3, the media asset management, optimization, and delivery platform for images and video.

> Work in progress: the five programs start, but they do nothing yet.

> This repository is public. It holds no keys, addresses, domains or client names, and that includes the tests and `.env.example`.

## Requirements

pnpm, in the version set by `packageManager` in `package.json`. The scripts run on Node.js 26, in the exact version set by `devEngines`; pnpm downloads it if it is missing. Docker is only needed for the image.

## Development

```bash
pnpm install
cp .env.example .env
pnpm run dev
```

| Command               | What it does                                |
| --------------------- | ------------------------------------------- |
| `pnpm run dev`        | Starts the API with the variables of `.env` |
| `pnpm run lint`       | Checks format, code and the Prisma schema   |
| `pnpm run lint:fix`   | Fixes what can be fixed automatically       |
| `pnpm run typecheck`  | Checks types                                |
| `pnpm test`           | Runs the tests                              |
| `pnpm run test:image` | Builds the image and tests it with Docker   |
| `pnpm run build`      | Compiles to `dist/`                         |

Direct dependencies use exact versions, and `pnpm-lock.yaml` is always committed.

## Environment variables

`src/config/env.ts` checks them when the API starts. If one is missing or is not valid, the API does not start and says which one. The rest of the code imports `env` from there: `pnpm run lint` rejects `process.env` anywhere else.

| Variable       | What it is                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`      | Where it runs: `local`, `develop`, `staging` or `production`                                                   |
| `NODE_ENV`     | `production` in the three deployed environments, and the image already has it. If it is missing, `development` |
| `PORT`         | Port where the API listens                                                                                     |
| `DATABASE_URL` | PostgreSQL connection. It is a secret                                                                          |

## API

Every route starts with `/api/v1`, and every answer has one of these two shapes:

```json
{ "data": { "id": "…" }, "meta": {} }
```

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Datos inválidos",
    "requestId": "…",
    "details": [{ "field": "tags.0.slug", "message": "…" }]
  }
}
```

- `code` never changes, and it is what a program has to look at. `message` is for people: it is in Spanish, and it can change.
- `requestId` is also in the `X-Request-Id` header of every answer, and in the log of each failure.
- Only `VALIDATION_ERROR` has `details`. If the body is missing or cannot be read, `field` is `body`.

| In a route                    | Use                                                           |
| ----------------------------- | ------------------------------------------------------------- |
| To answer                     | `sendData()`, from `src/shared/responses.ts`                  |
| To check what the client sent | `schema.parse()`. What is not valid gets a `400`              |
| To reject a request           | `throw` one of the errors of `src/shared/errors/app-error.ts` |

Any other error gets a `500` that does not say what happened: the log does. To check something that the client did not send, like the answer of another service, use `safeParse()`. With `parse()`, the client would get a `400` for a mistake that is not its own.

## Image

One image has the five programs, so all of them always run the same version of the code. The name after it says which one to start:

```bash
docker build --tag cloud-asset-s3-backend .
docker run --rm --env-file .env --publish 3000:3000 cloud-asset-s3-backend api
```

| Program        | What it runs                                              |
| -------------- | --------------------------------------------------------- |
| `api`          | HTTP and the files that it receives                       |
| `image-worker` | Queue of images                                           |
| `video-worker` | Queue of videos                                           |
| `scheduler`    | Scheduled tasks, webhooks, access logs and maintenance    |
| `migrate`      | Migrations. It runs once for each deployment, and it ends |

When Docker stops a program, it accepts nothing else and finishes what is in progress, for up to 30 seconds. Docker only waits 10 before killing it, so the compose file needs `stop_grace_period: 40s`.

It runs as `node`, a user without privileges that cannot change the code.

## Structure

| Folder             | What goes in it                                                               |
| ------------------ | ----------------------------------------------------------------------------- |
| `src/entrypoints/` | One file for each program. `src/main.ts` starts them by their name            |
| `src/config/`      | Environment variables                                                         |
| `src/lib/`         | Database, Redis, queues and storage                                           |
| `src/modules/`     | One folder for each module of the API                                         |
| `src/processing/`  | Image and video processing                                                    |
| `src/shared/`      | Errors, middlewares, format of the answers, logger and shutdown               |
| `src/generated/`   | Prisma client. `pnpm exec prisma generate` writes it, and it is not committed |
| `gate/`            | Delivery gate. It runs on Cloudflare, so it is not in the image               |
| `prisma/`          | Database schema and migrations                                                |
| `tests/`           | Tests of the program as a whole. The ones of a single file go next to it      |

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
