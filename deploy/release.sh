#!/bin/sh
# Runs on the VM, called by deploy.yml after it loads bsky-xword:<sha>.
# Keeps the image being replaced as bsky-xword:previous for rollback.
set -eu
cd /srv/xword
new=$1
if docker image inspect bsky-xword:current >/dev/null 2>&1; then
  docker tag bsky-xword:current bsky-xword:previous
fi
docker tag "bsky-xword:$new" bsky-xword:current
docker rmi "bsky-xword:$new" >/dev/null
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
