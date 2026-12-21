#!/usr/bin/env bash
# Run the normal Go suite with its opt-in MySQL fixtures on a private server.
# Never start a system service or use a configured database or client profile.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

for program in mysqld mysql go python3; do
  command -v "$program" >/dev/null || { echo "Missing $program" >&2; exit 1; }
done

root=$(mktemp -d /tmp/wapro-test.XXXXXXXX)
socket="$root/mysql.sock"
pid=
cleanup() {
  if [[ -n $pid ]]; then
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" || true
  fi
  rm -r -- "$root"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

options=(--no-defaults --datadir="$root/data" --tmpdir="$root" --secure-file-priv=NULL)
mysqld "${options[@]}" --initialize-insecure >"$root/init.log" 2>&1 || {
  tail -20 "$root/init.log" >&2
  exit 1
}
mysqld "${options[@]}" --socket="$socket" --pid-file="$root/server.pid" \
  --skip-networking --mysqlx=OFF --skip-log-bin --event-scheduler=OFF \
  >"$root/server.log" 2>&1 &
pid=$!

client=(mysql --no-defaults --no-login-paths --protocol=SOCKET --socket="$socket" -uroot -NB)
ready=false
for ((i=0; i<120; i++)); do
  kill -0 "$pid" 2>/dev/null || break
  if [[ -S $socket ]] && "${client[@]}" -e 'SELECT @@skip_networking, @@datadir' >"$root/state" 2>/dev/null; then
    read -r isolated data <"$root/state"
    if [[ $isolated == 1 && $data -ef $root/data ]]; then
      ready=true
    fi
    break
  fi
  sleep 0.25
done
if [[ $ready != true ]]; then
  echo 'Disposable MySQL failed its isolation or readiness check' >&2
  tail -20 "$root/server.log" >&2
  exit 1
fi

# Require the original binding race and reject any skipped MySQL test added
# by later branches. Keep package-level results visible without logging mail.
WAPRO_TEST_MYSQL_SOCKET="$socket" go test -count=1 -json ./... | python3 -c '
import json
import sys

passed = set()
failed = False
for line in sys.stdin:
    event = json.loads(line)
    action = event.get("Action")
    name = event.get("Test", "")
    package = event.get("Package", "")
    if action == "fail" or (action == "skip" and name.endswith("MySQL")):
        print(action, package, name, file=sys.stderr)
        failed = True
    elif action == "pass" and (not name or name.endswith("MySQL")):
        print(action, package, name)
        passed.add(name)
if "TestVerifiedSeatConcurrentBindsMySQL" not in passed:
    sys.exit("Missing the required WhatsApp seat concurrency test")
sys.exit(int(failed))
'
