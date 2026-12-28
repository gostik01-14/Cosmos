const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const migrate = require('../migrations/migrate');
const Database = require('../database');

test('legacy IDs, tags, nullable dates, hash, no overwrite, invalid source rollback', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const files = ['accounts','history','links'].map(n=>path.join(dir,n+'.db'));
    const target = path.join(dir,'cosmos.db');
    const [accounts,history,links] = files.map(file=>new DatabaseSync(file));
    accounts.exec(`CREATE TABLE users(id,username,email,password_hash,display_name,created_at,last_login,is_active);
        INSERT INTO users VALUES (1,'Alice','a','hash','A',NULL,NULL,1),(2,'bob','b','hash2','B',NULL,NULL,1)`);
    links.exec('CREATE TABLE privat_chats(username,tags,chats)');
    for (const login of ['alice','bob']) links.prepare('INSERT INTO privat_chats VALUES (?,?,?)')
        .run(login,'["friends"]','[{"name":"bob&alice","tag":["friends"]}]');
    history.exec(`CREATE TABLE chats(id,name,messages); INSERT INTO chats VALUES (7,'bob&alice','invalid')`);
    accounts.close();
    links.close();
    assert.throws(()=>migrate(files,target));
    assert.equal(fs.existsSync(target),false);
    history.prepare('UPDATE chats SET messages=?').run(JSON.stringify([
        {author:'bob',message:'one'},
        {id:'a1',author:'alice',message:'two',reply:{id:'legacy-0',author:'bob',text:'one'}},
        {id:'a2',author:'alice',message:'three',forward:{author:'bob'}},
    ]));
    history.close();
    assert.deepEqual(migrate(files,target),{users:2,chats:1,messages:3});
    assert.throws(()=>migrate(files,target),/Перезапись/);
    const store = new Database(target);
    try {
        assert.equal(store.findUserByLoginOrEmail('alice').password_hash,'hash');
        assert.equal(store.publicProfile('alice').created,null);
        assert.deepEqual(store.getChatsForUser('alice')[0].tags,['friends']);
        const {messages} = store.history('bob',{name:'alice&bob'});
        assert.equal(messages[1].reply.id,messages[0].id);
        assert.equal(messages[2].forward.author,'bob');
    } finally { store.close(); }
});
