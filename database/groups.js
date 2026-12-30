const { randomUUID } = require('node:crypto');
const policy = require('../public/js/group-policy');

function check(ok, message='Действие недоступно') {
    if (!ok) throw Object.assign(new Error(message), { expose:true });
}
function field(value, max, required=false) {
    check(typeof value === 'string', 'Ожидается текст');
    const text = value.trim();
    check((!required || text) && [...text].length <= max, `Допустимо ${required ? 1 : 0}–${max} символов`);
    return text;
}

function groupInfo(name) {
    const group = this.db.prepare(`SELECT id,name,group_name AS label,description,avatar FROM chats
        WHERE name=? AND group_name IS NOT NULL`).get(name);
    if (!group) return null;
    group.members = this.db.prepare(`SELECT u.username login,u.display_name AS name,m.role,m.title,m.can_add,p.rights
        FROM chat_members m JOIN users u ON u.id=m.user_id
        LEFT JOIN group_permissions p USING(chat_id,user_id)
        WHERE m.chat_id=? AND m.active=1 ORDER BY m.role='owner' DESC,m.role='admin' DESC,u.username`)
        .all(group.id).map(({can_add,rights,...m}) => ({
            ...m, rights:m.role === 'admin' ? JSON.parse(rights) : can_add ? ['add'] : []
        }));
    return group;
}

function addUsers(store, group, users) {
    check(Array.isArray(users) && users.length + group.members.length <= 200, 'В группе может быть до 200 человек');
    for (const login of users) {
        const user = typeof login === 'string' && store.getUserInfo(login);
        check(user?.is_active && user.username === login, 'Пользователь недоступен');
        const existing = store.db.prepare('SELECT active FROM chat_members WHERE chat_id=? AND user_id=?')
            .get(group.id,user.id);
        check(!existing?.active,'Пользователь уже в группе');
        if (existing) {
            store.db.prepare('UPDATE chat_members SET active=1 WHERE chat_id=? AND user_id=?').run(group.id,user.id);
        } else store.addMember(group.id,user.id,'',[store.DEFAULT_TAG]);
    }
}

