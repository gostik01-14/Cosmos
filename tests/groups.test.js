const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const Database = require('../database');
const policy = require('../public/js/group-policy');

function fixture(t,users=['bob','carol']) {
    const db = new Database(':memory:');
    t.after(() => db.close());
    for (const username of ['alice','bob','carol','dave']) {
        db.registerUser({username,displayName:username,email:username,passwordHash:'test'});
    }
    const {name} = db.groupAction('alice',{action:'create',label:'Тест',users});
    const act = (login,action,data={}) => db.groupAction(login,{name,action,...data});
    const member = login => db.groupInfo(name).members.find(m => m.login === login);
    return {db,name,act,member};
}

test('single owner, duplicate labels, limits and transactional invitations', t => {
    const {db,name,act} = fixture(t,[]);
    const other = act('alice','create',{label:'Тест'});
    assert.notEqual(other.name,name);
    assert.equal(other.group.members.length,1);
    for (const label of ['  ','x'.repeat(61)]) assert.throws(() => act('alice','edit',{label,description:''}));
    assert.throws(() => act('alice','edit',{label:'A',description:'ю'.repeat(501)}));
    assert.throws(() => act('alice','add',{users:['bob','bob']}));
    assert.equal(db.isParticipant(name,'bob'),false);
    const users = Array.from({length:199},(_,i) => `user${i}`);
    for (const username of users) db.registerUser({username,displayName:username,email:username,passwordHash:'test'});
    assert.equal(act('alice','add',{users}).group.members.length,200);
    assert.throws(() => act('alice','add',{users:['bob']}));
});

test('title, role and permissions are independent; only owner can change own title', t => {
    const {act,member,db} = fixture(t);
    act('alice','title',{target:'alice',title:''});
    assert.equal(policy.title(member('alice')),'');
    act('alice','rights',{target:'bob',rights:[]});
    assert.throws(() => act('bob','add',{users:['dave']}));
    assert.throws(() => act('alice','rights',{target:'bob',rights:['edit']}));
    act('alice','promote',{target:'bob',rights:Object.keys(policy.labels),title:'krutoy'});
    assert.equal(policy.title(member('bob')),'krutoy');
    for (const action of ['title','kick','demote','rights','transfer']) {
        assert.throws(() => act('bob',action,{target:'alice',rights:[],title:'X'}));
    }
    assert.throws(() => act('bob','delete',{confirm:true}));
    act('alice','rights',{target:'bob',rights:[]});
    assert.equal(member('bob').role,'admin');
    assert.equal(member('bob').title,'krutoy');
    act('alice','demote',{target:'bob'});
    assert.equal(member('bob').role,'member');
    assert.equal(member('bob').title,'krutoy');
    assert.deepEqual(member('bob').rights,[]);
    act('carol','add',{users:['dave']});
    assert.ok(db.db.prepare('SELECT count(*) n FROM group_audit_log').get().n >= 7);
});

test('admin cannot grant missing rights, modify self or a stronger admin', t => {
    const {act,member} = fixture(t);
    act('alice','promote',{target:'bob',rights:['promote','rightsAdmin','kickAdmin','demote','titleAdmin']});
    assert.throws(() => act('bob','promote',{target:'carol',rights:['edit']}));
    assert.equal(member('carol').role,'member');
    act('bob','promote',{target:'carol',rights:[]});
    assert.throws(() => act('bob','rights',{target:'bob',rights:['add']}));
    assert.throws(() => act('bob','rights',{target:'carol',rights:['edit']}));
    act('alice','rights',{target:'carol',rights:['edit']});
    for (const action of ['kick','rights','demote','title']) {
        assert.throws(() => act('bob',action,{target:'carol',rights:[],title:'test'}));
    }
});

