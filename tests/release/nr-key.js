// Prints the first active 9Router API key to stdout (meant to be captured into an env var, never echoed).
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(path.join(process.env.APPDATA, '9router', 'db', 'data.sqlite'), { readOnly: true });
const cols = db.prepare("PRAGMA table_info(apiKeys)").all().map((c) => c.name);
const keyCol = cols.find((c) => /^key$/i.test(c)) || cols.find((c) => /key/i.test(c) && !/id$/i.test(c));
const rows = db.prepare(`SELECT * FROM apiKeys`).all();
const row = rows.find((r) => r.isActive !== 0 && r.active !== 0) || rows[0];
if (!row || !row[keyCol]) { console.error('no key'); process.exit(1); }
process.stdout.write(String(row[keyCol]));
