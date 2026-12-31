// The app's database (SQLite, as Node.js has it), and what of it the pages share.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { refuse, stale } from "@wcstack/sync";

const db = new DatabaseSync(process.env.DB ?? ":memory:");
db.exec("PRAGMA busy_timeout = 2000"); // (another program may be writing)
if (!db.prepare("SELECT 1 FROM sqlite_master").get()) db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));

const listOf = db.prepare("SELECT name, owner FROM lists WHERE id = ?");
const rename = db.prepare("UPDATE lists SET name = ? WHERE id = ?");
const member = db.prepare("SELECT 1 FROM members WHERE list_id = ? AND user_id = ?");
const tasks = db.prepare("SELECT id, body, done_at FROM tasks WHERE list_id = ? ORDER BY rowid");
const task = db.prepare("SELECT id, body, done_at FROM tasks WHERE list_id = ? AND id = ?");
const remove = db.prepare("DELETE FROM tasks WHERE list_id = ? AND id = ?");
const put = db.prepare(`INSERT INTO tasks (list_id, id, body, done_at) VALUES (?, ?, ?, ?)
  ON CONFLICT (list_id, id) DO UPDATE SET body = excluded.body, done_at = excluded.done_at`);

const rowOf = (t) => t && { id: t.id, text: t.body, done: t.done_at !== null };
/** Whether the table still has the row as it was read. */
const unchanged = (list, id, was) => {
  const now = rowOf(task.get(list, id));
  return now === undefined || was === undefined ? now === was : now.text === was.text && now.done === was.done;
};

export const isMember = (list, user) => member.get(list, user) !== undefined;
export const ownerOf = (list) => listOf.get(list)?.owner;
export const importTask = (list, text) => put.run(list, crypto.randomUUID(), text, null);

/** Shared path → where it is kept. */
export const stores = {
  title: {
    load: (list) => listOf.get(list).name,
    save: (name, list) => rename.run(name, list),
  },
  items: {
    load: (list) => tasks.all(list).map(rowOf),
    save(changes, list) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const { key, was } of changes.del) {
          if (!unchanged(list, key, was)) throw stale();
          remove.run(list, key);
        }
        for (const { row, was } of changes.put) {
          if (!unchanged(list, row.id, was)) throw stale();
          if (!row.text.trim()) throw refuse("An item needs a text");
          put.run(list, row.id, row.text, row.done ? new Date().toISOString() : null);
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  },
};
