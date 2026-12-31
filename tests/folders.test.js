const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('../database');

function fixture(t) {
    const db=new Database(':memory:');
    t.after(()=>db.close());
    for (const username of ['alice','bob','carol'])
        db.registerUser({username,email:username,displayName:username,passwordHash:'test'});
    db.createChat('alice','bob');
    db.groupAction('alice',{action:'create',label:'Team',users:['carol']});
    db.createChat('bob','carol');
    return db;
}

test('system defaults, seven interchangeable icons and account isolation',t=>{
    const db=fixture(t);
    const initial=db.folders(1);
    assert.deepEqual(initial.list.map(f=>f.icon),['all-chats','friends']);
    assert.deepEqual(db.getTags('alice'),[]);
    let data=initial;
    for (const id of ['all','groups']) {
        for (const icon of ['all-chats','friends','family','favorites','study','work','games']) {
            data=db.changeFolder(1,{revision:data.revision,action:'system',hidden:true,id,icon});
            assert.equal(data.list.find(f=>f.id===id).icon,icon);
        }
    }
    assert(data.list.every(f=>f.hidden));
    assert.deepEqual(db.folders(2),initial);
});

test('multiple folders per chat, edit, ordering, deletion without deleting chats',t=>{
    const db=fixture(t);
    const create={action:'save',id:null,name:'A',icon:'all-chats',chats:[1,2]};
    const a=db.changeFolder(1,{...create,revision:0}).list.at(-1);
    const b=db.changeFolder(1,{...create,revision:1,name:'B',chats:[1]}).list.at(-1);
    const order=[a.id,'groups',b.id,'all'];
    const data=db.changeFolder(1,{action:'order',revision:2,order});
    assert.deepEqual(data.list.map(f=>f.id),order);
    assert.deepEqual(data.list[0].chats,[1,2]);
    db.changeFolder(1,{...create,revision:3,id:a.id,name:'C',chats:[2]});
    assert.deepEqual(db.folders(1).list[0].chats,[2]);
    db.changeFolder(1,{action:'delete',revision:4,id:a.id});
    assert.deepEqual(db.folders(1).list[1].chats,[1]);
    assert.equal(db.getChatsForUser('alice').length,2);
});

test('invalid input, foreign chats and folders, stale revision and system deletion are rejected',t=>{
    const db=fixture(t);
    const create={action:'save',id:null,name:'A',icon:'friends',chats:[1],revision:0};
    const data=db.changeFolder(1,create);
    for (const patch of [{revision:0},{name:'Все чаты'},{chats:[3]},{icon:'other'},
        {action:'order',order:['all','groups','groups']},{action:'delete',id:'groups'}]) {
        assert.throws(()=>db.changeFolder(1,{...create,revision:1,name:'B',...patch}));
    }
    assert.throws(()=>db.changeFolder(2,{...create,id:data.list.at(-1).id}));
    assert.deepEqual(db.folders(1),data);
});
