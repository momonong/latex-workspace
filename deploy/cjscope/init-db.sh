#!/bin/sh
# Runs only as lw-postgres inside the PostgreSQL rootfs, before normal startup.
set -eu
if test -f .initialized; then
  test "$(cat "$PGDATA/PG_VERSION")" = 18
  exit 0
fi
# A lost marker or interrupted init must never replace an existing cluster.
test ! -e /etc/lw-ready
test ! -e "$PGDATA"
test ! -L "$PGDATA"
initdb --encoding=UTF8 --locale=C --username=postgres --auth-local=peer --auth-host=scram-sha-256
pg_ctl -w -o "-c listen_addresses='' -c unix_socket_directories=/tmp -c log_min_error_statement=panic" start
psql -X --set=ON_ERROR_STOP=1 --file="$CREDENTIALS_DIRECTORY/init.sql"
pg_ctl -w -m fast stop
touch .initialized
