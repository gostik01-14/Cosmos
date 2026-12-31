require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const flash = require('connect-flash');
const bcrypt = require('bcrypt');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');

const Database = require('./database');

const app = express();
const server = http.createServer(app);
// pingInterval/pingTimeout: обрыв соединения (закрыли ноутбук, пропал интернет) замечаем за ~15 секунд,
// а не за 45 (значения по умолчанию), поэтому статус «В сети» быстрее становится актуальным.
const io = new Server(server, { pingInterval: 10000, pingTimeout: 5000 });

const db = new Database();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// ---------- Секрет сессии из окружения ----------
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
    if (isProd) throw new Error('SESSION_SECRET не задан (см. .env.example)');
    SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    console.warn('SESSION_SECRET не задан: используется временный (сессии сбросятся при перезапуске)');
}

// ---------- Настройка Express ----------
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// CSP выключена, т.к. в шаблонах inline-скрипты и стили. Включите после выноса их в отдельные файлы.
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Сессии и Flash ----------
const sessionMiddleware = session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 3600000, // 1 час
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd, // в production нужен HTTPS (за прокси - TRUST_PROXY=1)
    },
});
app.use(sessionMiddleware);
app.use((req,res,next)=>{
    if (req.session.user && !db.validSession(req.session.user)) delete req.session.user;
    next();
});
app.use(flash());

// ---------- CSRF ----------
app.use((req, res, next) => {
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    res.locals.csrfToken = req.session.csrfToken;

    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

    const sent = String((req.body && req.body._csrf) || req.get('x-csrf-token') || '');
    const a = Buffer.from(sent);
    const b = Buffer.from(req.session.csrfToken);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(403).send('Неверный или отсутствующий CSRF-токен. Обновите страницу и повторите.');
    }
    next();
});

// ---------- Middleware для шаблонов ----------
app.use((req, res, next) => {
    res.locals.success_msg = req.flash('success_msg');
    res.locals.error_msg = req.flash('error_msg');
    res.locals.errors = req.flash('errors');
    res.locals.formData = req.flash('formData')[0] || {};
    res.locals.user = req.session.user || null;
    next();
});

// ---------- Rate limit ----------
const tooMany = (msg) => (req, res) => {
    req.flash('error_msg', msg);
    res.redirect(req.path);
};
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: tooMany('Слишком много попыток входа. Попробуйте через 15 минут'),
});
const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: tooMany('Слишком много регистраций с вашего адреса. Попробуйте позже'),
});
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

// ---------- Проверка авторизации ----------
const isAuthenticated = (req, res, next) => {
    if (req.session.user) return next();
    req.flash('error_msg', 'Пожалуйста, войдите в систему');
    res.redirect('/login');
};

// ---------- Socket.IO ----------
const avatars = require('./avatars').install(app,db,io,rateLimit({windowMs:60000,limit:20}));
// Защита от подключения со стороннего сайта
io.use((socket, next) => {
    const origin = socket.handshake.headers.origin;
    if (origin) {
        try {
            if (new URL(origin).host !== socket.handshake.headers.host) return next(new Error('bad origin'));
        } catch {
            return next(new Error('bad origin'));
        }
    }
    next();
});
io.use((socket, next) => sessionMiddleware(socket.request, {}, next));

// ---------- Присутствие (кто сейчас в сети) ----------
// Пользователь «в сети», пока у него есть хотя бы одно подключённое сокет-соединение (вкладка/устройство).
const presence = new Map(); // username -> Set(socket.id)

const isOnline = (username) => presence.has(username);

// true, если это первое соединение пользователя (он только что появился в сети)
function markOnline(username, socketId) {
    let set = presence.get(username);
    const first = !set;
    if (!set) presence.set(username, (set = new Set()));
    set.add(socketId);
    return first;
}

// true, если это было последнее соединение (пользователь вышел из сети)
function markOffline(username, socketId) {
    const set = presence.get(username);
    if (!set) return false;
    set.delete(socketId);
    if (set.size > 0) return false;
    presence.delete(username);
    return true;
}

const otherOf = (chatName, me) => db.participants(chatName).find((p) => p !== me);