function groupAction(login, input) {
    return this.write(() => {
        const db = this.db;
        const { action, target, users, title, rights } = input;
        const creating = action === 'create';
        const name = creating ? `group:${randomUUID()}` : input.name;
        check(typeof name === 'string');
        if (creating) {
            const id = db.prepare('INSERT INTO chats(name,group_name,description,created_at) VALUES (?,?,?,?)')
                .run(name,field(input.label,60,true),field(input.description ?? '',500),Date.now()).lastInsertRowid;
            const user = this.getUserInfo(login);
            check(user?.is_active);
            this.addMember(id,user.id,'',[this.DEFAULT_TAG]);
            db.prepare("UPDATE chat_members SET role='owner' WHERE chat_id=?").run(id);
        }
        const group = this.groupInfo(name);
        const actor = group?.members.find(m => m.login === login);
        check(actor);
        const id = group.id;
        const member = group.members.find(m => m.login === target);
        if (!creating && action !== 'moderate') check(policy.can(actor,action,member));
        const uid = this.getUserInfo(login).id;
        const tid = member && this.getUserInfo(target).id;
        const now = Date.now();
        const audit = details => db.prepare(`INSERT INTO group_audit_log(chat_id,actor,action,details,created_at)
            VALUES (?,?,?,?,?)`).run(id,login,action,JSON.stringify(details),now);
        const events = [];
        const event = text => {
            const result = db.prepare(`INSERT INTO messages(chat_id,sender_id,content,created_at,system)
                VALUES (?,?,?,?,1)`).run(id,uid,`@${login} ${text}`,now);
            events.push(this.messageById(id,result.lastInsertRowid));
        };
        const setRole = (user,role) => {
            db.prepare('UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?').run(role,id,user);
            db.prepare('DELETE FROM group_permissions WHERE chat_id=? AND user_id=?').run(id,user);
        };
        const setTitle = () => {
            const value = title === null ? null : field(title,24);
            db.prepare('UPDATE chat_members SET title=? WHERE chat_id=? AND user_id=?').run(value,id,tid);
            return value;
        };
        let removed, messageId;
        switch (action) {
        case 'create':
        case 'add': {
            const list = creating ? users ?? [] : users;
            check(creating || list?.length);
            addUsers(this,group,list);
            if (creating) event(`создаёт группу «${group.label}»`);
            for (const user of list) event(`добавляет @${user}`);
            audit({users:list});
            break;
        }
        case 'edit': {
            // Compare against the form as opened, inside the write transaction.
            const merge = (key,value,caption) => {
                const before = input.original?.[key];
                check(typeof before === 'string','Откройте настройки группы заново');
                if (value === before) return group[key];
                check(group[key] === before || group[key] === value,
                    `Поле «${caption}» уже изменено. Скопируйте свой текст и заново откройте настройки.`);
                return value;
            };
            const label = merge('label',field(input.label,60,true),'Название');
            const description = merge('description',field(input.description,500),'Описание');
            if (label === group.label && description === group.description) break;
            db.prepare('UPDATE chats SET group_name=?,description=? WHERE id=?').run(label,description,id);
            event(label === group.label ? 'обновляет описание группы' : `меняет название группы на «${label}»`);
            audit({label,description});
            break;
        }
        case 'title':
            audit({target,title:setTitle()});
            event(`меняет звание @${target}`);
            break;
        case 'promote':
        case 'rights': {
            const admin = action === 'promote' || member.role === 'admin';
            check(Array.isArray(rights) && rights.length <= Object.keys(policy.labels).length &&
                rights.every(key => typeof key === 'string' && Object.hasOwn(policy.labels,key) &&
                    (admin || key === 'add') && policy.has(actor,key)));
            let newTitle;
            if (action === 'promote') {
                setRole(tid,'admin');
                if (title !== undefined) {
                    check(policy.has(actor,'titleAdmin'));
                    newTitle = setTitle();
                }
                event(`назначает @${target} администратором`);
            } else event(`меняет права @${target}`);
            if (admin) {
                db.prepare('INSERT OR REPLACE INTO group_permissions VALUES (?,?,?)')
                    .run(id,tid,JSON.stringify([...new Set(rights)]));
            } else {
                db.prepare('UPDATE chat_members SET can_add=? WHERE chat_id=? AND user_id=?')
                    .run(Number(rights.includes('add')),id,tid);
            }
            audit({target,rights,title:newTitle});
            break;
        }
        case 'demote':
            setRole(tid,'member');
            event(`снимает @${target} с должности администратора`);
            audit({target});
            break;
        case 'transfer':
            check(this.getUserInfo(target)?.is_active,'Пользователь недоступен');
            setRole(uid,'member');
            setRole(tid,'owner');
            event(`передаёт владение группой @${target}`);
            audit({target});
            break;
        case 'leave':
        case 'kick': {
            const leaving = action === 'leave';
            const user = leaving ? uid : tid;
            removed = leaving ? login : target;
            setRole(user,'member');
            // Keep the foreign key for historical messages and any existing invite restriction.
            db.prepare('UPDATE chat_members SET active=0,title=NULL WHERE chat_id=? AND user_id=?').run(id,user);
            event(leaving ? 'покидает группу' : `исключает @${target}`);
            audit({target:removed});
            break;
        }
        case 'moderate': {
            check(typeof input.messageId === 'string');
            const msg = this.messageById(id,input.messageId);
            check(msg && !msg.system && msg.author !== login);
            const author = group.members.find(m => m.login === msg.author) || {login:msg.author,role:'member'};
            check(policy.can(actor,'moderate',author));
            messageId = msg.id;
            // ON DELETE SET NULL clears only the link, not the cached quote.
            db.prepare(`UPDATE messages SET reply_text=NULL,reply_author=NULL
                WHERE chat_id=? AND reply_to_id=?`).run(id,messageId);
            db.prepare('DELETE FROM messages WHERE chat_id=? AND id=?').run(id,messageId);
            audit({messageId,author:msg.author});
            break;
        }
        case 'delete':
            check(input.confirm === true);
            db.prepare('DELETE FROM chats WHERE id=?').run(id);
            return {id,name,deleted:true,avatar:group.avatar};
        default: check(false);
        }
        const latest = db.prepare('SELECT max(id) AS mid FROM messages WHERE chat_id=?').get(id).mid;
        return {id,name,group:this.groupInfo(name),removed,messageId,events,preview:this.messageById(id,latest)};
    });
}
module.exports = { groupInfo,groupAction };
