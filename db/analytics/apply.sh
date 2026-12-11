#!/bin/sh
set -eu

directory=$(dirname "$0")

run_psql() {
  if [ -n "${LIGHTHOUSE_ANALYTICS_PSQL:-}" ]; then
    $LIGHTHOUSE_ANALYTICS_PSQL "$@"
  else
    psql "${LIGHTHOUSE_ANALYTICS_ADMIN_URL:?Set LIGHTHOUSE_ANALYTICS_ADMIN_URL to the administrative connection URL}" "$@"
  fi
}

for file in "$directory"/V*.sql; do
  run_psql -v ON_ERROR_STOP=1 --single-transaction < "$file"
done