// Сообщает собеседникам, что статус пользователя изменился.
// Берём актуальное состояние в момент отправки, поэтому быстрое «вышел - зашёл» (обновление страницы)
// не оставляет у собеседников неверный статус.
async function broadcastPresence(username) {
    try {
        const chats = db.getChats(username);
        const peers = new Set(chats.map((c) => otherOf(c.name, username)).filter(Boolean));
        const payload = { username, online: isOnline(username) };
        const rooms = [...peers].map(p => `user:${p}`);
        io.to([...rooms, `watch:${username}`]).emit('presence', payload);
    } catch (e) {
        console.error('broadcastPresence:', e);
    }
}

function makeLimiter(max, windowMs) {
    let hits = [];
    return () => {
        const now = Date.now();
        hits = hits.filter((t) => now - t < windowMs);
        if (hits.length >= max) return false;
        hits.push(now);
        return true;
    };
}

// Обёртка событий: перед КАЖДЫМ событием заново читает сессию из хранилища.
// Если пользователь вышел или сессия истекла - сокет отключается.
function guarded(socket, allow, handler) {
    return (...args) => {
        if (!allow()) {
            const ack = args.at(-1);
            if (typeof ack === 'function') ack(null);
            return;
        }
        socket.request.session.reload((err) => {
            const user = !err && socket.request.session && socket.request.session.user;
            if (!db.validSession(user)) {
                socket.disconnect(true);
                return;
            }
            const me = String(user.username).toLowerCase();
            Promise.resolve().then(() => handler(me, ...args)).catch((e) => console.error('Ошибка обработчика сокета:', e));
        });
    };
}

// Отправляет сокету свежие данные профиля из БД
async function sendProfile(socket, user) {
    try {
        const row = await db.getUserInfo(user);
        if (!row || !row.is_active) {
            socket.disconnect(true);
            return;
        }
        socket.emit('profile_data', { ...toProfileData(row), status: 'online' });
    } catch (e) {
        console.error('sendProfile:', e);
    }
}

function loadChats(socket,me) {
    const chats=db.getChatsForUser(me);
    for (const room of socket.rooms) if (room.startsWith('chat:')) socket.leave(room);
    for (const chat of chats) socket.join(`chat:${chat.name}`);
    const online=chats.map(c=>otherOf(c.name,me)).filter(p=>p && isOnline(p));
    socket.emit('loadData',{chats,username:me,online});
    socket.emit('folders',db.folders(socket.request.session.user.id));
}

function refreshContacts(user) {
    const peers=db.db.prepare(`SELECT DISTINCT u.username FROM chat_members m JOIN users u ON u.id=m.user_id
        WHERE m.active=1 AND m.chat_id IN (SELECT chat_id FROM chat_members WHERE user_id=?)`).all(user.id);
    for (const {username} of peers) for (const socket of localSockets(`user:${username}`)) loadChats(socket,username);
    io.to(`watch:${user.username}`).emit('profile_changed',user.username);
}
app.post('/api/account',rateLimit({windowMs:60000,limit:10}),require('./account')(db,validateInput,(user,action,logout,identityChanged)=>{
    const room=`user:${user.username}`;
    if (logout) io.in(room).disconnectSockets(true);
    else for (const socket of localSockets(room)) sendProfile(socket,user.username);
    if (action==='profile' && !identityChanged) io.to(`watch:${user.username}`).emit('profile_changed',user.username);
    else if (action==='profile' || action==='delete') {
        if (logout) io.to(`avatar:${user.username}`).emit('avatar_changed',{key:user.username,id:null});
        refreshContacts(user);
    }
}));
function expireAccounts() {
    for (const user of db.expireAccounts()) {
        void avatars.remove(user.username,user.avatar);
        io.to(`avatar:${user.username}`).emit('avatar_changed',{key:user.username,id:null});
        refreshContacts(user);
    }
}
expireAccounts();
setInterval(expireAccounts,60000).unref();

function* localSockets(room) {
    for (const id of io.sockets.adapter.rooms.get(room) || []) {
        const socket=io.sockets.sockets.get(id);
        if (socket) yield socket;
    }
}
function deliver(name,m) {
    const room=`chat:${name}`;
    if (name.includes('&')) {
        const restored=db.db.prepare(`UPDATE chat_members SET hidden=0 WHERE hidden=1
            AND chat_id=(SELECT id FROM chats WHERE name=?) RETURNING user_id`).all(name);
        for (const {user_id} of restored) {
            const {username}=db.db.prepare('SELECT username FROM users WHERE id=?').get(user_id);
            for (const s of localSockets(`user:${username}`)) loadChats(s,username);
        }
    }
    if (!m.reply) return io.to(room).emit('message',{...m,chat:name});
    for (const s of localSockets(room)) {
        const user=s.request.session.user;
        const member=db.membership(name,user.username);
        if (member) s.emit('message',{...db.messageById(member.chat_id,m.id,user.id),chat:name});
    }
}

