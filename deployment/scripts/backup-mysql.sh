#!/bin/bash
# Back up one database. See deployment/deploy.config.example for configuration.
set -euo pipefail
umask 077
export LC_ALL=C

fail() {
    echo "MySQL backup failed: $1" >&2
    exit 1
}

config="${MYSQL_BACKUP_CONFIG:-$(cd "$(dirname "$0")/.." && pwd)/config/deploy.config}"
if [[ -f "$config" || -n "${MYSQL_BACKUP_CONFIG:-}" ]]; then
    # shellcheck source=/dev/null
    source "$config"
fi

: "${MYSQL_DATABASE:?Set MYSQL_DATABASE}"
: "${MYSQL_DEFAULTS_FILE:?Set MYSQL_DEFAULTS_FILE to a private MySQL client option file}"
: "${MYSQL_BACKUP_DIR:?Set MYSQL_BACKUP_DIR to a dedicated local directory}"
keep="${MYSQL_BACKUP_KEEP:-7}"
host="${MYSQL_BACKUP_HOST:-}"
remote_dir="${MYSQL_BACKUP_REMOTE_DIR:-}"
port="${MYSQL_BACKUP_SSH_PORT:-22}"

[[ "$MYSQL_DATABASE" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_-]*$ ]] || fail "Invalid database name."
[[ "$keep" =~ ^[1-9][0-9]{0,4}$ ]] || fail "Invalid retention count."
[[ "$MYSQL_BACKUP_DIR" == /* && "$MYSQL_BACKUP_DIR" != / ]] || fail "Use an absolute backup directory."
[[ -f "$MYSQL_DEFAULTS_FILE" && -r "$MYSQL_DEFAULTS_FILE" ]] || fail "Cannot read client option file."
mode=$(stat -c %a "$MYSQL_DEFAULTS_FILE" 2>/dev/null || stat -f %Lp "$MYSQL_DEFAULTS_FILE")
[[ "$mode" == 600 || "$mode" == 400 ]] || fail "Client option file must have mode 600 or 400."

if [[ -n "$host" || -n "$remote_dir" ]]; then
    [[ "$host" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$ ]] || fail "Set a valid MYSQL_BACKUP_HOST."
    [[ "$remote_dir" =~ ^(/[a-zA-Z0-9_.-]+)+$ && "$remote_dir/" != */../* && "$remote_dir/" != */./* ]] ||
        fail "Set a normalized absolute MYSQL_BACKUP_REMOTE_DIR."
    [[ "$port" =~ ^[1-9][0-9]{0,4}$ && "$port" -le 65535 ]] || fail "Invalid SSH port."
fi

mkdir -p "$MYSQL_BACKUP_DIR"
prefix="mysql_${MYSQL_DATABASE}_"
name="$prefix$(date -u +%Y%m%d_%H%M%S).sql.gz"
tmp=$(mktemp "$MYSQL_BACKUP_DIR/.mysql.XXXXXX")
trap 'rm -f "$tmp"' EXIT

# Never put credentials in the process list. Only publish complete, nonempty dumps.
mysqldump --defaults-file="$MYSQL_DEFAULTS_FILE" --single-transaction --quick \
    --no-tablespaces --routines --events --triggers --databases "$MYSQL_DATABASE" | gzip -c > "$tmp"
bytes=$(gzip -dc "$tmp" | wc -c)
(( bytes > 0 )) || fail "Empty dump."
ln "$tmp" "$MYSQL_BACKUP_DIR/$name"
echo "Created local backup $name"

# Stream over SSH and publish without replacing an existing file. If transfer
# fails, preserve the local archive and postpone rotation until the next success.
if [[ -n "$host" ]]; then
    ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -p "$port" "$host" "set -e
        umask 077
        cd '$remote_dir'
        tmp=\$(mktemp .mysql.XXXXXX)
        trap 'rm -f \"\$tmp\"' EXIT
        cat > \"\$tmp\"
        gzip -t \"\$tmp\"
        ln \"\$tmp\" '$name'" < "$tmp"
    echo "Verified off-host backup $name"
fi

# UTC filenames sort chronologically. Rotate this database only.
shopt -s nullglob
archives=("$MYSQL_BACKUP_DIR/$prefix"[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9][0-9][0-9].sql.gz)
for (( i=0; i < ${#archives[@]} - keep; i++ )); do
    rm -f -- "${archives[i]}"
done
