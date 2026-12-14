#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MIGRATIONS_DIR="$SERVER_DIR/migrations"
ENV_FILE=""
DRY_RUN=false

usage() {
  cat <<'EOF'
Run WAPro MySQL SQL migrations.

Usage:
  server/scripts/run-migrations.sh [options]

Options:
  --env-file FILE       Load DATABASE_DSN or DB_* values from an env file.
  --dir DIR             Migration directory. Defaults to server/migrations.
  --dry-run             Print pending migrations without executing them.
  -h, --help            Show this help message.

Connection:
  Prefer DATABASE_DSN in GORM MySQL format:
    user:password@tcp(host:3306)/database?charset=utf8mb4&parseTime=True&loc=Local

  Or provide:
    DB_HOST DB_PORT DB_USER DB_PASSWORD DB_NAME

Examples:
  DATABASE_DSN='user:pass@tcp(localhost:3306)/wapro' server/scripts/run-migrations.sh
  server/scripts/run-migrations.sh --env-file server/.env
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE="$2"
      shift 2
      ;;
    --dir)
      MIGRATIONS_DIR="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

read_env_value() {
  local key="$1"
  local file="$2"
  awk -F= -v key="$key" '
    $1 == key {
      value = substr($0, length(key) + 2)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
      if ((substr(value, 1, 1) == "\"" && substr(value, length(value), 1) == "\"") ||
          (substr(value, 1, 1) == "'"'"'" && substr(value, length(value), 1) == "'"'"'")) {
        value = substr(value, 2, length(value) - 2)
      }
      print value
      exit
    }
  ' "$file"
}

if [[ -n "$ENV_FILE" ]]; then
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Env file not found: $ENV_FILE" >&2
    exit 1
  fi
  DATABASE_DSN="${DATABASE_DSN:-$(read_env_value DATABASE_DSN "$ENV_FILE")}"
  DB_HOST="${DB_HOST:-$(read_env_value DB_HOST "$ENV_FILE")}"
  DB_PORT="${DB_PORT:-$(read_env_value DB_PORT "$ENV_FILE")}"
  DB_USER="${DB_USER:-$(read_env_value DB_USER "$ENV_FILE")}"
  DB_PASSWORD="${DB_PASSWORD:-$(read_env_value DB_PASSWORD "$ENV_FILE")}"
  DB_NAME="${DB_NAME:-$(read_env_value DB_NAME "$ENV_FILE")}"
fi

if [[ -n "${DATABASE_DSN:-}" ]]; then
  eval "$(
    DATABASE_DSN="$DATABASE_DSN" python3 - <<'PY'
import os
import shlex
import sys

dsn = os.environ["DATABASE_DSN"]
if "@tcp(" not in dsn:
    sys.exit("DATABASE_DSN must use user:password@tcp(host:port)/database format")
creds, rest = dsn.split("@tcp(", 1)
user, password = creds.split(":", 1)
host_port, path = rest.split(")/", 1)
if ":" in host_port:
    host, port = host_port.rsplit(":", 1)
else:
    host, port = host_port, "3306"
database = path.split("?", 1)[0]
for key, value in {
    "DB_HOST": host,
    "DB_PORT": port,
    "DB_USER": user,
    "DB_PASSWORD": password,
    "DB_NAME": database,
}.items():
    print(f"{key}={shlex.quote(value)}")
PY
  )"
fi

DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_USER="${DB_USER:-}"
DB_PASSWORD="${DB_PASSWORD:-}"
DB_NAME="${DB_NAME:-}"

if [[ -z "$DB_USER" || -z "$DB_NAME" ]]; then
  echo "Missing database connection. Provide DATABASE_DSN or DB_USER and DB_NAME." >&2
  exit 1
fi

if [[ ! -d "$MIGRATIONS_DIR" ]]; then
  echo "Migration directory not found: $MIGRATIONS_DIR" >&2
  exit 1
fi

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

sql_quote() {
  printf "%s" "$1" | sed "s/'/''/g"
}

MYSQL=(mysql --protocol=tcp -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME")
export MYSQL_PWD="$DB_PASSWORD"

schema_migrations_exists="$("${MYSQL[@]}" -N -B -e "SHOW TABLES LIKE 'schema_migrations';" | tr -d '\r')"
if [[ "$DRY_RUN" != true && -z "$schema_migrations_exists" ]]; then
  "${MYSQL[@]}" -e "
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(255) NOT NULL PRIMARY KEY,
    checksum CHAR(64) NOT NULL,
    executed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  "
  schema_migrations_exists="schema_migrations"
fi

files=()
while IFS= read -r file; do
  files+=("$file")
done < <(find "$MIGRATIONS_DIR" -maxdepth 1 -type f -name '*.sql' | sort)

if [[ ${#files[@]} -eq 0 ]]; then
  echo "No migration files found in $MIGRATIONS_DIR"
  exit 0
fi

for file in "${files[@]}"; do
  version="$(basename "$file")"
  checksum="$(hash_file "$file")"
  version_sql="$(sql_quote "$version")"
  applied_checksum=""
  if [[ -n "$schema_migrations_exists" ]]; then
    applied_checksum="$("${MYSQL[@]}" -N -B -e "SELECT checksum FROM schema_migrations WHERE version = '$version_sql' LIMIT 1;" | tr -d '\r')"
  fi

  if [[ -n "$applied_checksum" ]]; then
    if [[ "$applied_checksum" != "$checksum" ]]; then
      echo "Checksum mismatch for already applied migration: $version" >&2
      echo "  applied: $applied_checksum" >&2
      echo "  current: $checksum" >&2
      exit 1
    fi
    echo "skip $version"
    continue
  fi

  if [[ "$DRY_RUN" == true ]]; then
    echo "pending $version"
    continue
  fi

  echo "apply $version"
  "${MYSQL[@]}" < "$file"
  checksum_sql="$(sql_quote "$checksum")"
  "${MYSQL[@]}" -e "INSERT INTO schema_migrations (version, checksum) VALUES ('$version_sql', '$checksum_sql');"
done

echo "migrations complete"
