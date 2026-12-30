#!/usr/bin/env bash
# Обновить сервер на VPS после новой версии Sonora (данные сохраняются): sudo bash server-kit/update-server.sh
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
cp /var/lib/sonora/db.json "/var/lib/sonora/db.backup-$(date +%F-%H%M).json" 2>/dev/null || true
cp "$SRC/server/sonora-server.js" /opt/sonora/server/
systemctl restart sonora
sleep 1; curl -fsS http://127.0.0.1:8787/ping && echo " — обновлено"