io.on('connection', (socket) => {
    const sessUser = socket.request.session && socket.request.session.user;
    if (!db.validSession(sessUser)) {
        socket.disconnect(true);
        return;
    }
    const me = String(sessUser.username).toLowerCase();
    const allow = makeLimiter(30, 10000); // не больше 30 событий за 10 секунд на сокет

    // Личная комната пользователя и комната сессии (для принудительного отключения при выходе)
    socket.join([`user:${me}`, `session:${socket.request.sessionID}`]);
    socket.emit('theme_changed', db.getTheme(sessUser.id));
    socket.on('folder_action', guarded(socket, allow, (user,input,ack)=>{
        if (typeof ack !== 'function') return;
        try {
            const data=db.changeFolder(sessUser.id,input);
            io.to(`user:${user}`).emit('folders',data);
            ack({});
        } catch (err) {
            if (!err.expose) console.error('folder_action:',err);
            ack({error:err.expose ? err.message : 'Не удалось сохранить папки'});
        }
    }));
    socket.on('set_theme', guarded(socket, allow, (user, theme, ack) => {
        if (typeof ack !== 'function') return;
        if (!db.setTheme(sessUser.id, theme)) return ack(false);
        io.to(`user:${user}`).emit('theme_changed', theme);
        ack(true);
    }));

    // Присутствие: первое соединение пользователя - он появился в сети
    if (markOnline(me, socket.id)) broadcastPresence(me);

    const allowRead = makeLimiter(90, 10000);
    socket.on('avatar_watch', guarded(socket, allowRead, (_,keys,ack) => avatars.watch(socket,keys,ack)));
    socket.on('group_search', guarded(socket, allowRead, (user, request, ack) => {
        if (typeof ack !== 'function' || typeof request?.query !== 'string') return;
        let exclude = [user];
        if (request.name) {
            if (typeof request.name !== 'string' || !db.isParticipant(request.name,user)) return ack(null);
            const group = db.groupInfo(request.name);
            if (!group) return ack(null);
            exclude = group.members.map(m => m.login);
        }
        ack(db.getRecommendations({exclude,query:request.query,limit:30}));
    }));

    socket.on('group_action', guarded(socket, allow, (user, input, ack) => {
        if (typeof ack !== 'function' || typeof input?.action !== 'string') return;
        try {
            const result = db.groupAction(user,input);
            const {name,id,removed,deleted} = result;
            const room = `chat:${name}`;
            if (deleted) {
                void avatars.remove(name,result.avatar);
                io.to(room).emit('chat_deleted',id);
                io.in(room).socketsLeave(room);
            } else {
                if (removed) {
                    io.in(`user:${removed}`).socketsLeave(room);
                    io.to(`user:${removed}`).emit('chat_deleted',id);
                }
                if (['create','add'].includes(input.action)) {
                    io.in(result.group.members.map(m => `user:${m.login}`)).socketsJoin(room);
                }
                for (const s of localSockets(room)) s.emit('group_update',{
                    ...result,preview:db.preview(id,s.request.session.user.id)
                });
            }
            ack({id,name});
        } catch (err) {
            if (!err.expose) console.error('group_action:',err);
            ack({error:err.expose ? err.message : 'Не удалось изменить группу'});
        }
    }));
    socket.on('history', guarded(socket, allowRead, (user, request, ack) => {
        if (typeof ack === 'function') ack(db.history(user, request));
    }));

    // Only one open profile per tab. Socket.IO drops subscriptions on disconnect.
    socket.on('peer_profile', guarded(socket, allowRead, (user, login, ack) => {
        if (socket.data.watching) socket.leave(`watch:${socket.data.watching}`);
        socket.data.watching = null;
        if (typeof ack !== 'function') return;
        const profile = typeof login === 'string' && login !== user && db.publicProfile(login);
        if (!profile) return ack(null);
        socket.data.watching = profile.username;
        socket.join(`watch:${profile.username}`);
        ack({ ...profile, online: isOnline(profile.username) });
    }));

    // --- Сообщение: автор берётся из сессии, рассылка только участникам чата ---
    socket.on(
        'message',
        guarded(socket, allow, async (user, msg, chatName, replyTo,chatId) => {
            if (typeof msg !== 'string' || typeof chatName !== 'string') return;
            if (chatId!=null && db.membership(chatName,user)?.chat_id!==chatId) return;
            const text = msg.trim();
            if (!text || text.length > 4000) return;
            // id сообщения, на которое отвечают (необязательно)
            const replyToId = typeof replyTo === 'string' && replyTo.length <= 64 ? replyTo : null;

            const saved = db.sendMessage(chatName, text, user, Date.now(), replyToId);
            if (!saved) return;

            deliver(chatName,saved);
        })
    );

    // --- Проверка логина ---
    socket.on(
        'check_login',
        guarded(socket, allow, async (user, login) => {
            try {
                const exists = db.userExists(login);
                if (exists) socket.emit('check_login_success', true);
                else socket.emit('check_login_failed', 'Не найден человек с таким логином');
            } catch (e) {
                console.error(e);
                socket.emit('check_login_failed', 'Ошибка сервера');
            }
        })
    );

    // --- Пересылка: обе стороны - чаты, где пользователь участник; сообщения уходят по порядку ---
    socket.on(
        'forward',
        guarded(socket, allow, async (user, obj) => {
            const fail = (m) => socket.emit('forward_error', m);
            try {
                if (!obj || typeof obj.from !== 'string' || typeof obj.to !== 'string' || !Array.isArray(obj.ids)) return;
                if (!db.isParticipant(obj.from, user) || !db.isParticipant(obj.to, user) ||
                    (obj.targetId!=null && db.membership(obj.to,user)?.chat_id!==obj.targetId)) {
                    return fail('Нет доступа к чату');
                }
                if (obj.ids.length > 50) return fail('За один раз можно переслать до 50 сообщений');
                const ids = [...new Set(obj.ids.filter((i) => typeof i === 'string' && i.length <= 64))];
                if (!ids.length) return;

                const saved = db.forwardMessages(obj.from, obj.to, ids, user, obj.members);
                if (saved === null) return fail('Состав группы изменился. Проверьте получателей и повторите пересылку.');
                if (!saved.length) return fail('Не удалось переслать: сообщения не найдены');

                socket.emit('forwarded', { from:obj.from, count:saved.length });
                for (const m of saved) {
                    deliver(obj.to,m);
                }
            } catch (e) {
                console.error('forward:', e);
                fail('Не удалось переслать');
            }
        })
    );

    // --- Рекомендации для окна «Новый чат»: реальные пользователи из БД ---
    socket.on(
        'get_recommendations',
        guarded(socket, allow, async (user, query) => {
            try {
                const q = typeof query === 'string' ? query.trim().slice(0, 64) : '';
                // не показываем себя и тех, с кем чат уже есть
                const mine = db.getChats(user);
                const exclude = [user, ...mine.map((c) => otherOf(c.name, user)).filter(Boolean)];

                const rows = await db.getRecommendations({ exclude, query: q, limit: 20 });
                socket.emit('recommendations', {
                    query: q,
                    users: rows.map((r) => ({
                        name: r.display_name,
                        login: String(r.username).toLowerCase(),
                        online: isOnline(String(r.username).toLowerCase()),
                    })),
                });
            } catch (e) {
                console.error('get_recommendations:', e);
                socket.emit('recommendations', { query: '', users: [], error: true });
            }
        })
    );

    // --- Создание чата: участник "я" берётся из сессии, клиент присылает только логин собеседника ---
    socket.on(
        'create_chat',
        guarded(socket, allow, async (user, obj, ack) => {
            const fail = (m) => {
                socket.emit('chat_creation_error', m);
                if (typeof ack === 'function') ack(false);
            };
            try {
                const target = String((obj && obj.login) || '').trim().toLowerCase();
                if (!/^[a-z0-9_]{3,}$/.test(target)) return fail('Некорректный логин');
                if (target === user) return fail('Нельзя создать чат с самим собой');
                if (!db.userExists(target)) return fail('Не найден человек с таким логином');

                const chat = db.createChat(user, target);
                if (!chat) return fail('Такой чат уже существует');

                const room = `chat:${chat.name}`;
                io.in(`user:${user}`).socketsJoin(room);
                if (!chat.restored) io.in(`user:${target}`).socketsJoin(room);

                const base = {
                    id: chat.id,
                    name: chat.name,
                    messages: [],
                };
                io.to(`user:${user}`).emit('chat_created', {
                    ...base,
                    initiator: socket.id,
                    display_name: db.getUserInfo(target).display_name,
                    online: isOnline(target),
                });
                if (!chat.restored) io.to(`user:${target}`).emit('chat_created', {
                    ...base,
                    display_name: db.getUserInfo(user).display_name,
                    online: isOnline(user),
                });
                if (typeof ack === 'function') ack(true);
            } catch (e) {
                console.error('create_chat:', e);
                fail('Не удалось создать чат');
            }
        })
    );

    socket.on('message_action',guarded(socket,allow,(user,input,ack)=>{
        if (typeof ack!=='function' || typeof input?.name!=='string') return;
        if (db.membership(input.name,user)?.chat_id!==input.chatId) return ack(false);
        const {name,action}=input;
        const personal=`user:${user}`;
        if (action==='clear' || action==='forget') {
            const id=db.deleteChat(name,user,action==='forget');
            if (!id) return ack(false);
            if (action==='forget') {
                io.in(personal).socketsLeave(`chat:${name}`);
                io.to(personal).emit('chat_deleted',id);
            } else io.to(personal).emit('messages_changed',{name,action,preview:null});
        } else {
            const result=db.changeMessages(user,input);
            if (!result) return ack(false);
            for (const s of localSockets(action==='hide' ? personal : `chat:${name}`)) {
                const viewer=s.request.session.user.id;
                const message=action==='edit' && db.messageById(result.chat,result.ids[0],viewer);
                if (action==='edit' && !message) continue;
                s.emit('messages_changed',{name,action,ids:result.ids,message,preview:db.preview(result.chat,viewer)});
            }
        }
        ack(true);
    }));

    // --- Профиль в реальном времени: клиент периодически запрашивает свежие данные ---
    socket.on(
        'get_profile',
        guarded(socket, allow, (user) => sendProfile(socket, user))
    );

    socket.on('disconnect', () => {
        console.log(`Пользователь ${me} (${socket.id}) отключился`);
        // последнее соединение закрыто - пользователь вышел из сети
        if (markOffline(me, socket.id)) broadcastPresence(me);
    });

    // --- Первичная загрузка ---
    sendProfile(socket, me); // данные профиля для окна «Мой профиль» в чате
    loadChats(socket,me);
});

