const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// ИСПРАВЛЕНО: больше нет абсолютного пути C:/Users/...
// Если у вас уже есть старая база, скопируйте её рядом с кодом или укажите USERS_CHATS_DB в .env
const DB_PATH = process.env.USERS_CHATS_DB || path.join(__dirname, 'users_chats.db');
const db = new sqlite3.Database(DB_PATH, (err) => {
    if (err) console.error('Ошибка подключения к users_chats.db:', err.message);
});

const DEFAULT_TAG = 'Все чаты';

db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS privat_chats (
        username TEXT NOT NULL,
        tags TEXT,
        chats TEXT
    )`);
    db.run(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_privat_chats_username ON privat_chats(username)',
        (e) => e && console.error('Не удалось создать уникальный индекс privat_chats:', e.message)
    );
});

// ---------- promise-обёртки ----------
const run = (sql, params = []) =>
    new Promise((resolve, reject) =>
        db.run(sql, params, function (err) {
            err ? reject(err) : resolve(this);
        })
    );
const get = (sql, params = []) =>
    new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));

// Очередь: операции "прочитал JSON -> изменил -> записал" выполняются строго по одной,
// поэтому параллельные запросы не затирают друг друга.
let queue = Promise.resolve();
function exclusive(fn) {
    const p = queue.then(fn);
    queue = p.catch(() => {});
    return p;
}

// ---------- утилиты ----------
const normalize = (s) => String(s == null ? '' : s).trim().toLowerCase();

// ЕДИНОЕ каноническое имя чата: логины в нижнем регистре, отсортированы
function chatName(a, b) {
    return [normalize(a), normalize(b)].sort().join('&');
}

function participants(name) {
    return String(name || '').split('&').map(normalize);
}

function isParticipant(name, username) {
    const p = participants(name);
    return p.length === 2 && p[0] !== '' && p[1] !== '' && p.includes(normalize(username));
}

function parseArray(text, fallback) {
    try {
        const v = JSON.parse(text);
        return Array.isArray(v) ? v : fallback;
    } catch {
        return fallback;
    }
}

const getRow = (username) =>
    get('SELECT * FROM privat_chats WHERE lower(username) = ?', [normalize(username)]);

const writeChats = (username, chats) =>
    run('UPDATE privat_chats SET chats = ? WHERE lower(username) = ?', [JSON.stringify(chats), normalize(username)]);

// ---------- API ----------
async function getChats(username) {
    const row = await getRow(username);
    if (!row) return [];
    return parseArray(row.chats, []).map((c) => ({
        name: c.name,
        tags: Array.isArray(c.tag) ? c.tag : [],
        display_name: c.display_name,
    }));
}

async function getTags(username) {
    const row = await getRow(username);
    return row ? parseArray(row.tags, [DEFAULT_TAG]) : [DEFAULT_TAG];
}

// Идемпотентно: можно вызывать при регистрации и при каждом входе
function addUser(username) {
    const u = normalize(username);
    return run(
        `INSERT INTO privat_chats (username, tags, chats)
         SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM privat_chats WHERE lower(username) = ?)`,
        [u, JSON.stringify([DEFAULT_TAG]), '[]', u]
    );
}

async function userExists(login) {
    return !!(await getRow(login));
}

// Возвращает true, если чат добавлен хотя бы одному из пользователей, false - если уже был у обоих
function addChatToUsers(name, users) {
    return exclusive(async () => {
        const [a, b] = users.map(normalize);
        if (a === b) throw new Error('Нельзя создать чат с самим собой');

        let added = false;
        for (const [owner, other] of [[a, b], [b, a]]) {
            const row = await getRow(owner);
            if (!row) throw new Error(`Пользователь ${owner} не найден`);
            const chats = parseArray(row.chats, []);
            if (chats.some((c) => c.name === name)) continue;
            // Одинаковый тег у обоих участников (раньше у второго был "none")
            chats.push({ name, tag: [DEFAULT_TAG], display_name: other });
            await writeChats(owner, chats);
            added = true;
        }
        return added;
    });
}

function deleteChatFromUsers(name, users) {
    return exclusive(async () => {
        for (const u of users.map(normalize)) {
            const row = await getRow(u);
            if (!row) continue;
            const chats = parseArray(row.chats, []);
            const filtered = chats.filter((c) => c.name !== name);
            if (filtered.length !== chats.length) await writeChats(u, filtered);
        }
    });
}

module.exports = {
    DEFAULT_TAG,
    chatName,
    participants,
    isParticipant,
    getChats,
    getTags,
    addUser,
    userExists,
    addChatToUsers,
    deleteChatFromUsers,
};