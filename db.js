const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const usersChats = require('./users_chats.js');

const db = new sqlite3.Database(process.env.CHAT_DB || path.join(__dirname, 'chat.db'), (err) => {
    if (err) console.error('Ошибка подключения к chat.db:', err.message);
});

db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        messages TEXT
    )`);
    db.run(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_name ON chats(name)',
        (e) => e && console.error('Не удалось создать уникальный индекс chats.name (есть дубли?):', e.message)
    );
});

const run = (sql, params = []) =>
    new Promise((resolve, reject) =>
        db.run(sql, params, function (err) {
            err ? reject(err) : resolve(this);
        })
    );
const get = (sql, params = []) =>
    new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
const all = (sql, params = []) =>
    new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

// Создаёт чат (имя всегда каноническое). Старые чаты с обратным порядком имени тоже находятся.
async function createChat(userA, userB) {
    const n1 = usersChats.chatName(userA, userB);
    const n2 = n1.split('&').reverse().join('&');

    const find = () => get('SELECT * FROM chats WHERE name IN (?, ?)', [n1, n2]);

    const existing = await find();
    if (existing) return existing;

    try {
        const r = await run('INSERT INTO chats (name, messages) VALUES (?, ?)', [n1, '[]']);
        return { id: r.lastID, name: n1, messages: '[]' };
    } catch (err) {
        // два одновременных создания - второй упёрся в UNIQUE
        if (err.code === 'SQLITE_CONSTRAINT') return find();
        throw err;
    }
}

// АТОМАРНО: одно SQL-выражение вместо "прочитать - изменить - записать",
// поэтому одновременные сообщения не теряются.
async function sendMessage(name, message, author, ts = Date.now()) {
    const payload = JSON.stringify({ author, message, ts });
    const r = await run(
        `UPDATE chats
         SET messages = json_insert(COALESCE(NULLIF(messages, ''), '[]'), '$[#]', json(?))
         WHERE name = ?`,
        [payload, name]
    );
    return r.changes > 0;
}

// ИСПРАВЛЕНО: сопоставление по name (а не по индексу), отсутствующие чаты пропускаются, теги добавляются
async function getChatsForUser(username) {
    const list = await usersChats.getChats(username);
    if (list.length === 0) return [];

    const names = list.map((c) => c.name);
    const rows = await all(
        `SELECT * FROM chats WHERE name IN (${names.map(() => '?').join(',')})`,
        names
    );
    const byName = new Map(rows.map((r) => [r.name, r]));

    return list
        .filter((c) => byName.has(c.name))
        .map((c) => {
            const r = byName.get(c.name);
            return {
                id: r.id,
                name: r.name,
                messages: r.messages || '[]',
                display_name: c.display_name,
                tags: c.tags,
            };
        });
}

// Возвращает id удалённого чата или null
async function deleteChat(name) {
    const row = await get('SELECT id FROM chats WHERE name = ?', [name]);
    if (!row) return null;
    await run('DELETE FROM chats WHERE name = ?', [name]);
    return row.id;
}

module.exports = {
    createChat,
    sendMessage,
    getChatsForUser,
    deleteChat,
};