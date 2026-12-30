// Research prototype: components for a server with a disk (Node.js, Bun, Deno). Each is a class with `static wcBindable`, made from its tag's attributes.
import { DatabaseSync } from "node:sqlite";
import { Directory, File, place, Uploads } from "./components/disk.mjs";
import { Env, Schedule, Webhook } from "./components/other.mjs";
import { Session, Sqlite, useSql } from "./components/sqlite.mjs";
import { uploadsIn } from "./components/uploads.mjs";
import { Postgres, PostgresSession } from "./components/postgres.mjs";

useSql({
  files: new Map(),
  place: (tag, path, { dir, data }) => place(tag, path, { dir, data, room: null }, false),
  open(file) {
    const db = new DatabaseSync(file, { timeout: 1000 });
    db.exec("PRAGMA journal_mode = WAL");
    const version = db.prepare("PRAGMA data_version");
    return {
      exec: (sql) => db.exec(sql), prepare: (sql) => db.prepare(sql), close: () => db.close(),
      /** Another number once another connection wrote. */
      version: () => version.get().data_version,
      together(write) { try { db.exec("BEGIN IMMEDIATE"); write(); db.exec("COMMIT"); } catch (e) { if (db.isTransaction) db.exec("ROLLBACK"); throw e; } },
    };
  },
});
/** `path=` on this disk; with `bucket-env=` the content in a bucket, and the list in PostgreSQL (`url-env=`) or SQLite. */
const InPostgres = uploadsIn(Postgres), InSqlite = uploadsIn(Sqlite);
const AnyUploads = { of: (attrs) => (!("bucket-env" in attrs) ? Uploads : "url-env" in attrs ? InPostgres : InSqlite) };
/** `path=` on this disk, or `url-env=` in PostgreSQL. */
const AnySession = { of: (attrs) => ("url-env" in attrs ? PostgresSession : Session) };

export { Directory, Env, File, Postgres, PostgresSession, Schedule, Session, Sqlite, Uploads, Webhook };
export const components = { "wcs-server-sqlite": Sqlite, "wcs-server-postgres": Postgres, "wcs-server-file": File, "wcs-server-session": AnySession, "wcs-server-directory": Directory, "wcs-server-uploads": AnyUploads, "wcs-server-env": Env, "wcs-server-schedule": Schedule, "wcs-server-webhook": Webhook };
