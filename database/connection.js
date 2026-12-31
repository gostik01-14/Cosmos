const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const schema = require('./schema');

const root = path.resolve(__dirname, '..');
const filename = process.env.COSMOS_DB || path.join(root, 'cosmos.db');
const sources = ['users', 'chat', 'users_chats'].map(n =>
    process.env[n.toUpperCase() + '_DB'] || path.join(root, n + '.db'));

// No asynchronous work inside a transaction: a second socket cannot interleave writes.
function transaction(db, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const value = fn();
        db.exec('COMMIT');
        return value;
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}

function open(file = process.env.COSMOS_DB || filename) {
    if (file === (process.env.COSMOS_DB || filename) && !fs.existsSync(file) && sources.some(f => fs.existsSync(f))) {
        throw new Error('Обнаружены старые базы. Сначала выполните npm run migrate.');
    }
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    try {
        const latest = 6;
        if (version > latest || version < 0) throw new Error('Неизвестная версия базы данных');
        if (version && version < latest) {
            // Consistent snapshot including committed WAL pages, before any schema changes.
            db.prepare('VACUUM INTO ?').run(`${file}.v${version}-${Date.now()}.bak`);
        }
        if (version < latest) transaction(db, () => {
            if (!version) db.exec(schema);
            if (version < 2) db.exec(require('../migrations/groups'));
            if (version < 3) db.exec(require('../migrations/avatars'));
            if (version < 4) db.exec(require('../migrations/information'));
            if (version < 5) db.exec(require('../migrations/themes'));
            db.exec(require('../migrations/folders'));
        });
    } catch (err) {
        db.close();
        throw err;
    }
    return db;
}
module.exports = { open, filename, sources, transaction };
