#!/bin/sh
set -eu

json_escape() {
  printf '%s' "$1" | tr -d '\r\n' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

api_url="$(json_escape "${NEXT_PUBLIC_API_URL-}")"
google_client_id="$(json_escape "${NEXT_PUBLIC_GOOGLE_CLIENT_ID-}")"

cat > /usr/share/nginx/html/runtime-config.js <<EOF
window.__WAPRO_RUNTIME_CONFIG__ = {
  NEXT_PUBLIC_API_URL: "${api_url}",
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: "${google_client_id}"
};
EOF
