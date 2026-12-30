const day = 86400000;
const deleted = 'Удалённый аккаунт';
function reject(message) {
    throw Object.assign(new Error(message), {expose:true});
}

// Direct chat addresses, cached by clients, contain both logins.
function rename(db,user,login,label) {
    const chats=db.prepare(`SELECT c.id,u.username peer FROM chats c JOIN chat_members m ON c.id=m.chat_id
        JOIN users u ON u.id=m.user_id WHERE c.group_name IS NULL AND m.user_id<>?
        AND c.id IN (SELECT chat_id FROM chat_members WHERE user_id=?)`).all(user.id,user.id);
    for (const chat of chats) {
        db.prepare('UPDATE chats SET name=? WHERE id=?').run([login,chat.peer].sort().join('&'),chat.id);
        db.prepare('UPDATE chat_members SET display_name=? WHERE chat_id=? AND user_id<>?').run(label,chat.id,user.id);
    }
    if (login===user.username) return;
    db.prepare('UPDATE messages SET reply_author=? WHERE reply_to_id IN (SELECT id FROM messages WHERE sender_id=?)')
        .run(login,user.id);
    const token=new RegExp(`@${user.username}(?![a-z0-9_])`,'gi');
    for (const row of db.prepare('SELECT id,content FROM messages WHERE system=1 AND instr(content,?)').all('@'+user.username)) {
        db.prepare('UPDATE messages SET content=? WHERE id=?').run(row.content.replace(token,'@'+login),row.id);
    }
    db.prepare('UPDATE group_audit_log SET actor=? WHERE actor=?').run(login,user.username);
    for (const row of db.prepare('SELECT id,details FROM group_audit_log WHERE instr(details,?)').all(user.username)) {
        const data=JSON.parse(row.details);
        for (const key of ['target','author']) if (data[key]===user.username) data[key]=login;
        if (Array.isArray(data.users)) data.users=data.users.map(x=>x===user.username ? login : x);
        db.prepare('UPDATE group_audit_log SET details=? WHERE id=?').run(JSON.stringify(data),row.id);
    }
}

module.exports={
    validSession(user) {
        if (!user) return false;
        const row=this.getUserInfo(user.username);
        return !!row?.is_active && row.id===user.id && row.session_version===user.version;
    },
    updateAccount(user,{action,login,displayName,bio,email,hash},now=Date.now()) {
        return this.write(()=>{
            const db=this.db;
            const current=this.getUserInfo(user.username);
            if (!current?.is_active || current.id!==user.id || current.revision!==user.revision)
                reject('Данные изменились. Откройте форму заново.');
            let revoke=false;
            if (action==='delete') {
                if (db.prepare("SELECT 1 FROM chat_members WHERE user_id=? AND role='owner'").get(user.id))
                    reject('Сначала передайте владение группами или удалите их.');
                db.prepare('UPDATE users SET is_active=0,delete_at=? WHERE id=?').run(now+14*day,user.id);
                revoke=true;
            } else if (action==='profile') {
                revoke=login!==user.username;
                if (revoke && user.renamed_at!=null && now-user.renamed_at<30*day)
                    reject('Менять логин можно раз в 30 дней.');
                if (revoke && this.getUserInfo(login)) reject('Логин занят.');
                if (revoke || displayName!==user.display_name) rename(db,user,login,displayName);
                db.prepare('UPDATE users SET username=?,display_name=?,bio=?,renamed_at=? WHERE id=?')
                    .run(login,displayName,bio,revoke ? now : user.renamed_at,user.id);
            } else if (action==='password') {
                db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash,user.id);
                revoke=true;
            } else if (action==='email') {
                if (this.checkEmail(email)) reject('Адрес уже используется.');
                db.prepare('UPDATE users SET email=? WHERE id=?').run(email,user.id);
            } else reject('Неизвестная операция.');
            db.prepare('UPDATE users SET revision=revision+1,session_version=session_version+? WHERE id=?')
                .run(Number(revoke),user.id);
            return revoke;
        });
    },
    restoreAccount(user,now=Date.now()) {
        return this.db.prepare(`UPDATE users SET is_active=1,delete_at=NULL,revision=revision+1
            WHERE id=? AND revision=? AND delete_at>?`).run(user.id,user.revision,now).changes;
    },
    expireAccounts(now=Date.now()) {
        return this.write(()=>{
            const db=this.db;
            const due=db.prepare('SELECT id,username,avatar FROM users WHERE delete_at<=?').all(now);
            for (const user of due) {
                const login=`deleted-${user.id}`;
                rename(db,user,login,deleted);
                db.prepare(`UPDATE users SET username=?,display_name=?,email=?,password_hash='',bio='',avatar=NULL,
                    created_at=NULL,last_login=NULL,renamed_at=NULL,delete_at=NULL,is_active=0 WHERE id=?`)
                    .run(login,deleted,login,user.id);
                for (const table of ['group_permissions','chat_tags','tags','hidden_messages'])
                    db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(user.id);
                db.prepare(`UPDATE chat_members SET active=0,role='member',title=NULL,display_name=? WHERE user_id=?`)
                    .run(deleted,user.id);
            }
            return due;
        });
    },
};
