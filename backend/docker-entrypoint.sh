#!/bin/bash
set -e

if [ -z "${CLOUD_SQL_INSTANCE:-}" ]; then
  exec "$@"
fi

proxy_pid=""
app_pid=""

cleanup() {
  if [ -n "$app_pid" ]; then
    kill "$app_pid" 2>/dev/null || true
  fi

  if [ -n "$proxy_pid" ]; then
    kill "$proxy_pid" 2>/dev/null || true
  fi

  wait 2>/dev/null || true
}

trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

echo "Starting Cloud SQL Auth Proxy..."

cloud-sql-proxy --private-ip --address=127.0.0.1 --port=5432 --health-check --http-address=127.0.0.1 --http-port=9090 --run-connection-test --lazy-refresh --structured-logs "$CLOUD_SQL_INSTANCE" &

proxy_pid=$!

cloud-sql-proxy wait --http-address=127.0.0.1 --http-port=9090 --max=60s

echo "Cloud SQL Auth Proxy is ready."

"$@" &
app_pid=$!

set +e
wait -n -p finished_pid "$proxy_pid" "$app_pid"
exit_code=$?
set -e

if [ "${finished_pid:-}" = "$proxy_pid" ]; then
  echo "Cloud SQL Auth Proxy stopped unexpectedly."
  exit 1
fi

exit "$exit_code"