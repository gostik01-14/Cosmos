const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('../database');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

const name='alice&bob';
const day=86400000;
function fixture(t) {
    const db=new Database(':memory:');
    t.after(()=>db.close());
    for (const username of ['alice','bob','carol'])
        db.registerUser({username,displayName:username,email:username+'@example.test',passwordHash:'test'});
    db.createChat('alice','bob');
    return db;
}

test('v3 snapshot is preserved, upgraded database can be opened repeatedly',t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-v4-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const file=path.join(root,'example.db');
    const old=new DatabaseSync(file);
    for (const migration of ['../database/schema','../migrations/groups','../migrations/avatars'])
        old.exec(require(migration));
    old.exec(`INSERT INTO users(username,display_name,email,password_hash) VALUES ('alice','Alice','a','test')`);
    old.close();
    for (let i=0;i<2;i++) {
        const db=new Database(file);
        assert.equal(db.db.prepare('PRAGMA user_version').get().user_version,5);
        assert.equal(db.publicProfile('alice').bio,'');
        db.close();
    }
    assert.equal(fs.readdirSync(root).filter(x=>x.includes('.v3-')).length,1);
});

test('edit checks author and revision; mixed deletion is atomic; copies are independent',t=>{
    const db=fixture(t);
    const a=db.sendMessage(name,'before','alice');
    const b=db.sendMessage(name,'answer','bob',1,a.id);
    const {name:other}=db.createChat('alice','carol');
    db.forwardMessages(name,other,[a.id],'alice');
    const edit={name,action:'edit',ids:[a.id],text:'after',edited:null};
    assert.equal(db.changeMessages('bob',edit),null);
    assert.equal(db.changeMessages('carol',edit),null);
    assert.ok(db.changeMessages('alice',edit));
    assert.equal(db.changeMessages('alice',{...edit,text:'stale'}),null);
    assert.equal(db.history('bob',{name}).messages[1].reply.text,'after');
    assert.equal(db.changeMessages('alice',{name,action:'remove',ids:[a.id,b.id]}),null);
    assert.equal(db.changeMessages('bob',{name,action:'remove',ids:[a.id]}),null);
    assert.ok(db.changeMessages('alice',{name,action:'remove',ids:[a.id]}));
    assert.equal(db.history('bob',{name}).messages[0].reply,null);
    assert.equal(db.db.prepare('SELECT reply_text FROM messages WHERE id=?').get(b.id).reply_text,null);
    assert.equal(db.history('carol',{name:other}).messages[0].text,'before');
});

test('local removal covers quotes, cursors, forwarding and previews without changing peer history',t=>{
    const db=fixture(t);
    const a=db.sendMessage(name,'hello','alice');
    db.sendMessage(name,'reply','bob',1,a.id);
    db.changeMessages('bob',{name,action:'hide',ids:[a.id]});
    assert.equal(db.history('bob',{name,around:a.id}),null);
    assert.equal(db.getChatsForUser('bob')[0].messages[0].reply,null);
    assert.equal(db.getChatsForUser('alice')[0].messages[0].reply.text,'hello');
    assert.deepEqual(db.forwardMessages(name,name,[a.id],'bob'),[]);
    db.deleteChat(name,'bob',false);
    assert.deepEqual(db.history('bob',{name}).messages,[]);
    assert.deepEqual(db.getChatsForUser('bob')[0].messages,[]);
    db.deleteChat(name,'bob');
    assert.equal(db.history('bob',{name}),null);
    assert.equal(db.history('alice',{name}).messages.length,2);
    assert.ok(db.createChat('bob','alice').restored);
    assert.deepEqual(db.history('bob',{name}).messages,[]);
});

