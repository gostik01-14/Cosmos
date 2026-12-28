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

function open(file = filename) {
    if (file === filename && !fs.existsSync(file) && sources.some(f => fs.existsSync(f))) {
        throw new Error('Обнаружены старые базы. Сначала выполните npm run migrate.');
    }
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (!version) transaction(db, () => db.exec(schema));
    else if (version !== 1) throw new Error('Неизвестная версия базы данных');
    return db;
}
module.exports = { open, filename, sources, transaction };
