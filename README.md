# cloud-asset-s3-backend

API, workers, scheduler, migrations and delivery gate of cloud-asset-s3, the media asset management, optimization, and delivery platform for images and video.

> Work in progress: a person can [sign in](#sessions) and manage the [projects](#projects), and nothing else yet. The dashboard has no page for it, and the workers and the scheduler start, but have nothing to do.

> This repository is public. It holds no keys, addresses, domains or client names, and that includes the tests and `.env.example`.

## Requirements

Docker with Compose 2.24 or later, git and `make`. The rest is inside the containers.

On Linux, your user has to be the number 1000 (`id -u`). It is the one that the containers use to write in this folder.

## Development

The [dashboard](https://github.com/doctagrouparg/cloud-asset-s3-frontend) is in another repository. Clone both next to each other, and `make up` starts everything:

```bash
git clone https://github.com/doctagrouparg/cloud-asset-s3-backend.git
git clone https://github.com/doctagrouparg/cloud-asset-s3-frontend.git
cd cloud-asset-s3-backend
cp .env.example .env
make up
```

| Address                      | What answers                                                              |
| ---------------------------- | ------------------------------------------------------------------------- |
| http://admin.localhost       | The dashboard and, under `/api/`, the API. The browser only uses this one |
| http://localhost:3000/api/v1 | The API alone                                                             |
| http://media.localhost:8787  | The [delivery gate](#files). For now it answers `404` to everything       |

When a change is saved, the programs start again on their own, and the browser shows the ones of the dashboard. If its repository is missing, the rest starts the same.

| Command         | What it does                                                                     |
| --------------- | -------------------------------------------------------------------------------- |
| `make up`       | Starts the five programs, PostgreSQL, Redis, the delivery gate and the dashboard |
| `make logs api` | Shows what a service says. Without a name, what all of them say                  |
| `make sh api`   | Opens a terminal inside a service                                                |
| `make down`     | Stops everything. The data is still there the next time                          |
| `make reset`    | Stops everything and deletes the data                                            |

- After a `git pull` in either repository, or after a change in `.env`, run `make up` again: the data stays. If `.env.example` has new variables, copy them to your `.env` first.
- If it says that a service is unhealthy or did not complete, `make logs` with its name says why.
- Inside the containers, each service is called by its name: `postgres`, `redis`, `api`. The dashboard only reaches the last one.
- Open the dashboard in Chrome or Firefox. Without HTTPS, Safari does not keep the cookie of a session.
- In VS Code, the Dev Containers extension opens the code inside the container: _Reopen in Container_.

The scripts run inside, in `make sh api`:

| Command                  | What it does                                                    |
| ------------------------ | --------------------------------------------------------------- |
| `pnpm run lint`          | Checks format, code, migrations and [modules](#modules)         |
| `pnpm run lint:fix`      | Fixes what can be fixed automatically                           |
| `pnpm run typecheck`     | Checks types                                                    |
| `pnpm test`              | Runs the tests                                                  |
| `pnpm run build`         | Compiles to `dist/`                                             |
| `pnpm run dev`           | Starts a program and watches `src/`. `make up` already runs it  |
| `pnpm run generate`      | Writes what the code knows of the tables. What needs it runs it |
| `pnpm run openapi`       | Writes the [contract](#contract) of the API                     |
| `pnpm run openapi:check` | Says if a change [breaks it](#changes-that-break-it)            |
| `pnpm run db:plan`       | Writes a [migration](#database), without applying it            |
| `pnpm run db:migrate`    | Applies the ones that are missing                               |
| `pnpm run create-admin`  | Creates the [first administrator](#first-administrator)         |
| `pnpm add`               | Adds a dependency                                               |

The tests use a real PostgreSQL and a real Redis, with databases and queues of their own. Inside the containers, they are the ones of `make up`. Outside, they start others with Docker, and delete them at the end.

Two of them only run outside, after a `pnpm install`: `pnpm run test:image`, for the image, and `pnpm run test:environment`, for what `make up` starts, with the dashboard if it is there. They need pnpm on your machine, in the version set by `packageManager` in `package.json`. The version of Node.js is the one of `devEngines`, and pnpm downloads it if it is missing.

Direct dependencies use exact versions, and `pnpm-lock.yaml` is always committed.

## Environment variables

The programs check theirs when they start. If one is missing or is not valid, they say which one and end. The rest of the code imports `env` from `src/config/env.ts`: `pnpm run lint` rejects `process.env` anywhere else.

| Variable             | What it is                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`            | Where it runs: `local`, `develop`, `staging` or `production`                                                   |
| `NODE_ENV`           | `production` in the three deployed environments, and the image already has it. If it is missing, `development` |
| `PORT`               | Port where the API listens. With `make up`, the one of your machine                                            |
| `DASHBOARD_PORT`     | Port of the dashboard on your machine. Only `make up` uses it                                                  |
| `MEDIA_PORT`         | The same, for the delivery gate                                                                                |
| `DATABASE_URL`       | PostgreSQL connection. It is a secret                                                                          |
| `DATABASE_OWNER_URL` | The same database, with the user that can change the tables. It is a secret, and only `migrate` needs it       |
| `REDIS_URL`          | Redis connection. It is a secret                                                                               |
| `TEMP_DIR`           | Folder where a file waits, from when it arrives until it is processed. All the programs share it               |
| `ADMIN_URL`          | Address of the dashboard. Only the API needs it, for the [sessions](#sessions), and `make up` sets it          |
| `SESSION_SECRET`     | What the CSRF token of the sessions is made with. It is a secret, and only the API needs it                    |
| `ENCRYPTION_KEY`     | What the secrets of the [second factor](#second-factor) are encrypted with. It is a secret, only for the API   |
| `IMAGE_MAX_BYTES`    | The most that an image can have in any [project](#projects). If it is missing, 25 MB. Only the API needs it    |
| `VIDEO_MAX_BYTES`    | The same, for a video. If it is missing, 200 MB                                                                |
| `VIDEO_MAX_SECONDS`  | How long a video can be. If it is missing, 5 minutes                                                           |
| `APP_VERSION`        | Version that the [logs](#logs) show. Nobody sets it here: the image has it since it is [built](#image)         |

## Database

PostgreSQL has two users, so that neither a mistake nor an attack on the API can delete a table:

| User    | Variable             | What it can do                                                                                  |
| ------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| `app`   | `DATABASE_URL`       | Read and write. The programs connect with it. Of the [audit log](#audit-log), only read and add |
| `owner` | `DATABASE_OWNER_URL` | Also create, change and drop tables. Only the migrations use it                                 |

The first migration gives `app` its permissions on every table that comes after it. The users are not in the migrations: on your machine, `compose.yaml` creates them. In a server, both have to exist before the first deployment, with these names, and `owner` has to own the database.

To change the tables, first change `prisma/contract.prisma`. Then, in `make sh api`:

```bash
pnpm run db:plan --name add_projects
```

It writes the migration in `prisma/migrations/app/` and shows its SQL, without running it. Read it before going on. If data would be lost, it stops and asks what was renamed and what was deleted. `pnpm run db:migrate` applies it, and `make up` applies the ones that come from others.

- Commit everything that changes in `prisma/`. Without one of the two commands, `pnpm test` fails.
- What runs is the `ops.json` of the migration. To add SQL of your own, write it in its `migration.ts`, as the first one does, and run that file with `node`: it writes the other one again.
- Once a migration ran in a server, it is never changed. The correction is another migration.
- If one fails, `migrate` ends with an error that says which one and why, and leaves the tables as they were.
- If the database is of a later version, `migrate` says so and changes nothing. That way, a server can go back to the previous image.

Each migration goes from one version of the tables to another, so two branches cannot add theirs at the same time. In the second one, Git finds a conflict in `prisma/migrations/app/refs/db.json`:

1. Keep the file of `develop`, and delete the folder of your migration.
2. Write it again with `pnpm run db:plan`.
3. Your database still has the old one: run `make reset`, `make up` and, inside, `pnpm run db:migrate`.

If `migrate` does not let `make up` finish, `make logs migrate` shows one of these codes:

| Code                               | What happens                                              | What to do                                                                                                                                    |
| ---------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `MIGRATION.PATH_UNREACHABLE`       | `prisma/contract.prisma` has a change without a migration | Write it with `docker compose run --rm --no-deps api pnpm run db:plan --name add_projects`. Then `make up` and, inside, `pnpm run db:migrate` |
| `MIGRATION.SIGNATURE_NOT_IN_GRAPH` | The database has a migration that is not in this branch   | `make reset`. It deletes the data                                                                                                             |

## Files

The files are in a private bucket of Cloudflare R2. The programs use it with the API of S3, and the delivery gate, in `gate/`, hands them over. It is a program for Cloudflare Workers, and for now it has nothing to hand over.

On your machine nothing talks to Cloudflare. `make up` starts the local engine of Workers, which runs the gate and is also the storage: what the programs upload is what the gate reads. Its files are at http://media.localhost:8787/cdn-cgi/explorer, and this uploads one. It asks for the password, which is `local`:

```bash
curl --aws-sigv4 aws:amz:auto:s3 --user local --upload-file photo.webp \
  http://media.localhost:8787/cdn-cgi/local/r2/s3/cloud-asset-s3-local/photo.webp
```

| Variable                                   | What it is                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| `R2_ENDPOINT`, `R2_BUCKET`                 | Where the storage is, and its bucket                                     |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Its key. It is a secret                                                  |
| `MEDIA_URL`                                | Address of the gate, for the browsers. With `make up`, it is already set |

- No program reads them yet, so none of them checks them when it starts.
- The storage only answers to `localhost`, or to a name that ends in `.localhost`. So inside the containers it is `media.localhost`, and not `gate`.
- The API of S3 of the local engine is still experimental, and an update of `wrangler` could change it. The tests of the gate would say so.

The gate is another package, with its own dependencies. Its scripts are `pnpm run typecheck`, `pnpm test` and `pnpm run lint`, which checks `wrangler.jsonc`. They run in `make sh gate` or, outside, in `gate/`. The format is checked by the `lint` of the backend.

## First administrator

Nobody can sign up, so the first `SUPER_ADMIN` is created by hand, with a command that only works while there is none:

| Where           | Command                                                                     |
| --------------- | --------------------------------------------------------------------------- |
| On your machine | `pnpm run create-admin admin@ejemplo.test`, in `make sh api`                |
| In a server     | `docker compose exec api node dist/main.js create-admin admin@ejemplo.test` |

It asks for the name and, twice, for the password, which is not shown. The password is never an argument: it would stay in the history of the terminal.

- A password has 12 characters or more, and is not one of the most common ones. Nothing else is asked, like numbers or symbols.
- The database only keeps its hash, made with Argon2id. `src/modules/users/passwords.ts` has its parameters.

## Sessions

A person signs in to the dashboard with an email and a password, and with a code if they have a [second factor](#second-factor). Then the browser gets a cookie:

| Route                                | What it does                                                           |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `POST /api/v1/auth/login`            | Signs in, with an `email` and a `password`                             |
| `GET /api/v1/auth/session`           | Says who is signed in, and what they can do                            |
| `POST /api/v1/auth/logout`           | Signs out                                                              |
| `POST /api/v1/auth/password`         | Changes the own password, with a `currentPassword` and a `newPassword` |
| `GET /api/v1/auth/sessions`          | Lists the own open sessions                                            |
| `DELETE /api/v1/auth/sessions/{id}`  | Closes one of them                                                     |
| `GET /api/v1/users/{id}/sessions`    | Lists the open ones of another person. It needs `users:read`           |
| `DELETE /api/v1/users/{id}/sessions` | Closes all of them. It needs `users:write`                             |

- A session ends after 8 hours without being used, and 7 days after signing in at most. `src/modules/auth/auth.service.ts` has both times.
- The sessions are in PostgreSQL, and each request looks for its own. So signing out, or disabling a user, counts from the next one.
- The cookie has a token, and the database only has its hash. The token is not in any answer, and the code of a page cannot read the cookie.
- Signing in always gives another token. It closes the session that the browser had, and deletes the ones of that person that already ended.
- An email that nobody has, a wrong password and a disabled user get the same `401`, in the same time.
- Changing the password closes every session of that person, also the one that asks for it. Whoever was signing in with the old one at that moment does not get in either.
- A session keeps the IP address and the browser that it was opened from. The address is the one that Nginx says in `X-Forwarded-For`, as in `nginx.conf`.
- The lists say that of each one, when it was opened and used, and which one is asking, in `current`. The `id` is not the token: it only serves to close it.
- Closing the one in use is the same as signing out. The `id` of a session of another person gets a `404`, as if it did not exist.

### Too many attempts

After 5 attempts that fail in 15 minutes with the same email, or 20 from the same address, the next one gets a `429`, even with the right password. `Retry-After` says how many seconds to wait. `src/modules/auth/login-attempts.ts` has the limits.

- Signing in puts the counter of the email back to zero, but not the one of the address.
- A wrong current password, when somebody changes it or turns on their second factor, counts as one more attempt.
- The codes of the second factor have the same limits, but their own counter for each email. Only a right code puts it back to zero: whoever has the password cannot go on trying codes.
- They count before checking the password, which is slow. That way, many at the same time do not get past the limit.
- The counters are in Redis. If it does not answer, nobody new signs in until it is back, and the open sessions go on.

### Second factor

It adds the codes of 6 digits of an application, like Google Authenticator, to the password. A `SUPER_ADMIN` and an `ADMIN` need it, because they can change something. For a `VIEWER` it is optional.

| Route                           | What it does                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/auth/mfa/setup`   | Gives the secret for the application: `secret`, to write it, and `uri`, for the QR code. It needs `currentPassword` |
| `POST /api/v1/auth/mfa/confirm` | Turns it on, with a first `code` of the application. Answers with the `recoveryCodes`                               |
| `POST /api/v1/auth/mfa/verify`  | Ends signing in, with a `code` of the application or a recovery one                                                 |
| `POST /api/v1/auth/mfa/disable` | Turns it off, with `currentPassword` and a `code`. If the role needs it, answers a `409`                            |
| `DELETE /api/v1/users/{id}/mfa` | Turns off the one of another person, and closes their sessions. It needs `users:write`                              |

Whoever needs it and does not have it signs in with the password, and can only turn it on or sign out. Any other route answers a `403` with the code `MFA_SETUP_REQUIRED`. `GET /auth/session` says so in `mfa`: it is `required` and not `enabled`. It is looked at in each request, so it also counts for whoever changes their role with a session open.

With it on, signing in has two steps:

1. `POST /auth/login` answers `{ "mfaRequired": true }`. There is no session yet: the browser gets another cookie, which only works for the next step and for 5 minutes.
2. `POST /auth/mfa/verify` opens the session, and answers the same as signing in without a second factor.

If the second step answers a `401`, its `code` says what to do. With `INVALID_CODE` the person writes another code, and with `UNAUTHORIZED` they start again: the 5 minutes passed, their password changed, or their second factor was reset.

- It is not on until a code confirms that the application has the secret. Starting again gives another one, and the one before stops working.
- The code before and the one after are good too, so a phone can have its clock wrong by 30 seconds.
- A code works once, also the one that turned it on. After it, the ones before do not work either.
- There are ten recovery codes, for when the application is not at hand. Each one works once. Only that answer has them: the database has their hash.
- The codes can be written with spaces, with dashes and in lower case.
- The database has the secret encrypted with `ENCRYPTION_KEY`, which is another one in each environment. Without that key nobody can read it, so if the key is lost or changes, everybody has to turn on their second factor again.
- Whoever has it on gets a `409` when they turn it on again.
- Whoever lost their phone and their recovery codes asks a `SUPER_ADMIN` to reset it. They sign in with the password alone, and turn it on again.
- Nobody can reset their own: with a session that somebody left open, that would be turning it off without a code.

> If the only `SUPER_ADMIN` loses their phone and their recovery codes, there is no way to get in yet. Keep those codes in a safe place, or have two people with that role.

### Changes from other sites

The browser sends the cookie by itself, even if it is another site that makes the request. So a change that comes with the cookie needs two more headers. Without one of them it gets a `403`, and changes nothing:

| Header         | What it has                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `Origin`       | The address of the dashboard, `ADMIN_URL`. The browser writes it, and signing in needs it too    |
| `X-CSRF-Token` | The `csrfToken` that `POST /auth/login` and `GET /auth/session` answer. Each session has its own |

- [`allow()`](#permissions) checks both, so a new route does not have to do anything else. A `GET` does not need them, so it can never change anything.
- To sign in from a terminal, write that header: `curl --header "Origin: http://admin.localhost"`.

## Permissions

Each person has a role, and each role has some permissions. They are the same in every project:

| Role          | What it can do                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `SUPER_ADMIN` | Everything                                                                                               |
| `ADMIN`       | Everything but the users, the settings of the platform, and the API keys that work in every project      |
| `VIEWER`      | See projects, the library, jobs, domains and statistics. Not the webhooks, the API keys or the audit log |

Every route starts by saying who can use it, with `allow()`. The `auth` module makes it, and `src/app.ts` gives it to the routes of the other ones:

```ts
router.get("/", allow("projects:read"), controller.list);
router.post("/", allow("projects:write"), controller.create);
```

- Besides a permission, it takes `"session"`, for whoever signed in, and `"public"`, for anybody. `"mfa-pending"` is only for what somebody can do before turning on the [second factor](#second-factor) that their role needs.
- If a route does not start with it, the API does not start, and the error says which one it is.
- Without the permission, the answer is a `403`. The permission is looked at after the session and before what the client sent.
- The role is read in each request, so another one counts from the next.
- `src/shared/permissions.ts` has all the permissions, and `src/modules/users/roles.ts` the ones of each role. The dashboard does not have its own list: it gets the ones of the person when signing in.

## Projects

Each application that uses the platform is a project. Adding one does not need code or a deployment: `POST /api/v1/projects` with its name and its slug is enough. It starts enabled, with a quota of 10 GB, 10,000 files and 60 minutes of video a month, and without uploads from the browser. For now nobody checks the quotas, and no route changes them.

- The slug has lowercase letters, numbers and hyphens, and no other project can have it. The addresses of the files have the ID, so changing the slug breaks none of them.
- Each project has its own limits for a file: the bytes of an image, and the bytes and the seconds of a video. They cannot be higher than the ones of the platform, which are [variables](#environment-variables). If the platform lowers its own, those also count for the projects that had higher ones.
- If the platform raises its own, the projects that are already there keep theirs, until somebody changes them.
- The MB and the GB are the ones of 1024: 25 MB are 26,214,400 bytes.

## Audit log

The `AuditLog` table says who did what, when, from which IP address, in which project and in which request. The `audit` module adds each record in the same transaction as the change, so both are saved or none is. `src/modules/users/` shows how, with `inTransaction`:

```ts
await audit.record({
  actor,
  action: "user.created",
  resourceId: id,
  projectId: null,
  changes: { name: { to: "Ana" } },
});
```

- A new `action` goes in the list of `src/modules/audit/audit.service.ts`.
- `actor` is a user or an API key, with its IP address. [`allow()`](#permissions) leaves it in `response.locals.actor`. What nobody asked for by the API, like a scheduled task, is `system`.
- `projectId` can only be `null` if the change is not about a project. With it missing, the people of that project would not see it.
- `changes` has what each field had and has. If one of them is a password, a key or a token, `record()` fails, and so does the change: that it changed is already in `action`.
- A record is never changed or deleted. No route does it, and PostgreSQL does not let the programs do it either.
- It keeps the email of the user, so it still says who it was when that user is not there anymore.

`GET /api/v1/audit-logs` lists them, from the newest to the oldest, for whoever has `audit:read`. It is a [list with a cursor](#lists-that-grow-without-end), and these leave out the rest. With several, a record has to match all of them:

| Parameter    | Which ones                                           |
| ------------ | ---------------------------------------------------- |
| `projectId`  | The ones about that project                          |
| `actorId`    | What that user or that API key did                   |
| `action`     | The ones of that action, like `user.created`         |
| `from`, `to` | Since `from`, and before `to`: that one is not in it |

## Queues

What takes a while does not run in the API. The API leaves a job in a queue, and a worker does it. The queues are in Redis, and [BullMQ](https://docs.bullmq.io) handles them.

```ts
// Where the API adds the job.
const images = createQueue<"assetId">("images");
await images.add("process", { assetId }, { jobId: assetId });

// In the program that does it, in src/entrypoints/.
await runWorkers(() => [
  createWorker<"assetId">("images", (job) => processImage(job.data.assetId)),
]);
```

- A job only carries identifiers, and its worker looks for the rest in the database. With anything else, the code does not compile.
- `add()` puts the `requestId` in the job, so that the [logs](#logs) of its worker have it too. `addBulk()` does not.
- Always give a job the same `jobId`. If Redis does not answer, `add()` fails after two seconds, but the job may still get there later. Redis ignores the ones that it already has.
- A worker that is asked to stop finishes its job and takes no other. If it dies, another one does the job again about a minute later, so doing it twice cannot change the result.
- If Redis is off, the workers wait for it, and the API still answers whatever does not need a queue.
- Redis needs `appendonly yes` and `maxmemory-policy noeviction`, like in `compose.yaml`. With anything else it can lose jobs, so the workers do not start.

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
- `requestId` is also in the `X-Request-Id` header of every answer, and in the [logs](#logs).
- Every answer has the security headers of [Helmet](https://helmet.js.org), with its default values. Nginx does not have to add them: they would arrive twice.
- Every answer has `Cache-Control: no-store`, so that the browser does not keep a copy of it.
- Only `VALIDATION_ERROR` has `details`. If the body is missing or cannot be read, `field` is `body`.

| In a route                    | Use                                                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| To say who can use it         | `allow()`, before anything else. See [Permissions](#permissions)                                         |
| To answer                     | `sendData()`, from `src/shared/responses.ts`                                                             |
| To answer a list              | `src/shared/pages.ts`, or `src/shared/cursor.ts` if it [grows without end](#lists-that-grow-without-end) |
| To check what the client sent | `schema.parse()`. What is not valid gets a `400`                                                         |
| To reject a request           | `throw` one of the errors of `src/shared/errors/app-error.ts`                                            |

Any other error gets a `500` that does not say what happened: the log does. To check something that the client did not send, like the answer of another service, use `safeParse()`. With `parse()`, the client would get a `400` for a mistake that is not its own.

### Changes

Two people can have the same thing open, and the second one that saves cannot delete what the first one did. That is why a `PATCH` also brings `updatedAt`, as it came when it was read. If somebody changed it since then, nothing changes and the answer is a `409` with the code `EDIT_CONFLICT`. It is not the same as `CONFLICT`, which says that a value is already taken, like the slug of a project.

`src/modules/projects/` shows how to make one:

1. In the table, `updatedAt` is a `temporal.UpdatedAt`.
2. The schema of the body is a `z.strictObject()`, so that a field that cannot be changed there gets a `400`, and not a `200` that did nothing.
3. The repository changes the row only if it still has that `updatedAt`, in the same query: looking at it before is not enough.
4. The service gives it a later one, even if the clock did not move, and does not record a change that changes nothing.

### Lists

They are given in pages. `page` says which one, from 1 on, and `pageSize` how many go in each one: 20 if it is missing, and 100 at most. `meta` says how many rows and how many pages there are, in `total` and `totalPages`. After the last page, the list is empty.

`src/modules/auth/` shows how to make one, with the sessions:

1. In its schemas, `...pageQuery` goes with the filters, and `pageMetaSchema` in the `meta` of `describeRoute()`.
2. The service gives `toRange()` to the repository, and `toPageMeta()` makes the `meta`.
3. The repository also sorts by `id`. Without it, two rows with the same date could change places, and one of them would be missing from the pages.

### Lists that grow without end

These also go in pages, from the newest to the oldest, but nobody counts how many there are. `limit` says how many go in a page: 50 if it is missing, and 100 at most. `meta.nextCursor` is what to send in `cursor` to get the next page. The last one does not have it. New rows do not move the ones of the next pages.

`src/modules/audit/` shows how to make one:

1. In its schemas, `...cursorQuery` goes with the filters, and `cursorMetaSchema` in the `meta` of `describeRoute()`.
2. The service asks for one row more than `limit`, and `toPage()` makes the page and its cursor.
3. The repository sorts by `createdAt` and by `id`, because two rows can have the same date. Besides `cursor()`, it needs the condition on the date that is there: without it, PostgreSQL reads every newer row.
4. The table needs an index that ends with those two columns, like `[projectId, createdAt, id]`.

## Contract

`openapi.json` says what each route receives and what it answers. The types of the dashboard and of the SDK come from it. Nobody writes it by hand: it comes from the same Zod schemas that check each request.

After adding or changing a route:

1. Describe it in the `*.schemas.ts` of its module with `describeRoute()`, as the [sample](#modules) does. Its `access` is the one that the route says with `allow()`, and `change: true` goes in the ones that are not a `GET`. Of its errors, only the ones of its own: the ones for a value that is not valid, for not being signed in, for a missing permission, for a change from another site and for a failure are added by themselves.
2. If it is the first one of its module, add its paths in `scripts/openapi.ts`.
3. Run `pnpm run openapi`, and commit `openapi.json` too.

`pnpm test` fails if a route is not in the contract, or if the contract says that others can use it, and says which one. It also fails if `openapi.json` is not the one that the code generates, if it is not valid, or if a route does not ask for the CSRF token and the contract says that it does.

- `/health` and `/ready` are not in it: only Docker uses them.
- If a merge leaves a conflict in `openapi.json`, solve the ones of the code and run `pnpm run openapi` again.
- Each version has its own, in its tag. To download the one of `v1.5.0`:

  ```sh
  curl --fail --remote-name https://raw.githubusercontent.com/doctagrouparg/cloud-asset-s3-backend/v1.5.0/openapi.json
  ```

### Changes that break it

An SDK that is already installed cannot be updated. So the `Contract` check compares `openapi.json` with the one of the last published version, and fails if a change breaks who already uses it. It says which route and which field. To run it before the pull request: `git fetch --tags` and `pnpm run openapi:check`.

| Goes in                                  | Breaks                                                      |
| ---------------------------------------- | ----------------------------------------------------------- |
| A new route, field or optional parameter | One that is removed or has another name, even if deprecated |
| A new value in a list of an answer       | One that a request could send and now is not accepted       |
| A looser validation                      | A stricter one, or something that now is required           |
| A longer text or a bigger number         | Another type, or a field that now can be `null`             |

If it breaks, look first for a way that does not, like adding the new field and keeping the old one. If it is still worth it, copy the lines that the check printed to `BREAKING_CHANGES.md`, under the reason: it lets those through, and who reviews the pull request sees them. Until the SDK is published and the API is deployed for the first time, any change can go in like that. After that, each one is analyzed.

- Until the first version, there is nothing to compare with, so nothing fails.
- It only sees the shape. A field that means something else, or another default value, goes in without warning.
- It cannot know if a new `pattern` is looser or stricter, so it always fails.

## Logs

The programs log with `logger`, from `src/shared/logger.ts`. Every line is a JSON:

```json
{
  "level": "info",
  "time": "2026-12-25T15:04:05.678Z",
  "service": "image-worker",
  "version": "develop-aabb001-152",
  "requestId": "…",
  "assetId": "…",
  "jobId": "…",
  "queue": "images",
  "ms": 1250,
  "msg": "Job completed"
}
```

With the `requestId` that a client got, `make logs | grep` shows its request, the reason of its error and the jobs that it added. What does not come from a request has an ID of its own: the one of the job, for a scheduled task, or one for each time that a program starts.

| To                                                        | Use                                              |
| --------------------------------------------------------- | ------------------------------------------------ |
| Log something                                             | `logger.info({ assetId }, "Asset hidden")`       |
| Log an error                                              | `logger.error({ err: error }, "Cannot hide it")` |
| Add the project to all the lines that a request still has | `addIds({ projectId })`                          |

The requests and the jobs already log how they end. Of a request, only its method, its path, its status and how long it took.

No line shows a password, a key, a token, a cookie, an email, or the name or the content of a file. `src/shared/hide-secrets.ts` has the list of what it hides: by the name of the property that has it, or by its shape in the middle of a text. So the data goes in the object, never in the text: in `"Cannot open ana.jpg"`, nothing says that it is the name of a file.

On your machine, Docker keeps up to 30 MB of each service, and deletes the oldest.

## Health

Two addresses say how the API is. They need no key, and only answer `OK` or `Service Unavailable`. The [logs](#logs) have the reason of each `503`, and nothing about the rest.

| Address   | It answers `200` when the API                                                         |
| --------- | ------------------------------------------------------------------------------------- |
| `/health` | Is running                                                                            |
| `/ready`  | Also reaches PostgreSQL and Redis, and can write in `TEMP_DIR`. If not, it is a `503` |

The other programs get no requests, so each one leaves a heartbeat in Redis every minute. After 3 minutes without another one, it counts as down.

Docker asks the API if it is ready, and looks for the heartbeats of the others. `docker compose ps` shows the result.

Docker starts a program again when it ends, but not when it is stuck. So a program that is stuck for 3 minutes ends by itself, and the log says so. With `APP_ENV=local` it does not, because a breakpoint looks the same.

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

A person runs one more by hand, `create-admin`, for the [first administrator](#first-administrator).

When Docker stops a program, it accepts nothing else and finishes what is in progress, for up to 30 seconds. All of them run as `node`, a user without privileges that cannot change the code.

In the compose file of the servers, every program except `migrate` needs:

- `stop_grace_period: 40s`. Docker only waits 10 seconds before killing it.
- `restart: unless-stopped`. It is how a program starts again after it fails, or after it is stuck.
- The same volume in `TEMP_DIR`. In `/var/tmp`, a new one already lets `node` write in it.
- A health check, with the times of `compose.yaml`. For the API, `wget -qO /dev/null http://localhost:3000/ready`. For the others, `node dist/healthcheck.js` and the name of the program.

To build it with the version that its logs show, add `--build-arg APP_VERSION=…`. Without it, they say `unknown`.

## Publish the image

Merging does not publish anything. A person does it, in **Actions → Deploy → Run workflow**. The branch and the environment have to be the same one, `develop` or `staging`: if they are not, it is rejected and nothing is built.

It runs the checks again, builds the image and leaves it in `ghcr.io/doctagrouparg/cloud-asset-s3-backend`. The page of the run shows its tag and its digest.

| Environment | Tag of its image            |
| ----------- | --------------------------- |
| `develop`   | `develop-aabb001-152`       |
| `staging`   | `staging-1.5.0-bbcc002-153` |

- The tag has the commit and the number of the run, so it is never written twice. The one of `staging` also has the version of its release: without a release, it is rejected too.
- For now it does not deploy: there is no server yet.
- The [logs](#logs) of the image show its tag as their version.
- The package is private. To download an image, a server logs in with a token that can only read packages (`read:packages`).

## Structure

| Folder             | What goes in it                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `src/entrypoints/` | One file for each program. `src/main.ts` starts them by their name                        |
| `src/config/`      | Environment variables                                                                     |
| `src/lib/`         | Database, Redis, queues, storage and health                                               |
| `src/modules/`     | One folder for each module of the API                                                     |
| `src/processing/`  | Image and video processing                                                                |
| `src/shared/`      | Errors, middlewares, format of the answers, logger and shutdown                           |
| `src/generated/`   | What the code knows of the tables. `pnpm run generate` writes it, and it is not committed |
| `gate/`            | [Delivery gate](#files). It runs on Cloudflare, so it is not in the image                 |
| `scripts/`         | What only runs to develop, like the one that writes the [contract](#contract)             |
| `prisma/`          | Database schema and migrations                                                            |
| `tests/`           | Tests of the program as a whole. The ones of a single file go next to it                  |

## Modules

The API is one program, divided in modules. Each one is a folder in `src/modules/`, and the rest of the code can only import its `index.ts`.

To create one, copy the sample, `src/modules/examples/`, and replace `example` with the name of the new one in singular, also in the names of the files. Each file says what goes in it. Nothing uses the sample, and it is not in the image. If the new one has routes, add them in `createRoutes()`, in `src/app.ts`: `routes.use("/folders", createFoldersModule({ db }).createRouter(allow))`.

The queries of a project always filter by it. They go through `db.orm`, which fails if the value of a filter is `undefined`. `db.sql` does not check it, and without a filter it changes every row.

`pnpm run lint` rejects:

- A module that is not in the list of `.dependency-cruiser.ts`, or that uses one that is not in its own. All of them can use `audit`, `settings` and `usage`, which use none.
- An import of a file of a module that is not its `index.ts`, even if it is only for a type.
- A module used outside `src/modules/`, `src/app.ts` and `src/entrypoints/`. Otherwise, two modules could reach each other through a shared file.
- A file that gets back to itself by following its imports.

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

The checks come from [platform-cicd](https://github.com/doctagrouparg/platform-cicd), except the one of the [contract](#changes-that-break-it), and are required to merge into these branches.

## License

`UNLICENSED`. The code can be read, but no permission is granted to use it.
