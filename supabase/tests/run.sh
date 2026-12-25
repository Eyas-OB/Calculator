#!/bin/sh
# Rebuilds a throwaway local database. Usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres supabase/tests/run.sh
set -e
cd "$(dirname "$0")"
psql -qc 'drop database if exists poster_test' -c 'create database poster_test' postgres
psql -q -v ON_ERROR_STOP=1 -f stub.sql poster_test
sed '/create extension/d' ../migrations/20261225180000_shorts_poster_app.sql | psql -q -v ON_ERROR_STOP=1 -f - poster_test >/dev/null
psql -qc "alter role poster_app login" poster_test
echo "database ready"
