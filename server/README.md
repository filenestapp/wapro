# WA Plus SaaS Backend

This folder hosts the Gin-based backend service that replaces the local IndexedDB data layer with a multi-tenant, MySQL-driven API.

## Features

- Multi-tenant routing with tenant discovery middleware (default header `X-Tenant-ID`).
- In-memory i18n manager with English and Chinese defaults.
- Modular domain structure (config, db, repositories, services, handlers).
- REST endpoints for the records of the signed-in user (`/api/user/*`).
- Authenticated desktop release publishing with direct Cloudflare R2 uploads.
- Public `electron-updater` feeds and installer download redirects.
- SQL migrations in `migrations`, applied with `scripts/run-migrations.sh`.

## Getting Started

1. Create an empty MySQL database.
2. Copy `.env.example` to `.env` and adjust values, including `DATABASE_DSN`. Write that value without quotes.
3. Create the tables: `scripts/run-migrations.sh --env-file .env`. It must name the intended database and end with `migrations complete`.
4. Create the first platform administrator: set `ADMIN_INITIAL_PASSWORD`, run the commands below, then remove the password. They pass on the connection that step 3 used.

   ```bash
   DSN="$(sed -n 's/^DATABASE_DSN=//p' .env)"
   DATABASE_DSN="${DSN:?}" go run ./cmd/migrate -action=create-admin
   ```

   Continue only if it names the same database and prints `Created the platform administrator` or, on a repeated run, `A platform administrator already exists`.
5. Run `unset DATABASE_DSN` and `go run .`. A value left in the shell would replace the one in `.env`.
   `make dev`, `make run` and `make restart` also read `.env.local`, when it exists. Its values win over those in `.env`, and values set in the shell win over both files. A malformed `.env.local` stops the start. Other commands do not read it. `make sql-migrate` and `cmd/migrate` use `.env`, so keep `DATABASE_DSN` there. Otherwise the server and the migrations use different databases.
6. Sign in, then issue requests with the token, e.g. `curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/user/contacts`.

## Environment Variables

| Name | Default | Description |
| --- | --- | --- |
| `APP_PORT` | `8080` | Port for the HTTP server |
| `TENANT_HEADER` | `X-Tenant-ID` | Header carrying the tenant identifier |
| `DATABASE_DSN` | `root:password@tcp(localhost:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local` | MySQL DSN |
| `JWT_SECRET` | `change-me` | Secret used to sign JWTs (future use) |
| `ADMIN_INITIAL_PASSWORD` | empty | Password for the first platform administrator (`admin`): 12 to 72 letters, digits, `-` or `_`. Not read by the server: run `go run ./cmd/migrate -action=create-admin`. Used only while no platform administrator exists. Run it before customers can register, then remove the password |
| `DESKTOP_UPDATE_R2_PREFIX` | `desktop-updates` | R2 object prefix for desktop releases |
| `DESKTOP_UPDATE_UPLOAD_URL_EXPIRY` | `1h` | Lifetime of direct R2 upload URLs |
| `DESKTOP_UPDATE_DOWNLOAD_URL_EXPIRY` | `1h` | Lifetime of private R2 download URLs |

See [DESKTOP_UPDATES.md](DESKTOP_UPDATES.md) for the release API, R2
configuration, public update endpoints, and the one-command publishing flow.

## Folder Layout

- `internal/config` – environment handling and configuration structs
- `internal/db` – database bootstrapper
- `internal/i18n` – translation manager
- `internal/middleware` – locale and tenant middleware
- `internal/models` – GORM models for core entities
- `internal/repositories` – data access abstractions
- `internal/services` – business logic layer
- `internal/api` – Gin router and HTTP handlers
