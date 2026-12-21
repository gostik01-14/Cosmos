require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const flash = require('connect-flash');
const bcrypt = require('bcrypt');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const path = require('path');

const Database = require('./database.js');
const chatsDb = require('./db.js');
const usersChats = require('./users_chats.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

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
        if (!allow()) return;
        socket.request.session.reload((err) => {
            const user = !err && socket.request.session && socket.request.session.user;
            if (!user) {
                socket.disconnect(true);
                return;
            }
            const me = String(user.username).toLowerCase();
            Promise.resolve(handler(me, ...args)).catch((e) => console.error('Ошибка обработчика сокета:', e));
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

io.on('connection', (socket) => {
    const sessUser = socket.request.session && socket.request.session.user;
    if (!sessUser) {
        socket.disconnect(true);
        return;
    }
    const me = String(sessUser.username).toLowerCase();
    const allow = makeLimiter(30, 10000); // не больше 30 событий за 10 секунд на сокет

    // Личная комната пользователя и комната сессии (для принудительного отключения при выходе)
    socket.join([`user:${me}`, `session:${socket.request.sessionID}`]);

    // --- Сообщение: автор берётся из сессии, рассылка только участникам чата ---
    socket.on(
        'message',
        guarded(socket, allow, async (user, msg, chatName) => {
            if (typeof msg !== 'string' || typeof chatName !== 'string') return;
            const text = msg.trim();
            if (!text || text.length > 4000) return;
            if (!usersChats.isParticipant(chatName, user)) return;

            const ts = Date.now();
            const ok = await chatsDb.sendMessage(chatName, text, user, ts);
            if (!ok) return;

            io.to(`chat:${chatName}`).emit('message', { chat: chatName, text, author: user, ts });
        })
    );

    // --- Проверка логина ---
    socket.on(
        'check_login',
        guarded(socket, allow, async (user, login) => {
            try {
                const exists = await usersChats.userExists(login);
                if (exists) socket.emit('check_login_success', true);
                else socket.emit('check_login_failed', 'Не найден человек с таким логином');
            } catch (e) {
                console.error(e);
                socket.emit('check_login_failed', 'Ошибка сервера');
            }
        })
    );

    // --- Создание чата: участник "я" берётся из сессии, клиент присылает только логин собеседника ---
    socket.on(
        'create_chat',
        guarded(socket, allow, async (user, obj) => {
            const fail = (m) => socket.emit('chat_creation_error', m);
            try {
                const target = String((obj && obj.login) || '').trim().toLowerCase();
                if (!/^[a-z0-9_]{3,}$/.test(target)) return fail('Некорректный логин');
                if (target === user) return fail('Нельзя создать чат с самим собой');
                if (!(await usersChats.userExists(target))) return fail('Не найден человек с таким логином');

                const chat = await chatsDb.createChat(user, target);
                const added = await usersChats.addChatToUsers(chat.name, [user, target]);
                if (!added) return fail('Такой чат уже существует');

                const room = `chat:${chat.name}`;
                io.in(`user:${user}`).socketsJoin(room);
                io.in(`user:${target}`).socketsJoin(room);

                const base = {
                    id: chat.id,
                    name: chat.name,
                    messages: chat.messages || '[]',
                    tags: [usersChats.DEFAULT_TAG],
                    by: user,
                };
                io.to(`user:${user}`).emit('chat_created', { ...base, display_name: target });
                io.to(`user:${target}`).emit('chat_created', { ...base, display_name: user });
            } catch (e) {
                console.error('create_chat:', e);
                fail('Не удалось создать чат');
            }
        })
    );

    // --- Удаление чата: только участник ---
    socket.on(
        'delete_chat',
        guarded(socket, allow, async (user, obj) => {
            const name = typeof obj === 'string' ? obj : obj && obj.name;
            if (typeof name !== 'string' || !usersChats.isParticipant(name, user)) return;

            const id = await chatsDb.deleteChat(name);
            await usersChats.deleteChatFromUsers(name, usersChats.participants(name));

            const room = `chat:${name}`;
            if (id != null) io.in(room).emit('chat_deleted', id);
            io.in(room).socketsLeave(room);
        })
    );

    // --- Профиль в реальном времени: клиент периодически запрашивает свежие данные ---
    socket.on(
        'get_profile',
        guarded(socket, allow, (user) => sendProfile(socket, user))
    );

    socket.on('disconnect', () => {
        console.log(`Пользователь ${me} (${socket.id}) отключился`);
    });

    // --- Первичная загрузка (странице профиля чаты не нужны) ---
    if (socket.handshake.query && socket.handshake.query.page === 'profile') return;
    sendProfile(socket, me); // данные профиля для окна «Мой профиль» в чате
    (async () => {
        try {
            const [chats, tags] = await Promise.all([chatsDb.getChatsForUser(me), usersChats.getTags(me)]);
            chats.forEach((c) => socket.join(`chat:${c.name}`));
            socket.emit('loadData', { chats, username: me });
            socket.emit('loadTags', { tags });
        } catch (e) {
            console.error('Ошибка загрузки данных чата:', e);
        }
    })();
});

// ---------- Маршруты аутентификации ----------
app.get('/', (req, res) => {
    if (req.session.user) return res.redirect('/profile');
    res.render('register', { title: 'Регистрация - Neon UI' });
});

app.get('/register', (req, res) => {
    if (req.session.user) return res.redirect('/profile');
    res.render('register', { title: 'Регистрация - Neon UI' });
});

app.get("/landing", (req, res) => {
    res.render('landing')
})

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
        const result = await db.registerUser({ displayName, username: login, email, passwordHash: hash });

        // Две базы без общей транзакции: при сбое второй записи откатываем первую
        try {
            await usersChats.addUser(login);
        } catch (e) {
            await db.deleteUser(result.userId).catch(() => {});
            throw e;
        }

        req.flash('success_msg', 'Регистрация успешна! Теперь войдите.');
        res.redirect('/login');
    } catch (error) {
        console.error('Ошибка регистрации:', error);
        req.flash('error_msg', error.expose ? error.message : 'Внутренняя ошибка');
        res.redirect('/register');
    }
});

