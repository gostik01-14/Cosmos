// NULL group_name denotes a direct conversation. chats.name stays immutable.
module.exports = `
ALTER TABLE chats ADD COLUMN group_name TEXT;
ALTER TABLE chats ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE chats ADD COLUMN created_at INTEGER;
ALTER TABLE chat_members ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE chat_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE chat_members ADD COLUMN title TEXT;
ALTER TABLE chat_members ADD COLUMN can_add INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX single_owner ON chat_members(chat_id) WHERE role='owner';
CREATE TABLE group_permissions (
    chat_id INTEGER, user_id INTEGER, rights TEXT NOT NULL,
    PRIMARY KEY(chat_id,user_id),
    FOREIGN KEY(chat_id,user_id) REFERENCES chat_members ON DELETE CASCADE
);
ALTER TABLE messages ADD COLUMN system INTEGER NOT NULL DEFAULT 0;
CREATE TABLE group_audit_log (
    id INTEGER PRIMARY KEY, chat_id INTEGER REFERENCES chats ON DELETE CASCADE,
    actor TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at INTEGER NOT NULL
);
PRAGMA user_version=2;
`;