// ---------- Маршруты аутентификации ----------
app.get('/', (req, res) => {
    if (req.session.user) return res.redirect('/chat');
    res.render('register', { title: 'Регистрация - Neon UI' });
});

app.get('/register', (req, res) => {
    if (req.session.user) return res.redirect('/chat');
    res.render('register', { title: 'Регистрация - Neon UI' });
});

app.get('/landing', (req, res) => {
    if (req.session.user) return res.redirect('/chat');
    res.render('landing');
});

const str = (v) => (typeof v === 'string' ? v : '');

app.post('/register', registerLimiter, async (req, res) => {
    try {
        const displayName = str(req.body.displayName).trim();
        const login = str(req.body.login).trim().toLowerCase(); // регистр не важен
        const email = str(req.body.email).trim().toLowerCase();
        const password = str(req.body.password);
        req.flash('formData', { displayName, login, email });

        const errors = validateInput({ displayName, login, email, password });
        if (errors.length) {
            req.flash('errors', errors);
            req.flash('error_msg', 'Исправьте ошибки в форме');
            return res.redirect('/register');
        }

        const hash = await bcrypt.hash(password, 12);
        db.registerUser({ displayName, username: login, email, passwordHash: hash });

        req.flash('success_msg', 'Регистрация успешна! Теперь войдите.');
        res.redirect('/login');
    } catch (error) {
        console.error('Ошибка регистрации:', error);
        req.flash('error_msg', error.expose ? error.message : 'Внутренняя ошибка');
        res.redirect('/register');
    }
});

