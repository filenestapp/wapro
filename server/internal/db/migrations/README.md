# Go Data Migrations

This package is only for Go-based data migrations that are executed by the server startup path.

SQL migrations are centralized in:

```text
server/migrations
```

Use `server/scripts/run-migrations.sh` for SQL schema changes. Do not add new `.sql` files in this directory.
