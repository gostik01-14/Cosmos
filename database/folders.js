const icons = ['all-chats','friends','family','favorites','games','study','work'];
const defaults = [
    {id:'all',name:'Все чаты',icon:'all-chats'},
    {id:'groups',name:'Группы',icon:'friends'}
];

function folders(user) {
    const row = this.db.prepare('SELECT folder_settings,folder_revision FROM users WHERE id=?').get(user);
    const settings = JSON.parse(row.folder_settings);
    const list = defaults.map(f => ({...f,system:true,hidden:false,...settings[f.id]}));
    const custom = this.db.prepare(`SELECT t.id,t.name,t.icon,
        json_group_array(ct.chat_id) FILTER (WHERE ct.chat_id IS NOT NULL) AS chats
        FROM tags t LEFT JOIN chat_tags ct ON ct.tag_id=t.id AND ct.user_id=t.user_id
        WHERE t.user_id=? GROUP BY t.id ORDER BY t.id`).all(user);
    for (const f of custom) list.push({...f,chats:JSON.parse(f.chats)});
    const order = new Map(settings.order?.map((id,i)=>[id,i]));
    list.sort((a,b)=>(order.get(a.id) ?? Infinity)-(order.get(b.id) ?? Infinity));
    return {revision:row.folder_revision,list};
}

function check(ok,message='Проверьте параметры папки') {
    if (!ok) throw Object.assign(new Error(message),{expose:true});
}

function changeFolder(user,input) {
    return this.write(()=>{
        const {revision,list} = this.folders(user);
        check(input?.revision===revision,'Папки изменены в другой вкладке. Откройте настройки папки заново.');
        const {action,id,icon,chats,order} = input;
        const folder = list.find(f=>f.id===id);
        const settings = {order:list.map(f=>f.id)};
        for (const f of list) if (f.system) settings[f.id]={icon:f.icon,hidden:f.hidden};
        if (action==='order') {
            check(Array.isArray(order) && order.length===list.length &&
                new Set(order).size===list.length && order.every(key=>settings.order.includes(key)));
            settings.order=order;
        } else if (action==='system') {
            check(folder?.system && icons.includes(icon) && typeof input.hidden==='boolean');
            settings[id]={icon,hidden:input.hidden};
        } else if (action==='delete') {
            check(folder && !folder.system);
            this.db.prepare('DELETE FROM chat_tags WHERE user_id=? AND tag_id=?').run(user,id);
            this.db.prepare('DELETE FROM tags WHERE user_id=? AND id=?').run(user,id);
            settings.order=settings.order.filter(key=>key!==id);
        } else {
            check(action==='save' && (id===null || (folder && !folder.system)) && icons.includes(icon));
            const name=typeof input.name==='string' && input.name.trim();
            check(name && name.length<=40,'Введите название до 40 символов');
            check(!list.some(f=>f.id!==id && f.name.toLowerCase()===name.toLowerCase()),'Такое название уже занято');
            check(Array.isArray(chats) && chats.every(Number.isSafeInteger));
            const allowed=new Set(this.db.prepare(`SELECT chat_id FROM chat_members
                WHERE user_id=? AND active=1 AND hidden=0`).all(user).map(m=>m.chat_id));
            check(chats.every(chat=>allowed.has(chat)),'Список чатов изменился. Проверьте выбор.');
            const key=id ?? this.addTag(user,name);
            this.db.prepare('UPDATE tags SET name=?,icon=? WHERE user_id=? AND id=?').run(name,icon,user,key);
            this.db.prepare('DELETE FROM chat_tags WHERE user_id=? AND tag_id=?').run(user,key);
            const add=this.db.prepare('INSERT INTO chat_tags VALUES (?,?,?)');
            for (const chat of new Set(chats)) add.run(chat,user,key);
            if (id===null) settings.order.push(key);
        }
        this.db.prepare(`UPDATE users SET folder_settings=?,folder_revision=folder_revision+1 WHERE id=?`)
            .run(JSON.stringify(settings),user);
        return this.folders(user);
    });
}

module.exports={folders,changeFolder};