app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/chat');
    res.render('login', { title: 'Вход - Neon UI' });
});

app.post('/login', loginLimiter, async (req, res) => {
    try {
        const login = str(req.body.login).trim().toLowerCase();
        const password = str(req.body.password);
        req.flash('formData', { login });

        if (!login || !password) {
            req.flash('error_msg', 'Заполните все поля');
            return res.redirect('/login');
        }

        const user = db.db.prepare(`SELECT * FROM users WHERE (username=? OR email=?)
            AND (is_active=1 OR delete_at>?)`).get(login,login,Date.now());
        // Одно и то же сообщение для "нет пользователя" и "неверный пароль" - нельзя перебирать логины
        const match = user ? await bcrypt.compare(password, user.password_hash) : false;
        if (!match || db.getUserInfo(user.username)?.revision!==user.revision) {
            req.flash('error_msg', 'Неверный логин или пароль');
            return res.redirect('/login');
        }

        if (user.delete_at) {
            if (req.body.restore!=='yes' || !db.restoreAccount(user)) {
                req.flash('error_msg',`Удаление запланировано на ${new Date(user.delete_at).toLocaleString('ru-RU')}. Для отмены отметьте восстановление и войдите повторно.`);
                return res.redirect('/login');
            }
            io.to(`avatar:${user.username}`).emit('avatar_changed',{key:user.username,id:user.avatar});
            refreshContacts(user);
        }
        await db.updateLastLogin(user.id);

        // Новая сессия после входа (защита от session fixation)
        await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
        req.session.user = {
            id: user.id,
            version:user.session_version,
            displayName: user.display_name,
            username: String(user.username).toLowerCase(),
            email: user.email,
        };
        req.flash('success_msg', `Добро пожаловать, ${user.display_name}!`);
        await new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));
        res.redirect('/chat');
    } catch (error) {
        console.error('Ошибка входа:', error);
        req.flash('error_msg', 'Ошибка входа');
        res.redirect('/login');
    }
});