test('group messages respect author rights, private hides and moderation',t=>{
    const db=fixture(t);
    const group=db.groupAction('alice',{action:'create',label:'Group',users:['bob']});
    const msg=db.sendMessage(group.name,'test','bob');
    const input={name:group.name,ids:[msg.id]};
    assert.equal(db.changeMessages('alice',{...input,action:'edit',text:'other',edited:null}),null);
    assert.equal(db.changeMessages('alice',{...input,action:'remove'}),null);
    assert.ok(db.changeMessages('alice',{...input,action:'hide'}));
    assert.notEqual(db.preview(group.id,db.getUserInfo('alice').id).id,msg.id);
    assert.equal(db.preview(group.id,db.getUserInfo('bob').id).id,msg.id);
    db.groupAction('alice',{name:group.name,action:'moderate',messageId:msg.id});
    assert.equal(db.messageById(group.id,msg.id),null);
    assert.equal(db.changeMessages('alice',{...input,action:'remove',ids:[group.events[0].id]}),null);
});

test('batch removal validates every id before deleting and retains unrelated quotes',t=>{
    const db=fixture(t);
    const ids=Array.from({length:3},(_,i)=>db.sendMessage(name,String(i),'alice').id);
    const quote=db.sendMessage(name,'answer','bob',1,ids[2]);
    const remove={name,action:'remove'};
    assert.equal(db.changeMessages('alice',{...remove,ids:[...ids,'999']}),null);
    assert.ok(db.changeMessages('alice',{...remove,ids:ids.slice(0,2)}));
    const result=db.history('bob',{name}).messages;
    assert.deepEqual(result.map(m=>m.id),[ids[2],quote.id]);
    assert.equal(result[1].reply.id,ids[2]);
});

test('login changes preserve conversations and quotes, enforce 30 days and revoke stale sessions',t=>{
    const db=fixture(t);
    const a=db.sendMessage(name,'hello','alice');
    db.sendMessage(name,'reply','bob',1,a.id);
    const user=db.findUserByLoginOrEmail('alice');
    const session={id:user.id,version:0,username:'alice'};
    const data={action:'profile',login:'zoe',displayName:'Zoe',bio:'bio'};
    assert.ok(db.validSession(session));
    assert.throws(()=>db.updateAccount(user,{...data,login:'bob'}));
    db.updateAccount(user,data,0);
    assert.equal(db.validSession(session),false);
    assert.throws(()=>db.updateAccount(user,data));
    assert.equal(db.publicProfile('zoe').bio,'bio');
    assert.equal(db.history('bob',{name:'bob&zoe'}).messages[1].reply.author,'zoe');
    const next=db.findUserByLoginOrEmail('zoe');
    assert.throws(()=>db.updateAccount(next,{...data,login:'alice'},29*day));
    assert.ok(db.updateAccount(next,{...data,login:'alice'},30*day));
});

test('owner must transfer; recovery expires after 14 days; messages remain anonymous',t=>{
    const db=fixture(t);
    const group=db.groupAction('alice',{action:'create',label:'Group',users:['bob']});
    const user=db.findUserByLoginOrEmail('alice');
    const remove={action:'delete'};
    assert.throws(()=>db.updateAccount(user,remove),/владение/);
    db.groupAction('alice',{name:group.name,action:'transfer',target:'bob'});
    db.sendMessage(name,'keep','alice');
    db.updateAccount(user,remove,0);
    assert.equal(db.findUserByLoginOrEmail('alice'),undefined);
    const pending=()=>db.db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    assert.throws(()=>db.groupAction('bob',{name:group.name,action:'transfer',target:'alice'}));
    assert.equal(db.restoreAccount(pending(),13*day),1);
    db.updateAccount(pending(),remove,14*day);
    assert.deepEqual(db.expireAccounts(27*day),[]);
    assert.equal(db.restoreAccount(pending(),28*day),0);
    assert.equal(db.expireAccounts(28*day).length,1);
    assert.equal(db.getUserInfo('alice'),undefined);
    assert.equal(pending().password_hash,'');
    assert.equal(db.groupInfo(group.name).members.length,1);
    const chat=db.getChatsForUser('bob').find(c=>!c.group);
    assert.equal(chat.display_name,'Удалённый аккаунт');
    assert.equal(chat.messages[0].text,'keep');
    assert.equal(db.sendMessage(chat.name,'blocked','bob'),null);
    assert.deepEqual(db.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
