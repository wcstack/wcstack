-- The app's own tables, made by its own migrations. wcstack neither makes nor changes them,
-- and their names and types need not be the state's.
CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL);
CREATE TABLE members (list_id TEXT NOT NULL REFERENCES lists (id), user_id TEXT NOT NULL, PRIMARY KEY (list_id, user_id));
CREATE TABLE tasks (
  list_id TEXT NOT NULL REFERENCES lists (id),
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  done_at TEXT,
  PRIMARY KEY (list_id, id)
);
INSERT INTO lists VALUES ('home', 'Groceries', 'ann'), ('work', 'Release', 'bob');
INSERT INTO members VALUES ('home', 'ann'), ('home', 'bob'), ('work', 'bob');
