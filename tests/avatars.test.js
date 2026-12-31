const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const express = require('express');
const Database = require('../database');
const { install, encode } = require('../avatars');

function temp(t,cleanup=[]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-avatars-'));
    t.after(async () => {
        for (const stop of cleanup) await stop();
        fs.rmSync(root,{recursive:true,force:true});
    });
    return root;
}

test('v2 snapshot, existing accounts and chats survive upgrade and restart',t => {
    const root = temp(t);
    const file = path.join(root,'example.db');
    const old = new DatabaseSync(file);
    old.exec(require('../database/schema'));
    old.exec(require('../migrations/groups'));
    old.exec(`INSERT INTO users(display_name,username,email,password_hash) VALUES ('Alice','alice','test','hash');
        INSERT INTO chats(name,group_name) VALUES ('group:example','Test')`);
    old.close();
    for (let i=0;i<2;i++) {
        const db = new Database(file);
        assert.equal(db.db.prepare('PRAGMA user_version').get().user_version,6);
        assert.equal(db.db.prepare('SELECT avatar FROM users WHERE username=?').get('alice').avatar,null);
        assert.equal(db.groupInfo('group:example').avatar,null);
        db.close();
    }
    const backups = fs.readdirSync(root).filter(name => name.endsWith('.bak'));
    assert.equal(backups.length,1);
    const snapshot = new DatabaseSync(path.join(root,backups[0]),{readOnly:true});
    assert.equal(snapshot.prepare('PRAGMA user_version').get().user_version,2);
    snapshot.close();
});

const crop = {x:0,y:0,size:1};
const picture = () => sharp({create:{width:160,height:80,channels:3,background:'red'}});
test('crop uses oriented dimensions, strips metadata and rejects invalid input',async () => {
    const img = await picture().withMetadata({orientation:6}).jpeg().toBuffer();
    const [full,small] = await encode(img,{x:0,y:.5,size:1});
    for (const [buf,edge] of [[full,512],[small,128]]) {
        const m = await sharp(buf).metadata();
        assert.deepEqual([m.format,m.width,m.height,m.exif],['webp',edge,edge,undefined]);
    }
    await assert.rejects(encode(img,{x:-1,y:0,size:1}));
    await assert.rejects(encode(img,{x:0,y:.6,size:1}));
    await encode(await picture().png().toBuffer(),{x:.5,y:0,size:1});
    await assert.rejects(encode(await picture().gif().toBuffer(),crop));
    await assert.rejects(encode(Buffer.from('invalid'),crop));
});

async function fixture(t,previous) {
    const cleanup = previous?.cleanup || [];
    const root = previous?.root || temp(t,cleanup);
    const db = new Database(path.join(root,'qa.db'));
    if (!db.userExists('alice')) {
        for (const username of ['alice','bob','eve']) db.registerUser({
            username,displayName:username,email:username,passwordHash:'test'
        });
    }
    const app = express();
    app.use((req,res,next) => {
        req.session = {user:req.headers.login ? {username:req.headers.login} : null};
        next();
    });
    const events = [];
    install(app,db,{to:room=>({emit:(name,data)=>events.push({room,name,data})})},
        (req,res,next)=>next(),root);
    const server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    async function stop() {
        if (!server.listening) return;
        await new Promise(resolve => server.close(resolve));
        db.close();
    }
    cleanup.push(stop);
    async function request(login,key,method='GET',body) {
        const headers = {login,'content-type':'application/octet-stream','x-avatar-crop':JSON.stringify(crop)};
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/avatars/${key}`,{method,headers,body});
        const bytes = Buffer.from(await res.arrayBuffer());
        return {status:res.status,id:res.ok && method !== 'GET' ? JSON.parse(bytes).id : null,bytes};
    }
    return {db,root,events,request,stop,cleanup};
}

test('avatar survives restart and failed thumbnail write',async t => {
    const first = await fixture(t);
    const img = await picture().png().toBuffer();
    const {id} = await first.request('alice','alice','PUT',img);
    assert.ok(id);
    await first.stop();
    const {root,request} = await fixture(t,first);
    const link = `alice/${id}/full`;
    assert.equal((await request('bob',link)).status,200);
    const thumbs = path.join(root,'thumbnails');
    fs.renameSync(thumbs,thumbs+'-backup');
    fs.writeFileSync(thumbs,'blocked');
    const errors = t.mock.method(console,'error',()=>{});
    assert.equal((await request('alice','alice','PUT',img)).status,500);
    assert.equal(errors.mock.callCount(),1);
    assert.deepEqual(fs.readdirSync(path.join(root,'users')),[`${id}.webp`]);
    assert.equal((await request('bob',link)).status,200);
});

test('only owner writes; replacement, failure and deletion keep database and files consistent',async t => {
    const {root,request,events} = await fixture(t);
    const img = await picture().png().toBuffer();
    assert.equal((await request('bob','alice','PUT',img)).status,403);
    assert.equal((await request('alice','alice','PUT',Buffer.alloc(5242881))).status,413);
    const first = await request('alice','alice','PUT',img);
    assert.equal(first.status,200);
    assert.equal(events[0].room,'avatar:alice');
    const link = `alice/${first.id}/small`;
    assert.equal((await request('',link)).status,401);
    assert.equal((await request('alice','alice','PUT',Buffer.from('bad'))).status,422);
    assert.equal((await request('bob',link)).status,200);
    const next = await request('alice','alice','PUT',img);
    assert.notEqual(first.id,next.id);
    assert.equal((await request('bob',link)).status,404);
    assert.equal((await request('alice','alice','DELETE')).status,200);
    for (const sub of ['users','thumbnails']) assert.deepEqual(fs.readdirSync(path.join(root,sub)),[]);
});

test('group image requires membership to read and edit permission to change',async t => {
    const {db,request,events} = await fixture(t);
    const {name} = db.groupAction('alice',{action:'create',label:'Group',users:['bob']});
    const img = await picture().webp().toBuffer();
    assert.equal((await request('bob',name,'PUT',img)).status,403);
    db.groupAction('alice',{name,action:'promote',target:'bob',rights:['edit']});
    const result = await request('bob',name,'PUT',img);
    assert.equal(result.status,200);
    assert.equal(events[0].room,`chat:${name}`);
    const link = `${name}/${result.id}/full`;
    assert.equal((await request('eve',link)).status,404);
    assert.equal((await request('bob',link)).status,200);
    db.groupAction('bob',{name,action:'leave'});
    assert.equal((await request('bob',link)).status,404);
    assert.equal((await request('bob',name,'DELETE')).status,403);
    assert.equal((await request('alice',name,'DELETE')).status,200);
});
