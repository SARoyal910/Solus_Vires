#!/usr/bin/env sh
# Opens the operator's insights dashboard (docs/INSIGHTS.md) for as long as
# this runs. On the droplet, from the checkout:
#   scripts/insights.sh
# then on your Mac:
#   ssh -N -L 8200:127.0.0.1:8200 root@<droplet>     # and open http://127.0.0.1:8200
#
# It runs a one-off container from the api image, published on this machine's
# loopback address only, so nothing reaches it except through your SSH tunnel.
# Read-only, and gone when you press Ctrl-C. It also passes in what only the
# host knows: disk use, the newest backup's age, container health.
#   BACKUP_DIR      where scripts/backup.sh writes (default ~/solusvires-backups)
#   INSIGHTS_PORT   loopback port (default 8200)
#   BREVO_DAILY_CAP your Brevo plan's daily limit (default 300, the free tier)
set -eu
cd "$(dirname "$0")/.."
port="${INSIGHTS_PORT:-8200}"
backup_dir="${BACKUP_DIR:-$HOME/solusvires-backups}"

disk=$(df -P / | awk 'NR == 2 { sub("%", "", $5); print $5 }')

backup_age=""
newest=$(ls -t "$backup_dir" 2>/dev/null | head -n 1 || true)
if [ -n "$newest" ]; then
  mtime=$(stat -c %Y "$backup_dir/$newest" 2>/dev/null || stat -f %m "$backup_dir/$newest")
  backup_age=$(( ($(date +%s) - mtime) / 3600 ))
fi

containers=$(docker compose ps --format '{{.Service}} {{if .Health}}{{.Health}}{{else}}{{.State}}{{end}}' \
  | sort | paste -sd ',' - | sed 's/,/, /g')

echo "insights: listening on 127.0.0.1:$port of this machine only. From your Mac:"
echo "  ssh -N -L $port:127.0.0.1:$port root@<this droplet>    then open http://127.0.0.1:$port"
echo "Ctrl-C here to stop it."
exec docker compose run --rm --no-deps -p "127.0.0.1:$port:8200" \
  -e INSIGHTS_DISK_USED_PERCENT="$disk" \
  -e INSIGHTS_BACKUP_AGE_HOURS="$backup_age" \
  -e INSIGHTS_CONTAINERS="$containers" \
  -e BREVO_DAILY_CAP="${BREVO_DAILY_CAP:-300}" \
  api python -m app.insights_server