test('leave, removal and readmission preserve history but revoke access and admin privileges', t => {
    const {db,name,act,member} = fixture(t);
    db.createChat('bob','alice');
    const msg = db.sendMessage(name,'old','bob');
    act('alice','promote',{target:'bob',rights:['edit']});
    act('alice','kick',{target:'bob'});
    assert.equal(db.history('bob',{name}),null);
    assert.equal(db.sendMessage(name,'forbidden','bob'),null);
    assert.deepEqual(db.forwardMessages(name,'alice&bob',[msg.id],'bob'),[]);
    assert.equal(db.getChatsForUser('bob').length,1);
    assert.throws(() => act('bob','edit',{label:'x',description:''}));
    act('carol','add',{users:['bob','dave']});
    assert.equal(member('bob').role,'member');
    act('bob','leave');
    assert.ok(db.history('dave',{name}).messages.some(m => m.id === msg.id));
    assert.equal(db.deleteChat(name,'carol'),null);
    assert.throws(() => act('alice','leave'));
    act('alice','transfer',{target:'carol'});
    assert.equal(member('carol').role,'owner');
    assert.equal(member('alice').role,'member');
    assert.throws(() => act('carol','delete'));
    act('carol','delete',{confirm:true});
    assert.equal(db.groupInfo(name),null);
    assert.deepEqual(db.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('group replies, forwarding and moderation obey membership and author role', t => {
    const {db,name,act} = fixture(t);
    db.createChat('alice','bob');
    act('alice','promote',{target:'bob',rights:['moderate']});
    const owner = db.sendMessage(name,'owner','alice');
    const msg = db.sendMessage(name,'hello','carol');
    const reply = db.sendMessage(name,'hi','alice',100,msg.id);
    assert.equal(reply.reply.author,'carol');
    assert.equal(db.forwardMessages(name,'alice&bob',[msg.id],'alice')[0].forward.author,'carol');
    assert.throws(() => act('bob','moderate',{messageId:owner.id}));
    assert.throws(() => act('alice','moderate',{messageId:'1'}));
    act('bob','moderate',{messageId:msg.id});
    const rows = db.history('alice',{name}).messages;
    assert.equal(rows.some(m => m.id === msg.id),false);
    assert.equal(rows.find(m => m.id === reply.id).reply,null);
    const row = db.db.prepare('SELECT reply_to_id,reply_text,reply_author FROM messages WHERE id=?').get(reply.id);
    assert.deepEqual(Object.values(row),[null,null,null]);
});

test('forwarding requires the same recipients even after a same-size replacement', t => {
    const {db,name,act} = fixture(t);
    const source = db.createChat('alice','bob').name;
    const ids = [db.sendMessage(source,'private','alice').id];
    const forward = members => db.forwardMessages(source,name,ids,'alice',members);
    const snapshot = JSON.stringify(['alice','bob','carol']);
    act('carol','leave');
    act('alice','add',{users:['dave']});
    assert.equal(forward(snapshot),null);
    assert.equal(forward(),null);
    assert.equal(db.history('dave',{name}).messages.some(m => m.text === 'private'),false);
    assert.equal(forward(JSON.stringify(['alice','bob','dave'])).length,1);
});

test('v1 upgrade creates a readable backup and preserves private chats and tags', t => {
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'groups-'));
    t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
    const file = path.join(dir,'test.db');
    const old = new DatabaseSync(file);
    old.exec(require('../database/schema'));
    old.exec(`INSERT INTO users(display_name,username,email,password_hash) VALUES ('A','alice','a','pw'),('B','bob','b','pw');
        INSERT INTO chats VALUES (1,'alice&bob');
        INSERT INTO chat_members VALUES (1,1,'bob'),(1,2,'alice');
        INSERT INTO tags VALUES (1,1,'friends'),(2,1,'Все чаты');
        INSERT INTO chat_tags VALUES (1,1,1),(1,1,2);
        INSERT INTO messages(chat_id,sender_id,content) VALUES (1,1,'saved')`);
    old.close();
    const db = new Database(file);
    try {
        const [chat] = db.getChatsForUser('alice');
        assert.deepEqual(chat.tags,['friends']);
        assert.deepEqual(db.folders(1).list.map(f=>f.name),['Все чаты','Группы','friends']);
        assert.deepEqual(db.folders(1).list[2].chats,[1]);
        assert.equal(chat.messages[0].text,'saved');
        assert.equal(chat.group,null);
        const backup = new DatabaseSync(path.join(dir,fs.readdirSync(dir).find(f => f.endsWith('.bak'))),{readOnly:true});
        try { assert.equal(backup.prepare('PRAGMA user_version').get().user_version,1); }
        finally { backup.close(); }
    } finally { db.close(); }
});
test('concurrent edits merge independent fields and reject conflicting writes atomically', t => {
    const {db,name,act} = fixture(t);
    act('alice','promote',{target:'bob',rights:['edit']});
    const original = {label:'Тест',description:''};
    act('alice','edit',{original,label:'Новое',description:''});
    act('bob','edit',{original,label:'Тест',description:'Описание'});
    const saved = db.groupInfo(name);
    assert.equal(saved.label,'Новое');
    assert.equal(saved.description,'Описание');
    assert.throws(() => act('bob','edit',{original,label:'Конфликт',description:''}),/Название/);
    assert.throws(() => act('alice','edit',{original:saved,description:'Проверка',label:''}));
    assert.throws(() => act('bob','edit',{original:{label:'Новое',description:''},label:'Иное',description:'Конфликт'}),/Описание/);
    assert.deepEqual(db.groupInfo(name),saved);
});
