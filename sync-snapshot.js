#!/usr/bin/env node
// Produce a sanitized plaintext snapshot of the encrypted DB for the PHP panel.
// The panel reads SQLite directly and cannot open the encrypted file, so this
// makes a consistent copy, decrypts it, and blanks webhook_url (tokens) which
// the panel never uses. Requires RELAYBOT_DB_KEY.
const Database = require('better-sqlite3-multiple-ciphers');
const fs = require('fs');

const key = process.env.RELAYBOT_DB_KEY;
const src = process.argv[2];
const dest = process.argv[3];
if (!key) { console.error('[snap] RELAYBOT_DB_KEY not set'); process.exit(1); }
if (!src || !dest) { console.error('[snap] usage: sync-snapshot.js <src.db> <dest.db>'); process.exit(1); }

const tmp = dest + '.tmp';
for (const x of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmp + x); } catch {} }

// 1. consistent keyed copy of the live encrypted DB (no lock on the bot).
const sdb = new Database(src);
sdb.pragma(`key='${key}'`);
sdb.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
sdb.close();

// 2. decrypt the copy in place so plain SQLite (PHP) can read it.
const t = new Database(tmp);
t.pragma(`key='${key}'`);
t.pragma("rekey=''");
t.close();

// 3. strip webhook tokens; the panel does not use them.
const pt = new Database(tmp);
for (const tbl of ['linked_channels', 'relayed_messages']) {
    try { pt.exec(`UPDATE ${tbl} SET webhook_url=''`); } catch (e) { /* table may not exist */ }
}
pt.close();

// 4. atomic replace within the same dir.
fs.renameSync(tmp, dest);
console.log(`[snap] wrote sanitized plaintext snapshot: ${dest}`);
