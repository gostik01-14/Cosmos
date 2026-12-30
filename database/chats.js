function membership(name, login) {
    return this.db.prepare(`SELECT m.chat_id,m.user_id FROM chat_members m
        JOIN chats c ON c.id=m.chat_id JOIN users u ON u.id=m.user_id
        WHERE c.name=? AND u.username=? AND u.is_active=1 AND m.active=1 AND m.hidden=0`).get(name,login);
}

function createChat(a,b) {
    if (a === b) throw new Error('Нельзя создать чат с самим собой');
    return this.write(() => {
        const name = [a,b].sort().join('&');
        const result = this.db.prepare('INSERT INTO chats(name) VALUES (?) ON CONFLICT DO NOTHING').run(name);
        if (!result.changes) {
            const restored = this.db.prepare(`UPDATE chat_members SET hidden=0 WHERE hidden=1
                AND chat_id=(SELECT id FROM chats WHERE name=? AND group_name IS NULL)
                AND user_id=(SELECT id FROM users WHERE username=? AND is_active=1) RETURNING chat_id`).get(name,a);
            return restored ? {id:restored.chat_id,name,restored:true} : null;
        }
        const id = result.lastInsertRowid;
        for (const [login,peer] of [[a,b],[b,a]]) {
            const user = this.getUserInfo(login);
            if (!user?.is_active) throw new Error('Пользователь недоступен');
            this.addMember(id,user.id,this.getUserInfo(peer)?.display_name || peer,[this.DEFAULT_TAG]);
        }
        return { id, name };
    });
}

function addMember(chat,user,label,tags) {
    this.db.prepare('INSERT INTO chat_members(chat_id,user_id,display_name) VALUES (?,?,?)').run(chat,user,label);
    for (const name of new Set(tags)) {
        const id = this.addTag(user,name);
        this.db.prepare('INSERT INTO chat_tags VALUES (?,?,?)').run(chat,user,id);
    }
}

function getChatsForUser(login) {
    const rows = this.db.prepare(`SELECT c.id,c.name,c.group_name,coalesce(c.group_name,m.display_name) display_name,
        (SELECT json_group_array(t.name) FROM chat_tags ct JOIN tags t ON t.id=ct.tag_id
         WHERE ct.user_id=m.user_id AND ct.chat_id=m.chat_id) AS tags,
        (SELECT id FROM messages x WHERE chat_id=c.id AND NOT EXISTS
         (SELECT 1 FROM hidden_messages WHERE user_id=m.user_id AND message_id=x.id) ORDER BY id DESC LIMIT 1) AS latest,
        m.user_id
        FROM chat_members m JOIN chats c ON m.chat_id=c.id JOIN users u ON m.user_id=u.id
        WHERE u.username=? AND m.active=1 AND m.hidden=0 ORDER BY latest DESC,c.id DESC`).all(login);
    return rows.map(({ latest, tags, group_name, user_id, ...chat }) => ({
        ...chat, group: group_name ? this.groupInfo(chat.name) : null,
        tags: JSON.parse(tags), messages: latest ? [this.messageById(chat.id, latest,user_id)] : []
    }));
}

module.exports = {
    membership, createChat, addMember, getChatsForUser,
    participants: name => name.includes('&') ? name.split('&') : [],
    isParticipant(name, login) { return !!this.membership(name,login); },
    getChats(login) {
        return this.db.prepare(`SELECT c.name FROM chat_members m JOIN chats c ON c.id=m.chat_id
            JOIN users u ON m.user_id=u.id WHERE u.username=? AND m.active=1 AND m.hidden=0`).all(login);
    },
    deleteChat(name, login, hide=true) {
        return this.write(() => {
            const member = this.membership(name,login);
            if (!member) return null;
            if (!this.db.prepare(`UPDATE chat_members SET hidden=? WHERE user_id=? AND chat_id=?
                AND chat_id IN (SELECT id FROM chats WHERE group_name IS NULL)`)
                .run(Number(hide),member.user_id,member.chat_id).changes) return null;
            this.db.prepare(`INSERT OR IGNORE INTO hidden_messages SELECT ?,id FROM messages WHERE chat_id=?`)
                .run(member.user_id,member.chat_id);
            return member.chat_id;
        });
    },
};
