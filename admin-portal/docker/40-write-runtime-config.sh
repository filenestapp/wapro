#!/bin/sh
set -eu

json_escape() {
  printf '%s' "$1" | tr -d '\r\n' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

api_url="$(json_escape "${VITE_API_URL-}")"
app_env="$(json_escape "${VITE_ENV-production}")"

cat > /usr/share/nginx/html/runtime-config.js <<EOF
window.__WAPRO_RUNTIME_CONFIG__ = {
  VITE_API_URL: "${api_url}",
  VITE_ENV: "${app_env}"
};
EOF
