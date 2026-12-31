const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('../database');

function fixture(t) {
    const store = new Database(':memory:');
    t.after(() => store.close());
    for (const username of ['alice','bob','carol']) {
        store.registerUser({username,displayName:username,email:username+'@example.test',passwordHash:'test'});
    }
    store.createChat('alice','bob');
    return store;
}

test('registration, public fields, duplicate chats and rollback', t => {
    const store = fixture(t);
    assert.deepEqual(store.getTags('alice'),[]);
    assert.deepEqual(Object.keys(store.publicProfile('BOB')).sort(),['bio','created','name','username']);
    assert.equal(store.findUserByLoginOrEmail('ALICE@example.test').username,'alice');
    assert.equal(store.createChat('bob','alice'),null);
    assert.throws(() => store.createChat('alice','unknown'));
    assert.equal(store.db.prepare('SELECT count(*) n FROM chats').get().n,1);
    store.db.exec(`CREATE TRIGGER fail AFTER INSERT ON users BEGIN SELECT RAISE(ABORT,'simulated failure'); END`);
    assert.throws(() => store.registerUser({username:'dave',displayName:'Dave',email:'dave',passwordHash:'test'}));
    assert.equal(store.getUserInfo('dave'),undefined);
});

test('stable history with equal timestamps, concurrent insert, old quote and access checks', t => {
    const store = fixture(t);
    const name = 'alice&bob';
    for (let n=1;n<=120;n++) store.sendMessage(name,String(n),'alice',100);
    const latest = store.history('bob',{name});
    assert.equal(latest.messages.length,50);
    assert.equal(latest.messages[0].text,'71');
    assert.equal(store.getChatsForUser('alice')[0].messages.length,1);
    const saved = store.sendMessage(name,'reply','bob',100,'4');
    assert.deepEqual(saved.reply,{id:'4',author:'alice',text:'4'});
    const older = store.history('alice',{name,before:latest.messages[0].id});
    assert.equal(older.messages.at(-1).text,'70');
    const quote = store.history('bob',{name,around:'4'});
    assert.equal(quote.messages[3].text,'4');
    assert.equal(quote.newer,true);
    assert.equal(store.history('bob',{name,after:'120'}).messages[0].id,saved.id);
    assert.equal(store.history('carol',{name}),null);
    assert.equal(store.sendMessage(name,'denied','carol'),null);
    assert.equal(store.deleteChat(name,'carol'),null);
});

test('forwarding is ordered, all-or-nothing, and survives deletion of original chat', t => {
    const store = fixture(t);
    const from = 'alice&bob';
    const {name:to} = store.createChat('alice','carol');
    const ids = Array.from({length:51},(_,i)=>store.sendMessage(from,String(i),'bob').id);
    assert.deepEqual(store.forwardMessages(from,to,ids,'alice'),[]);
    assert.deepEqual(store.forwardMessages(from,to,['1','999'],'alice'),[]);
    assert.deepEqual(store.forwardMessages(from,to,['1'],'carol'),[]);
    const result = store.forwardMessages(from,to,['2','1'],'alice');
    assert.deepEqual(result.map(m=>m.text),['0','1']);
    assert.equal(result[0].forward.author,'bob');
    store.sendMessage(from,'response','alice',100,'1');
    store.deleteChat(from,'bob');
    assert.deepEqual(store.getChats('bob'),[]);
    assert.equal(store.history('carol',{name:to}).messages.length,2);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
