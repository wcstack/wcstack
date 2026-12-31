-- The app's own tables: made by its own migration tool. wcstack neither makes nor changes them.
CREATE TABLE lists (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE tasks (list_id TEXT NOT NULL REFERENCES lists (id), id TEXT NOT NULL, body TEXT NOT NULL, done_at TEXT, PRIMARY KEY (list_id, id));
INSERT INTO lists VALUES ('home', '家のこと'), ('work', '仕事');
