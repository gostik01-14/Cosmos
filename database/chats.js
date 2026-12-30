function membership(name, login) {
    return this.db.prepare(`SELECT m.chat_id,m.user_id FROM chat_members m
        JOIN chats c ON c.id=m.chat_id JOIN users u ON u.id=m.user_id
        WHERE c.name=? AND u.username=? AND u.is_active=1 AND m.active=1`).get(name,login);
}

function createChat(a,b) {
    if (a === b) throw new Error('Нельзя создать чат с самим собой');
    return this.write(() => {
        const name = [a,b].sort().join('&');
        const result = this.db.prepare('INSERT INTO chats(name) VALUES (?) ON CONFLICT DO NOTHING').run(name);
        if (!result.changes) return null;
        const id = result.lastInsertRowid;
        for (const [login,peer] of [[a,b],[b,a]]) {
            const user = this.getUserInfo(login);
            if (!user?.is_active) throw new Error('Пользователь недоступен');
            this.addMember(id,user.id,peer,[this.DEFAULT_TAG]);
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
        (SELECT id FROM messages WHERE chat_id=c.id ORDER BY id DESC LIMIT 1) AS latest
        FROM chat_members m JOIN chats c ON m.chat_id=c.id JOIN users u ON m.user_id=u.id
        WHERE u.username=? AND m.active=1 ORDER BY latest DESC,c.id DESC`).all(login);
    return rows.map(({ latest, tags, group_name, ...chat }) => ({
        ...chat, group: group_name ? this.groupInfo(chat.name) : null,
        tags: JSON.parse(tags), messages: latest ? [this.messageById(chat.id, latest)] : []
    }));
}

module.exports = {
    membership, createChat, addMember, getChatsForUser,
    participants: name => name.includes('&') ? name.split('&') : [],
    isParticipant(name, login) { return !!this.membership(name,login); },
    getChats(login) {
        return this.db.prepare(`SELECT c.name FROM chat_members m JOIN chats c ON c.id=m.chat_id
            JOIN users u ON m.user_id=u.id WHERE u.username=? AND m.active=1`).all(login);
    },
    deleteChat(name, login) {
        return this.write(() => {
            const member = this.membership(name,login);
            if (!member) return null;
            if (!this.db.prepare('DELETE FROM chats WHERE id=? AND group_name IS NULL').run(member.chat_id).changes) return null;
            return member.chat_id;
        });
    },
};
