module.exports = `
ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'dark'
    CHECK (theme IN ('dark','light','glass','alien'));
PRAGMA user_version=5;
`;
