module.exports = `
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN renamed_at INTEGER;
ALTER TABLE users ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN delete_at INTEGER;
ALTER TABLE chat_members ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
CREATE TABLE hidden_messages (
 user_id INTEGER REFERENCES users, message_id INTEGER REFERENCES messages ON DELETE CASCADE,
 PRIMARY KEY(user_id,message_id)
);
CREATE INDEX hidden_by_message ON hidden_messages(message_id);
CREATE TRIGGER clear_quote BEFORE DELETE ON messages BEGIN
 UPDATE messages SET reply_text=NULL,reply_author=NULL WHERE reply_to_id=OLD.id;
END;
PRAGMA user_version=4;
`;
