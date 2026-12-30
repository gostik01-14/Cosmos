if (require.main === module) require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');
const Database = require('../database');
const { sources, filename } = require('../database/connection');

function array(value) {
    const list = JSON.parse(value || '[]');
    assert(Array.isArray(list), 'Ожидался массив');
    return list;
}
const login = s => s.trim().toLowerCase();
const canonical = name => name.split('&').map(login).sort().join('&');

function importRows(store, [accounts, history, links]) {
    const db = store.db;
    const users = accounts.prepare('SELECT * FROM users').all();
    const ids = new Map();
    for (const u of users) {
        const name = login(u.username);
        db.prepare(`INSERT INTO users(id,display_name,username,email,password_hash,created_at,last_login,is_active)
            VALUES (?,?,?,?,?,?,?,?)`).run(u.id,u.display_name,name,u.email,u.password_hash,u.created_at,u.last_login,u.is_active);
        ids.set(name,u.id);
    }
    const members = new Map();
    for (const row of links.prepare('SELECT * FROM privat_chats').all()) {
        const owner = login(row.username);
        assert(ids.has(owner) && !members.has(owner),'Неизвестная или повторная запись участника');
        const chats = new Map();
        members.set(owner,chats);
        for (const tag of array(row.tags)) store.addTag(ids.get(owner),tag);
        for (const c of array(row.chats)) {
            const key = canonical(c.name);
            assert(!chats.has(key),'Дубликат чата');
            chats.set(key,c);
        }
    }
    for (const [name,id] of ids) if (!store.getTags(name).length) store.addTag(id,store.DEFAULT_TAG);
    let chats = 0, messages = 0;
    for (const row of history.prepare('SELECT * FROM chats ORDER BY id').iterate()) {
        const name = canonical(row.name);
        const peers = name.split('&');
        assert(peers.length===2 && peers[0]!==peers[1],'Некорректный состав чата');
        db.prepare('INSERT INTO chats(id,name) VALUES (?,?)').run(row.id,name);
        chats++;
        for (const owner of peers) {
            const c = members.get(owner)?.get(name);
            assert(c,`Отсутствует участник чата ${row.id}`);
            const tags = c.tag ?? c.tags ?? [store.DEFAULT_TAG];
            assert(Array.isArray(tags),'Ошибочный список тегов');
            store.addMember(row.id,ids.get(owner),c.display_name || peers.find(p=>p!==owner),tags);
            members.get(owner).delete(name);
        }
        const refs = new Map();
        for (const [i,m] of array(row.messages).entries()) {
            const old = String(m.id || `legacy-${i}`);
            const reply = m.reply ? refs.get(String(m.reply.id)) : null;
            const forward = m.forward ? ids.get(login(m.forward.author)) : null;
            assert(!refs.has(old) && reply !== undefined && forward !== undefined,`Неверная ссылка в чате ${row.id}, позиция ${i}`);
            const text = m.message ?? m.text;
            assert(typeof text === 'string' && peers.includes(login(m.author)),'Некорректное сообщение');
            const { lastInsertRowid: id } = db.prepare(`INSERT INTO messages
                (chat_id,sender_id,content,created_at,reply_to_id,reply_author,reply_text,forwarded_from_id)
                VALUES (?,?,?,?,?,?,?,?)`).run(row.id,ids.get(login(m.author)),text,m.ts ?? null,reply,
                m.reply?.author ?? null,m.reply?.text ?? null,forward);
            refs.set(old,id);
            const saved = store.messageById(row.id,id);
            assert(saved.text===text && saved.author===login(m.author) && saved.ts===(m.ts ?? null)
                && (!reply || (saved.reply.id===String(reply) && saved.reply.text===m.reply.text))
                && (!forward || saved.forward.author===login(m.forward.author)), 'Ошибка сверки сообщения');
            messages++;
        }
    }
    for (const list of members.values()) assert(!list.size,'Остались ссылки на отсутствующий чат');
    const counts = { users:users.length,chats,messages };
    for (const [table,n] of Object.entries(counts)) assert.equal(db.prepare(`SELECT count(*) n FROM ${table}`).get().n,n);
    assert(!db.prepare('PRAGMA foreign_key_check').get());
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    return counts;
}

function migrate(files = sources, target = filename) {
    if (fs.existsSync(target)) throw new Error('Целевая база уже существует. Перезапись запрещена.');
    const tmp = `${target}.${process.pid}.tmp`;
    const inputs = [];
    let store;
    fs.closeSync(fs.openSync(tmp,'wx'));
    try {
        for (const file of files) {
            const input = new DatabaseSync(file,{ readOnly:true });
            inputs.push(input);
            input.exec('BEGIN');
            assert.equal(input.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
        }
        store = new Database(tmp);
        const counts = store.write(() => importRows(store,inputs));
        store.close();
        store = null;
        fs.linkSync(tmp,target);
        return counts;
    } finally {
        store?.close();
        inputs.forEach(db=>db.close());
        fs.unlinkSync(tmp);
    }
}
if (require.main === module) console.log(migrate());
module.exports = migrate;
