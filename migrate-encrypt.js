#!/usr/bin/env node
// One-time: encrypt an existing plaintext database.db in place using RELAYBOT_DB_KEY.
// Safe to run only while the bot is stopped. Verifies row counts before and after.
// Usage: RELAYBOT_DB_KEY=... node migrate-encrypt.js /home/shaggy/relaybot/database.db
const Database = require('better-sqlite3-multiple-ciphers');
const fs = require('fs');

const key = process.env.RELAYBOT_DB_KEY;
const target = process.argv[2];
if (!key) { console.error('[migrate] RELAYBOT_DB_KEY not set'); process.exit(1); }
if (!target || !fs.existsSync(target)) { console.error('[migrate] DB path missing:', target); process.exit(1); }

// Is it already encrypted?
const header = fs.readFileSync(target).slice(0, 16).toString('latin1');
if (!header.startsWith('SQLite format 3')) {
    console.error('[migrate] file is not a plaintext SQLite DB (already encrypted?); aborting');
    process.exit(1);
}

// Count rows before (plaintext open, no key).
const pre = new Database(target);
pre.pragma('wal_checkpoint(TRUNCATE)');
const before = pre.prepare('SELECT count(*) c FROM relay_groups').get().c;
const chBefore = pre.prepare('SELECT count(*) c FROM linked_channels').get().c;
pre.close();

// Encrypt in place.
const db = new Database(target);
db.pragma(`rekey='${key}'`);
db.close();

// Verify: encrypted header, and keyed read returns the same counts.
const h2 = fs.readFileSync(target).slice(0, 16).toString('latin1');
if (h2.startsWith('SQLite format 3')) { console.error('[migrate] FAIL: still plaintext after rekey'); process.exit(1); }
const post = new Database(target);
post.pragma(`key='${key}'`);
const after = post.prepare('SELECT count(*) c FROM relay_groups').get().c;
const chAfter = post.prepare('SELECT count(*) c FROM linked_channels').get().c;
post.close();

if (before !== after || chBefore !== chAfter) {
    console.error(`[migrate] FAIL: count mismatch groups ${before}->${after}, channels ${chBefore}->${chAfter}`);
    process.exit(1);
}
console.log(`[migrate] OK: encrypted, relay_groups=${after}, linked_channels=${chAfter}`);
