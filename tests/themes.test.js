const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const Database = require('../database');

test('themes are private to each account and accept only known values', t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const [a,b] = ['alice','bob'].map(username => db.registerUser({
        username, displayName: username, email: `${username}@example.test`, passwordHash: 'test'
    }).userId);
    for (const theme of ['dark','glass','alien','light']) {
        assert.ok(db.setTheme(a, theme));
        assert.equal(db.getTheme(a), theme);
        assert.equal(db.getTheme(b), 'dark');
    }
    for (const invalid of ['other', null, ['dark'], {theme:'dark'}])
        assert.equal(db.setTheme(a, invalid), false);
    assert.equal(db.getTheme(a), 'light');
});

test('v4 users start dark, snapshot is created once and choice survives restart', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-themes-'));
    t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
    const file = path.join(dir,'test.db');
    const old = new DatabaseSync(file);
    for (const migration of ['../database/schema','../migrations/groups','../migrations/avatars','../migrations/information'])
        old.exec(require(migration));
    old.exec("INSERT INTO users(username,display_name,email,password_hash) VALUES ('alice','Alice','a','test')");
    old.close();
    const db = new Database(file);
    try {
        assert.equal(db.getTheme(1),'dark');
        assert.ok(db.setTheme(1,'alien'));
    } finally { db.close(); }
    const reopened = new Database(file);
    try {
        assert.equal(reopened.getTheme(1),'alien');
        assert.equal(fs.readdirSync(dir).filter(name => name.includes('.v4-')).length,1);
    } finally { reopened.close(); }
});
