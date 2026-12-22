# First administrator

This package only creates the first platform administrator (`go run ./cmd/migrate -action=create-admin`).

The database schema comes only from the SQL files in `server/migrations`. Apply them with
`server/scripts/run-migrations.sh`. Do not add `.sql` files or schema changes here.
