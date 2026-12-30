const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const sharp = require('sharp');
const policy = require('./public/js/group-policy');

async function encode(input, crop) {
    const image = sharp(input, { limitInputPixels: 25000000, failOn: 'warning' });
    const meta = await image.metadata();
    if (!['jpeg','png','webp'].includes(meta.format) || (meta.pages || 1) !== 1)
        throw new Error('Unsupported image');
    const { width, height } = meta.autoOrient;
    const { x, y, size } = crop;
    // Offsets are fractions of each axis; zoom is relative to the shorter edge.
    const span = size * Math.min(width,height);
    if (![x,y,size].every(Number.isFinite) || x < 0 || y < 0 || size < .2 ||
        x + span/width > 1.000001 || y + span/height > 1.000001) throw new Error('Invalid crop');
    const side = Math.max(1, Math.round(span));
    const left = Math.min(width - side, Math.round(x * width));
    const top = Math.min(height - side, Math.round(y * height));
    const full = await image.autoOrient().extract({left,top,width:side,height:side})
        .resize(512,512).webp({quality:85}).toBuffer();
    const small = await sharp(full).resize(128,128).webp().toBuffer();
    return [full, small];
}

function install(app, db, io, limiter, root = path.resolve(__dirname, process.env.COSMOS_UPLOADS || 'uploads','avatars')) {
    const sql = db.db;
    const user = sql.prepare('SELECT avatar FROM users WHERE username=? AND is_active=1');
    const group = sql.prepare('SELECT avatar FROM chats WHERE name=? AND group_name IS NOT NULL');
    const files = (key,id) => [key.startsWith('group:') ? 'groups' : 'users','thumbnails']
        .map(dir => path.join(root,dir,`${id}.webp`));
    async function remove(key,id) {
        if (!id || !/^[a-f0-9-]{36}$/.test(id)) return;
        await Promise.all(files(key,id).map(file => fs.rm(file,{force:true})
            .catch(err => console.error('Ошибка очистки аватара:',err))));
    }
    function access(login,key,write) {
        if (!user.get(login)) return;
        if (!key.startsWith('group:')) return !write || login === key ? user.get(key) : undefined;
        if (!db.isParticipant(key,login)) return;
        if (write) {
            const actor = db.groupInfo(key)?.members.find(m => m.login === login);
            if (!actor || !policy.can(actor,'edit')) return;
        }
        return group.get(key);
    }
    const router = express.Router();
    app.use('/api/avatars',router);
    router.use((req,res,next) => {
        if (!req.session.user) return res.sendStatus(401);
        req.login = req.session.user.username.toLowerCase();
        next();
    });
    router.get('/:key/:id/:size',(req,res) => {
        const {key,id,size} = req.params;
        if (!['full','small'].includes(size) || !/^[a-f0-9-]{36}$/.test(id) ||
            access(req.login,key,false)?.avatar !== id) return res.sendStatus(404);
        res.set('Cache-Control','private, no-cache');
        res.sendFile(files(key,id)[Number(size === 'small')], {cacheControl:false}, err => {
            if (err && !res.headersSent) res.sendStatus(404);
        });
    });
    async function change(req,res) {
        const {key} = req.params;
        const before = access(req.login,key,true);
        if (!before) return res.sendStatus(403);
        const id = req.method === 'DELETE' ? null : randomUUID();
        try {
            if (id) {
                if (!Buffer.isBuffer(req.body)) return res.sendStatus(415);
                let buffers;
                try {
                    buffers = await encode(req.body,JSON.parse(req.get('x-avatar-crop')));
                } catch { return res.sendStatus(422); }
                for (const [i,file] of files(key,id).entries()) {
                    await fs.mkdir(path.dirname(file),{recursive:true});
                    await fs.writeFile(file,buffers[i],{flag:'wx'});
                }
            }
            // Permissions and current photo may have changed during image processing.
            const saved = db.write(() => {
                if (access(req.login,key,true)?.avatar !== before.avatar) return false;
                const query = key.startsWith('group:') ? 'UPDATE chats SET avatar=? WHERE name=?'
                    : 'UPDATE users SET avatar=? WHERE username=?';
                return sql.prepare(query).run(id,key).changes;
            });
            if (!saved) {
                await remove(key,id);
                return res.sendStatus(409);
            }
        } catch (err) {
            await remove(key,id);
            console.error('Ошибка сохранения аватара:',err);
            return res.sendStatus(500);
        }
        const room = key.startsWith('group:') ? `chat:${key}` : `avatar:${key}`;
        io.to(room).emit('avatar_changed',{key,id});
        await remove(key,before.avatar);
        res.json({id});
    }
    router.put('/:key',limiter,express.raw({type:'application/octet-stream',limit:'5mb',inflate:false}),change);
    router.delete('/:key',limiter,change);
    router.use((err,req,res,next) => res.sendStatus(err.status || 500));
    return {
        remove,
        watch(socket,keys,ack) {
            if (!Array.isArray(keys) || keys.length > 200 || typeof ack !== 'function') return;
            const rows = [];
            for (const key of keys) {
                if (typeof key !== 'string' || key.length > 128) continue;
                const row = user.get(key);
                if (row) socket.join(`avatar:${key.toLowerCase()}`);
                rows.push([key,row?.avatar || null]);
            }
            ack(rows);
        }
    };
}
module.exports = {install,encode};
