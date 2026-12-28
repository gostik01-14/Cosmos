module.exports = `
CREATE TABLE users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 display_name TEXT NOT NULL, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
 email TEXT NOT NULL COLLATE NOCASE UNIQUE, password_hash TEXT NOT NULL,
 created_at DATETIME DEFAULT CURRENT_TIMESTAMP, last_login DATETIME, is_active INTEGER DEFAULT 1
);
CREATE TABLE chats (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
CREATE TABLE chat_members (
 chat_id INTEGER REFERENCES chats ON DELETE CASCADE,
 user_id INTEGER REFERENCES users, display_name TEXT NOT NULL,
 PRIMARY KEY(chat_id,user_id)
);
CREATE INDEX member_chats ON chat_members(user_id,chat_id);
CREATE TABLE tags (
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users,
 name TEXT NOT NULL, UNIQUE(user_id,name), UNIQUE(user_id,id)
);
CREATE TABLE chat_tags (
 chat_id INTEGER, user_id INTEGER, tag_id INTEGER,
 PRIMARY KEY(chat_id,user_id,tag_id),
 FOREIGN KEY(chat_id,user_id) REFERENCES chat_members ON DELETE CASCADE,
 FOREIGN KEY(user_id,tag_id) REFERENCES tags(user_id,id)
);
CREATE TABLE messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL,
 sender_id INTEGER NOT NULL, content TEXT NOT NULL, created_at INTEGER,
 reply_to_id INTEGER REFERENCES messages ON DELETE SET NULL,
 reply_author TEXT, reply_text TEXT, forwarded_from_id INTEGER REFERENCES users,
 edited_at INTEGER,
 FOREIGN KEY(chat_id,sender_id) REFERENCES chat_members ON DELETE CASCADE
);
CREATE INDEX history ON messages(chat_id,id);
CREATE INDEX replies ON messages(reply_to_id);
PRAGMA user_version=1;
`;
