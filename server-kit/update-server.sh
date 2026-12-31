#!/usr/bin/env bash
# Обновить сервер на VPS после новой версии Sonora (данные сохраняются): sudo bash server-kit/update-server.sh
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f /var/lib/sonora/db.json ]; then
  cp -p /var/lib/sonora/db.json "/var/lib/sonora/db.backup-$(date +%F-%H%M%S).json"
fi
bash "$SRC/server-kit/install-core.sh"
# Upgrade the original Node service without changing its bind address or data path.
UNIT=/etc/systemd/system/sonora.service
if grep -Eq '^ExecStart=[^ ]*/node /opt/sonora/server/sonora-server.js$' "$UNIT"; then
  sed -i.bak -E 's|^ExecStart=[^ ]*/node /opt/sonora/server/sonora-server.js$|ExecStart=/opt/sonora/sonora-core serve|' "$UNIT"
  systemctl daemon-reload
fi
systemctl restart sonora
sleep 1; curl -fsS http://127.0.0.1:8787/ping && echo " — обновлено"
