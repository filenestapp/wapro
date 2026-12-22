#!/usr/bin/env bash
# Exercise directory selection without connecting to a database.
set -euo pipefail
unset CDPATH DATABASE_DSN MYSQL_PWD
src="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
root="$tmp/project with spaces"
mkdir -p "$root/server/scripts" "$root/server/migrations" "$root/custom/migrations" "$tmp/bin"
cp "$src/scripts/run-migrations.sh" "$root/server/scripts/"
cp "$src/migrations"/20260812_001_*.sql "$src/migrations"/20260917_001_*.sql "$root/server/migrations/"
cp "$root/server/migrations/"*.sql "$root/custom/migrations/"
ln -s server/migrations "$root/standard"
cd "$root"

# Record SQL sent over stdin and ledger writes. Simulate existing columns.
cat >"$tmp/bin/mysql" <<'MYSQL'
#!/usr/bin/env bash
set -eu
case "$*" in
  *"SHOW TABLES"*) echo schema_migrations ;;
  *"SELECT checksum"*) echo "${RECORDED_HASH:-}" ;;
  *"COLUMN_NAME = 'quoted_message_id'"*) echo "${QUOTED_WIDTH:-191}" ;;
  *"COLUMN_NAME = 'alternate_user_id'"*) echo 512 ;;
  *"COLUMN_NAME = 'sent_user_id'"*) echo 64 ;;
  *"INSERT INTO schema_migrations"*) echo recorded >> "$TRACE" ;;
  *" -e "*) echo "Unexpected SQL query" >&2; exit 1 ;;
  *) cat >> "$TRACE" ;;
esac
if [[ -n ${TARGET:-} ]]; then echo "$*" >> "$TARGET"; fi
MYSQL
chmod +x "$tmp/bin/mysql"
export PATH="$tmp/bin:$PATH" TRACE="$tmp/sql" DB_USER=fixture DB_NAME=fixture DB_HOST=invalid.example
unset RECORDED_HASH QUOTED_WIDTH
run() {
  : > "$TRACE"
  bash server/scripts/run-migrations.sh "$@" > "$tmp/result" 2>&1
}

check_standard() {
  run "$@"
  grep -q "AND COLUMN_NAME = 'sent_user_id';" "$TRACE"
  if grep -q 'ADD COLUMN .*quoted_message_id' "$TRACE"; then return 1; fi
  test "$(grep -c '^recorded$' "$TRACE")" = 2
}

check_standard
check_standard --dir server/migrations
check_standard --dir "$PWD/server/migrations"
check_standard --dir ./server/scripts/../migrations/
check_standard --dir standard

run --dir server/migrations --dry-run
test "$(grep -c '^pending ' "$tmp/result")" = 2
test ! -s "$TRACE"

# With --env-file, connection values from the shell must not be used.
echo 'DATABASE_DSN=file:secret@tcp(file.example:3307)/file_db?parseTime=True' > "$tmp/file.env"
export TARGET="$tmp/target"
DATABASE_DSN='shell:secret@tcp(shell.example:3306)/shell_db' run --env-file "$tmp/file.env" --dry-run
grep -q '^database: file_db at file.example:3307$' "$tmp/result"
grep -q -- '-h file.example -P 3307 -u file file_db' "$TARGET"
if grep -qE 'shell|invalid.example|fixture' "$TARGET"; then exit 1; fi
if grep -q secret "$tmp/result"; then exit 1; fi
echo 'OTHER=1' > "$tmp/file.env"
: > "$TARGET"
if DATABASE_DSN='shell:secret@tcp(shell.example:3306)/shell_db' run --env-file "$tmp/file.env"; then exit 1; fi
grep -q 'Missing database connection' "$tmp/result"
printf 'DATABASE_DSN=%s\n' 'a:secret@tcp(a.example)/a' 'b:secret@tcp(b.example)/b' > "$tmp/file.env"
if run --env-file "$tmp/file.env"; then exit 1; fi
grep -q 'DATABASE_DSN is defined more than once' "$tmp/result"
for other in 'export DATABASE_DSN=' 'DATABASE_DSN =' ' DATABASE_DSN=' 'DATABASE_DSN: ' 'NOTE="ready" DATABASE_DSN='; do
  printf '%s\n' '# DATABASE_DSN: comment' 'DATABASE_DSN=a:secret@tcp(a.example)/a' "${other}b:secret@tcp(b.example)/b" > "$tmp/file.env"
  if run --env-file "$tmp/file.env"; then exit 1; fi
  grep -q 'Write DATABASE_DSN=value' "$tmp/result"
done
if run --env-file ""; then exit 1; fi
test ! -s "$TARGET"
unset TARGET

# Identical filenames and contents in a different directory must run as-is.
run --dir custom/migrations
grep -q 'ADD COLUMN .*quoted_message_id' "$TRACE"
grep -q "AND COLUMN_NAME = 'sent_phone';" "$TRACE"

if QUOTED_WIDTH=12 run --dir server/migrations; then exit 1; fi
grep -q 'Incompatible quoted_message_id' "$tmp/result"
test ! -s "$TRACE"

if RECORDED_HASH=wrong run --dir server/migrations; then exit 1; fi
grep -q 'Checksum mismatch' "$tmp/result"
test ! -s "$TRACE"

# Changed file hashes must not qualify for historical compatibility handling.
for file in server/migrations/*.sql; do echo '-- modified fixture' >> "$file"; done
run --dir server/migrations
grep -q 'ADD COLUMN .*quoted_message_id' "$TRACE"
grep -q "AND COLUMN_NAME = 'sent_phone';" "$TRACE"
echo 'Migration directory checks passed'
