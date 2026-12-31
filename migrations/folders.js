module.exports = `
ALTER TABLE users ADD COLUMN folder_settings TEXT NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN folder_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tags ADD COLUMN icon TEXT NOT NULL DEFAULT 'favorites';
DELETE FROM chat_tags WHERE tag_id IN (SELECT id FROM tags WHERE name='Все чаты');
DELETE FROM tags WHERE name='Все чаты';
PRAGMA user_version=6;
`;
