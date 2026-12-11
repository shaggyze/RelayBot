#!/usr/bin/env bash
# Live snapshot of the RelayBot DB for the PHP panel. Weekly dated backups stay untouched.
set -euo pipefail
SRC=/home/shaggy/relaybot/database.db
DESTDIR=/mnt/i_drive/www/RelayBot/backups
TMP="$DESTDIR/.database_live.tmp"
DEST="$DESTDIR/database_live.db"
[ -f "$SRC" ] || exit 0
# consistent snapshot (no lock on the live bot), gentle on the NTFS HDD
nice -n 10 ionice -c3 sqlite3 "$SRC" ".backup '$TMP'"
# atomic rename within the same NTFS dir
mv -f "$TMP" "$DEST"