// Выход: уничтожает сессию И разрывает все сокеты этой сессии
function doLogout(req, res) {
    const sid = req.sessionID;
    req.session.destroy(() => {
        io.in(`session:${sid}`).disconnectSockets(true);
        res.clearCookie('connect.sid');
        res.redirect('/login');
    });
}
app.post('/logout', doLogout);
app.get('/logout', doLogout); // оставлено для совместимости со старыми ссылками; лучше перейти на POST

// ---------- Защищённые страницы ----------

// Данные профиля для шаблона и сокета (всегда свежие, из БД)
const toProfileData = (row) => ({
    bio:row.bio, revision:row.revision,
    id: row.id,
    displayName: row.display_name,
    username: String(row.username).toLowerCase(),
    email: row.email,
    created: row.created_at,
});

app.get('/chat', isAuthenticated, (req, res) => {
    const user = req.session.user;
    res.render('new_version', { title: 'Чат', user, theme: db.getTheme(user.id) });
});

// API проверки для формы регистрации: открыто, но с лимитом запросов
app.get('/api/check-username/:username', apiLimiter, async (req, res) => {
    const user = await db.getUserInfo(req.params.username);
    res.json({ available: !user });
});
app.get('/api/check-email/:email', apiLimiter, async (req, res) => {
    const exists = await db.checkEmail(req.params.email);
    res.json({ available: !exists });
});

// ---------- Валидация ----------
function validateInput({ displayName, login, email, password },checkPassword=true) {
    const errors = [];
    if (!displayName || displayName.length < 2) errors.push('Имя должно содержать минимум 2 символа');
    if (displayName && displayName.length > 50) errors.push('Имя не длиннее 50 символов');
    if (!login || login.length < 3) errors.push('Логин должен содержать минимум 3 символа');
    else if (login.length > 32) errors.push('Логин не длиннее 32 символов');
    else if (!/^[a-z0-9_]+$/.test(login)) errors.push('Логин только буквы, цифры, _');
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Некорректный email');
    if (!checkPassword) return errors;
    if (!password || password.length < 8) errors.push('Пароль минимум 8 символов');
    else {
        if (password.length > 72) errors.push('Пароль не длиннее 72 символов');
        if (!/[A-Z]/.test(password)) errors.push('Нужна заглавная буква');
        if (!/[a-z]/.test(password)) errors.push('Нужна строчная буква');
        if (!/[0-9]/.test(password)) errors.push('Нужна цифра');
    }
    return errors;
}

// ---------- Обработка ошибок ----------
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).render('error', { title: 'Ошибка', message: 'Внутренняя ошибка' });
});

// ---------- Запуск ----------
server.listen(PORT, () => {
    console.log(`Сервер запущен на http://localhost:${PORT}`);
});

// ---------- Graceful shutdown ----------
process.on('SIGINT', () => {
    console.log('\nЗавершение...');
    db.close();
    process.exit(0);
});
