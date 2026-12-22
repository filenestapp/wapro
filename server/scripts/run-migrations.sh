#!/usr/bin/env bash

set -euo pipefail

unset CDPATH
SCRIPT_DIR="$(cd -P -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BUILTIN_DIR="$SERVER_DIR/migrations"
MIGRATIONS_DIR="$BUILTIN_DIR"
ENV_FILE=""
DRY_RUN=false

usage() {
  cat <<'EOF'
Run WAPro MySQL SQL migrations.

Usage:
  server/scripts/run-migrations.sh [options]

Options:
  --env-file FILE       Load DATABASE_DSN or DB_* values from an env file.
                        Values already set in the shell are then ignored.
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
      ENV_FILE="${2:?--env-file needs a file name}"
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
    # The Go commands also accept other spellings and take the last one. Refuse what could differ.
    !/^[[:space:]]*#/ {
      rest = $0
      if ($1 == key) rest = substr($0, length(key) + 2)
      if (rest ~ ("(^|[^A-Za-z0-9_])" key "[[:space:]]*[=:]")) {
        print "Write " key "=value on its own line in the env file, without export, spaces or a colon" > "/dev/stderr"
        exit 1
      }
    }
    $1 == key {
      if (seen++) {
        print key " is defined more than once in the env file" > "/dev/stderr"
        exit 1
      }
      value = substr($0, length(key) + 2)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
      if ((substr(value, 1, 1) == "\"" && substr(value, length(value), 1) == "\"") ||
          (substr(value, 1, 1) == "'"'"'" && substr(value, length(value), 1) == "'"'"'")) {
        value = substr(value, 2, length(value) - 2)
      }
      result = value
    }
    END { if (seen == 1) print result }
  ' "$file"
}

if [[ -n "$ENV_FILE" ]]; then
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Env file not found: $ENV_FILE" >&2
    exit 1
  fi
  # The named file decides alone. A value left in the shell could select another database.
  for key in DATABASE_DSN DB_HOST DB_PORT DB_USER DB_PASSWORD DB_NAME; do
    value="$(read_env_value "$key" "$ENV_FILE")"
    printf -v "$key" '%s' "$value"
  done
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

echo "database: $DB_NAME at $DB_HOST:$DB_PORT"

if [[ ! -d "$MIGRATIONS_DIR" ]]; then
  echo "Migration directory not found: $MIGRATIONS_DIR" >&2
  exit 1
fi

# Use one physical path for discovery and the two exact file/hash guards.
# A separate directory with copies of the same files must remain custom.
if [[ "$MIGRATIONS_DIR" -ef "$BUILTIN_DIR" ]]; then
  BUILTIN_DIR="$(cd -P -- "$BUILTIN_DIR" && pwd -P)"
  MIGRATIONS_DIR="$BUILTIN_DIR"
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

# Two immutable migrations predate the ledger. A database initialized by
# AutoMigrate may already have their columns. Limit compatibility handling
# to the exact published files in the built-in migration directory.
task_column_width() {
  "${MYSQL[@]}" -N -B -e "
    SELECT COALESCE(MAX(IF(DATA_TYPE = 'varchar', CHARACTER_MAXIMUM_LENGTH, 0)), -1)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'whats_app_message_tasks'
      AND COLUMN_NAME = '$1';"
}

apply_migration() {
  local file="$1" checksum="$2" width
  case "$file:$checksum" in
    "$BUILTIN_DIR/20260812_001_add_whatsapp_message_tasks_quoted_message_id_mysql.sql:921e915ab679862dc13f1250ab4158fe571f6b65d85cbead97647b5922264a00")
      width="$(task_column_width quoted_message_id)"
      if [[ "$width" == -1 ]]; then
        "${MYSQL[@]}" < "$file"
      elif (( width < 191 )); then
        echo "Incompatible quoted_message_id column. Migration not recorded." >&2
        return 1
      fi
      ;;
    "$BUILTIN_DIR/20260917_001_add_whatsapp_message_tasks_sent_phone_mysql.sql:436e8c0efff4991fa0c872c7a0fd3fab17df374d890f5b381e619a3675add21e")
      # The DDL adds sent_user_id but its original guard checks sent_phone.
      # Preserve the preceding width upgrade, even on a partial replay.
      sed "s/AND COLUMN_NAME = 'sent_phone';/AND COLUMN_NAME = 'sent_user_id';/" "$file" | "${MYSQL[@]}"
      width="$(task_column_width sent_user_id)"
      if (( width < 64 )); then
        echo "Incompatible sent_user_id column. Migration not recorded." >&2
        return 1
      fi
      width="$(task_column_width alternate_user_id)"
      if (( width < 512 )); then
        echo "Incompatible alternate_user_id column. Migration not recorded." >&2
        return 1
      fi
      ;;
    *) "${MYSQL[@]}" < "$file" ;;
  esac
}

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
  apply_migration "$file" "$checksum"
  checksum_sql="$(sql_quote "$checksum")"
  "${MYSQL[@]}" -e "INSERT INTO schema_migrations (version, checksum) VALUES ('$version_sql', '$checksum_sql');"
done

echo "migrations complete"
