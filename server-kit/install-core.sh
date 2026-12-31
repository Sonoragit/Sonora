#!/usr/bin/env bash
# Build as a normal user before invoking the installer with sudo.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/sonora
CORE="$SRC/target/release/sonora-core"
if [ ! -x "$CORE" ] || [ "$SRC/Cargo.toml" -nt "$CORE" ] || [ "$SRC/Cargo.lock" -nt "$CORE" ] || [ -n "$(find "$SRC/src" -type f -newer "$CORE" -print -quit)" ]; then
  echo 'Сначала собери ядро в каталоге проекта командой cargo build --release --locked'
  exit 1
fi
install -d "$APP"
install -m 755 "$CORE" "$APP/sonora-core.new"
mv -f "$APP/sonora-core.new" "$APP/sonora-core"
