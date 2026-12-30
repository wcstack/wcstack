// `node catalog/seed.mjs [rows] [dir]`: a table to try with
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
const n = +(process.argv[2] ?? 100000), dir = process.argv[3] ?? new URL("./data", import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(`${dir}/catalog.db`);
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS item (id text, name text check(length(name) > 0), kind text, stock integer, PRIMARY KEY (id)); BEGIN; DELETE FROM item");
const put = db.prepare("INSERT INTO item VALUES (?, ?, ?, ?)");
for (let i = 1; i <= n; i++) put.run(`p${i}`, `item ${String(i).padStart(7, "0")}`, ["book", "tool", "food"][i % 3], i % 50 === 0 ? 0 : i % 90);
db.exec("COMMIT"); db.close();