app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/profile');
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

        const user = await db.findUserByLoginOrEmail(login);
        // Одно и то же сообщение для "нет пользователя" и "неверный пароль" - нельзя перебирать логины
        const match = user ? await bcrypt.compare(password, user.password_hash) : false;
        if (!match) {
            req.flash('error_msg', 'Неверный логин или пароль');
            return res.redirect('/login');
        }

        await db.updateLastLogin(user.id);
        await usersChats.addUser(user.username); // идемпотентно: чинит рассинхрон баз

        // Новая сессия после входа (защита от session fixation)
        await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
        req.session.user = {
            id: user.id,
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
    id: row.id,
    displayName: row.display_name,
    username: String(row.username).toLowerCase(),
    email: row.email,
});

app.get('/profile', isAuthenticated, async (req, res, next) => {
    try {
        const row = await db.getUserInfo(req.session.user.username);
        if (!row || !row.is_active) return doLogout(req, res);
        res.render('profile', { title: 'Профиль', user: toProfileData(row) });
    } catch (e) {
        next(e);
    }
});

app.get('/chat', isAuthenticated, (req, res) => {
    res.render('new_version', { title: 'Чат', user: req.session.user });
});

// Список пользователей без email
app.get('/users', isAuthenticated, async (req, res) => {
    try {
        const users = await db.getPublicUsers();
        res.render('users', { title: 'Пользователи', users });
    } catch {
        req.flash('error_msg', 'Ошибка загрузки пользователей');
        res.redirect('/profile');
    }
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
function validateInput({ displayName, login, email, password }) {
    const errors = [];
    if (!displayName || displayName.length < 2) errors.push('Имя должно содержать минимум 2 символа');
    if (displayName && displayName.length > 50) errors.push('Имя не длиннее 50 символов');
    if (!login || login.length < 3) errors.push('Логин должен содержать минимум 3 символа');
    else if (login.length > 32) errors.push('Логин не длиннее 32 символов');
    else if (!/^[a-z0-9_]+$/.test(login)) errors.push('Логин только буквы, цифры, _');
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Некорректный email');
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