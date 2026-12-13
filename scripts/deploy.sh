#!/usr/bin/env bash
# Copy plugins to the netcup degoog instance and restart it.
# Usage: scripts/deploy.sh [plugin ...]   (default: every folder in plugins/ except tmdb-slot)
set -euo pipefail

HOST="${DEGOOG_HOST:-netcup}"
REMOTE=/srv/degoog/data/plugins
cd "$(dirname "$0")/.."

plugins=("$@")
# tmdb-slot only on request: the server runs the official copy (same slot id "tmdb"); disable that one first.
[ ${#plugins[@]} -eq 0 ] && plugins=($(ls plugins | grep -vx tmdb-slot))

npm test --silent

for p in "${plugins[@]}"; do
  [ -f "plugins/$p/index.js" ] || { echo "no such plugin: $p" >&2; exit 1; }
  echo "deploy $p"
  # author.json stays as it is on the server on purpose; screenshots are only for the Store.
  tar -C "plugins/$p" --exclude=author.json --exclude=screenshots -cf - . |
    ssh "$HOST" bash -c "'mkdir -p $REMOTE/$p && tar -C $REMOTE/$p --no-same-owner -xf - && chown -R 1000:1000 $REMOTE/$p'"
done

# restart, not up --force-recreate: recreate drops the in-container Yandex hotfix.
ssh "$HOST" bash -c "'cd /srv/degoog && docker compose restart degoog'"
