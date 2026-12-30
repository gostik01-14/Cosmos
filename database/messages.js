const PAGE = 50;
const select = `SELECT m.id,m.system,m.content AS text,m.created_at AS ts,u.username AS author,
    m.reply_to_id,m.reply_author,m.reply_text,f.username AS forwarded
    FROM messages m JOIN users u ON u.id=m.sender_id
    LEFT JOIN users f ON f.id=m.forwarded_from_id WHERE m.chat_id=?`;

function format(row) {
    if (!row) return null;
    return {
        id: String(row.id), author: row.author, text: row.text, ts: row.ts, system: !!row.system,
        reply: row.reply_to_id ? { id: String(row.reply_to_id), author: row.reply_author, text: row.reply_text } : null,
        forward: row.forwarded ? { author: row.forwarded } : null,
    };
}

function history(login, request) {
    if (typeof request?.name !== 'string') return null;
    const member = this.membership(request.name, login);
    if (!member) return null;
    const chat = member.chat_id;
    const { before, after, around } = request;
    const cursor = around ?? before ?? after;
    if (cursor != null && (!Number.isSafeInteger(Number(cursor)) || !this.messageById(chat,Number(cursor)))) return null;
    const older = (id, limit) => this.db.prepare(`${select} AND m.id < ? ORDER BY m.id DESC LIMIT ?`)
        .all(chat,id,limit).reverse();
    const newer = (id, limit) => this.db.prepare(`${select} AND m.id > ? ORDER BY m.id LIMIT ?`).all(chat,id,limit);
    let rows;
    if (around) rows = [...older(Number(around),25), ...newer(Number(around)-1,25)];
    else if (after) rows = newer(Number(after),PAGE);
    else rows = older(before ? Number(before) : Number.MAX_SAFE_INTEGER,PAGE);
    return {
        messages: rows.map(format),
        older: !!rows.length && !!older(rows[0].id,1).length,
        newer: !!rows.length && !!newer(rows.at(-1).id,1).length,
    };
}

function insertMessage(member, text, ts, reply = null, forward = null) {
    const raw = reply?.text.replace(/\s+/g,' ').trim();
    const quote = raw?.length > 200 ? raw.slice(0,199) + '…' : raw;
    const result = this.db.prepare(`INSERT INTO messages
        (chat_id,sender_id,content,created_at,reply_to_id,reply_author,reply_text,forwarded_from_id)
        VALUES (?,?,?,?,?,?,?,?)`).run(member.chat_id,member.user_id,text,ts,
        reply?.id ?? null,reply?.author ?? null,quote ?? null,forward);
    return this.messageById(member.chat_id,result.lastInsertRowid);
}

module.exports = {
    history, insertMessage,
    messageById(chat,id) {
        return format(this.db.prepare(`${select} AND m.id=?`).get(chat,id));
    },
    sendMessage(name,text,login,ts=Date.now(),replyId) {
        const member = this.membership(name,login);
        if (!member) return null;
        const reply = replyId ? this.messageById(member.chat_id,replyId) : null;
        return this.insertMessage(member,text,ts,reply);
    },
    forwardMessages(from,to,ids,login,expectedMembers) {
        return this.write(() => {
            const source = this.membership(from,login);
            const target = this.membership(to,login);
            if (!source || !target || ids.length > 50) return [];
            const group = this.groupInfo(to);
            if (group && expectedMembers !== JSON.stringify(group.members.map(m => m.login).sort())) {
                return null;
            }
            const rows = this.db.prepare(`SELECT content,coalesce(forwarded_from_id,sender_id) AS author
                FROM messages WHERE chat_id=? AND system=0 AND id IN (SELECT value FROM json_each(?)) ORDER BY id`)
                .all(source.chat_id, JSON.stringify(ids.map(Number)));
            if (rows.length !== ids.length) return [];
            return rows.map(row => this.insertMessage(target,row.content,Date.now(),null,row.author));
        });
    },
};
