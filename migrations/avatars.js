module.exports = `
ALTER TABLE users ADD COLUMN avatar TEXT;
ALTER TABLE chats ADD COLUMN avatar TEXT;
PRAGMA user_version=3;
`;
