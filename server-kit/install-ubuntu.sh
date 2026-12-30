#!/usr/bin/env bash
# Sonora Server — установка на VPS (Ubuntu 22.04/24.04, Debian 12) одной командой.
# Запуск из папки Sonora:  sudo bash server-kit/install-ubuntu.sh [домен]
#   без домена  -> сервер на http://IP:8787
#   с доменом   -> HTTPS через Caddy: https://домен (домен должен указывать на IP сервера)
set -euo pipefail
DOMAIN="${1:-}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/sonora
DATA=/var/lib/sonora
PORT=8787

[ "$(id -u)" = 0 ] || { echo "Запусти через sudo"; exit 1; }
[ -f "$SRC/server/sonora-server.js" ] || { echo "Не найден server/sonora-server.js рядом со скриптом"; exit 1; }

echo "==> Node.js"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "==> Файлы сервера"
id sonora >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin sonora
mkdir -p "$APP/server" "$DATA"
cp "$SRC/server/sonora-server.js" "$APP/server/"
chown -R sonora:sonora "$DATA"

HOSTBIND=0.0.0.0; TRUST=0
if [ -n "$DOMAIN" ]; then HOSTBIND=127.0.0.1; TRUST=1; fi

echo "==> Служба systemd (автозапуск и перезапуск при сбое)"
cat > /etc/systemd/system/sonora.service <<UNIT
[Unit]
Description=Sonora Server (аккаунты, друзья, Слушать вместе)
After=network-online.target
Wants=network-online.target

[Service]
User=sonora
Environment=PORT=$PORT
Environment=HOST=$HOSTBIND
Environment=DATA=$DATA
Environment=TRUST_PROXY=$TRUST
ExecStart=$(command -v node) $APP/server/sonora-server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now sonora
systemctl restart sonora

if [ -n "$DOMAIN" ]; then
  echo "==> Caddy (HTTPS для $DOMAIN)"
  if ! command -v caddy >/dev/null; then
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y && apt-get install -y caddy
  fi
  cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	reverse_proxy 127.0.0.1:$PORT {
		flush_interval -1
	}
}
CADDY
  systemctl reload caddy || systemctl restart caddy
  OPEN_PORTS="80 443"; URL="https://$DOMAIN"
else
  OPEN_PORTS="$PORT"; URL="http://$(curl -fsS4 https://ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}'):$PORT"
fi

echo "==> Брандмауэр"
if command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow OpenSSH >/dev/null
  for p in $OPEN_PORTS; do ufw allow "$p"/tcp >/dev/null; done
fi

sleep 1
echo "==> Проверка"
curl -fsS "http://127.0.0.1:$PORT/ping" && echo
echo
echo "ГОТОВО. Адрес сервера для всех друзей:  $URL"
echo "В Sonora: экран входа -> Сервер: Изменить -> вставить адрес -> Проверить -> Сохранить."
echo "Если не открывается снаружи — открой порт(ы) $OPEN_PORTS в панели хостинга (Security group / Firewall)."
echo "Логи: journalctl -u sonora -f    Данные: $DATA/db.json"
