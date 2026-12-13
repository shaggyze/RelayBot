#!/usr/bin/env bash
# Live snapshot of the RelayBot DB for the PHP panel. Weekly dated backups stay untouched.
# The DB is encrypted at rest, so the snapshot is produced by sync-snapshot.js, which
# decrypts a consistent copy and blanks webhook_url. Requires RELAYBOT_DB_KEY in the env
# (systemd EnvironmentFile on relaybot-panel-sync.service).
set -euo pipefail
SRC=/home/shaggy/relaybot/database.db
DESTDIR=/mnt/i_drive/www/RelayBot/backups
DEST="$DESTDIR/database_live.db"
NODE=/home/shaggy/.local/share/mise/installs/node/lts/bin/node
[ -f "$SRC" ] || exit 0
# gentle on the NTFS HDD; sync-snapshot.js does VACUUM INTO + decrypt + token strip + atomic rename
nice -n 10 ionice -c3 "$NODE" /home/shaggy/relaybot/sync-snapshot.js "$SRC" "$DEST"
