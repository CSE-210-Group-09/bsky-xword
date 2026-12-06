#!/bin/sh
# Runs a built image and checks what deployment depends on (ADR 0016).
# Usage: deploy/smoke.sh <image>
set -eu
image=$1
origin=https://xword.example.test
volume=xword-smoke-data
docker volume create "$volume" >/dev/null
cleanup() {
  docker logs xword-smoke 2>&1 | tail -20 || true
  docker rm -f xword-smoke >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT
start() {
  docker run -d --name xword-smoke -p 127.0.0.1:3001:3001 \
    -e PUBLIC_URL="$origin" -v "$volume:/data" "$image" >/dev/null
  for _ in $(seq 30); do
    curl -fs http://127.0.0.1:3001/api/health >/dev/null && return 0
    sleep 1
  done
  echo "server did not become healthy" >&2
  return 1
}

start
echo "health: $(curl -fs http://127.0.0.1:3001/api/health)"
curl -fs http://127.0.0.1:3001/ | grep -q '<div id="root"'
echo "SPA: ok"
curl -fs http://127.0.0.1:3001/client-metadata.json \
  | grep -q "\"client_id\":\"$origin/client-metadata.json\""
echo "client metadata: ok"

# The database must land on the mounted volume and survive a new container.
docker exec xword-smoke test -f /data/xword.db
docker exec xword-smoke node -e "
  const db = new (require('better-sqlite3'))('/data/xword.db');
  db.exec('CREATE TABLE IF NOT EXISTS smoke_marker (v TEXT)');
  db.prepare('INSERT INTO smoke_marker VALUES (?)').run('kept');
  db.close();"
docker rm -f xword-smoke >/dev/null
start
docker exec xword-smoke node -e "
  const db = new (require('better-sqlite3'))('/data/xword.db', { readonly: true });
  const row = db.prepare('SELECT v FROM smoke_marker').get();
  process.exit(row && row.v === 'kept' ? 0 : 1);"
echo "database survives a new container: ok"
