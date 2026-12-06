#!/bin/sh
# StuFood deploy, run on the Synology as root from Task Scheduler (see deploy/README.md).
# Fetches deploy/compose.yaml from GitHub, pulls the images it names, then restarts only
# what changed. The old file is kept as compose.yaml.bak. The first run also seeds the
# food catalogue (once: the seed is skipped when the database already has it).
set -eu
DIR=/volume1/docker/stufood
URL=https://raw.githubusercontent.com/n0t4u2c/openNutrition/stufood/deploy/compose.yaml
PATH=$PATH:/usr/local/bin

mkdir -p "$DIR" "$DIR/db" "$DIR/uploads" "$DIR/imports" # Synology Docker does not create bind-mount folders itself
cd "$DIR"
trap 'rm -f compose.new' EXIT

for name in TUNNEL_TOKEN POSTGRES_PASSWORD; do
  if ! grep -q "^$name=." .env 2>/dev/null; then
    echo "STOP: $DIR/.env with a $name line is missing. Nothing was changed."
    exit 1
  fi
done

curl -fsSL "$URL" -o compose.new
grep -q '^services:' compose.new || { echo "STOP: the download is not a compose file. Nothing was changed."; exit 1; }
docker compose -f compose.new config -q

docker compose -f compose.new pull
cp -f compose.yaml compose.yaml.bak 2>/dev/null || true
mv compose.new compose.yaml
docker compose up -d --remove-orphans
if [ ! -f .seeded ]; then
  echo "First run: seeding the food catalogue (a few minutes)."
  docker compose --profile tools run --rm tools npm run db:seed && touch .seeded
fi
docker image prune -f > /dev/null
docker compose ps
echo "Done."
