const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const flash = require('connect-flash');
const bcrypt = require('bcrypt');
const path = require('path');
const Database = require('./database.js'); // ваш класс для работы с БД
const chat_db = require("./db.js");
const users_chats_db = require("./users_chats.js");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const db = new Database();
const PORT = process.env.PORT || 3000;

// ---------- Настройка Express ----------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Сессии и Flash ----------
const sessionMiddleware = session({
    secret: 'your-secret-key-change-in-production',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 3600000 } // 1 час
});
app.use(sessionMiddleware);
app.use(flash());

// ---------- Middleware для шаблонов ----------
app.use((req, res, next) => {
    res.locals.success_msg = req.flash('success_msg');
    res.locals.error_msg = req.flash('error_msg');
    res.locals.errors = req.flash('errors');
    res.locals.formData = req.flash('formData')[0] || {};
    res.locals.user = req.session.user || null;
    next();
});

// ---------- Проверка авторизации ----------
const isAuthenticated = (req, res, next) => {
    if (req.session.user) return next();
    req.flash('error_msg', 'Пожалуйста, войдите в систему');
    res.redirect('/login');
};

// ---------- Socket.IO с поддержкой сессий ----------
// Используем ту же сессию для сокетов (чтобы знать, кто отправил сообщение)
io.use((socket, next) => {
    sessionMiddleware(socket.request, {}, next);
});

io.on('connection', (socket) => {
    // Получаем данные пользователя из сессии
    const session = socket.request.session;
    const user = session && session.user ? session.user : null;

    // Если пользователь не авторизован – разрываем соединение
    if (!user) {
        socket.disconnect(true);
        return;
    }

    // Отправляем историю сообщений
    chat_db.allDB(user.username, (err, messages) => {
        if (err) {
            console.error('Ошибка загрузки сообщений:', err);
            return;
        }
        socket.emit('loadData', { chats: messages, username: user.username });
    });

    // Обработка нового сообщения
    socket.on('message', (msg, chatName) => {
        const sender = user.username;
        console.log(chatName)
        chat_db.send_message(chatName, msg, sender);
        io.emit('message', { text:msg, author:sender });
    });

    socket.on("check_login", (login) => {
        users_chats_db.check_login(login, (err, row) => {
            if (row.error != null) {
                socket.emit("check_login_failed", row.error);
            } else {
                socket.emit("check_login_success", row.type);
            };
        })
    });

    socket.on("create_chat", (obj) => {
        chat_db.create_chat(`${obj.users[0]}&${obj.users[1]}`)
        users_chats_db.add_chat_to_users(`${obj.users[0]}&${obj.users[1]}`, [obj.users[0], obj.users[1]]);
    })

    socket.on("delete_chat", (obj) => {
        chat_db.delete_chat(`${obj.users[0]}&${obj.users[1]}`)
        users_chats_db.delete_chat_from_users(`${obj.users[0]}&${obj.users[1]}`, [obj.users[0], obj.users[1]])
    })

    socket.on('disconnect', () => {
        console.log(`Пользователь ${user.displayName} (${socket.id}) отключился`);
    });
});

// ---------- Маршруты аутентификации ----------
app.get('/', (req, res) => {
    if (req.session.user) return res.redirect('/dashboard');
    res.render('register', { title: 'Регистрация - Neon UI' });
});

app.get('/register', (req, res) => {
    if (req.session.user) return res.redirect('/dashboard');
    res.render('register', { title: 'Регистрация - Neon UI' });
});

app.post('/register', async (req, res) => {
    try {
        const { displayName, login, email, password } = req.body;
        req.flash('formData', { displayName, login, email });

        const errors = validateInput({ displayName, login, email, password });
        if (errors.length) {
            req.flash('errors', errors);
            req.flash('error_msg', 'Исправьте ошибки в форме');
            return res.redirect('/register');
        }

        const hash = await bcrypt.hash(password, 12);
        const result = await db.registerUser({
            displayName,
            username: login,
            email,
            passwordHash: hash
        });

        users_chats_db.addUser(login);

        if (result.success) {
            req.flash('success_msg', 'Регистрация успешна! Теперь войдите.');
            res.redirect('/login');
        } else {
            req.flash('error_msg', result.message || 'Ошибка регистрации');
            res.redirect('/register');
        }
    } catch (error) {
        console.error('Ошибка регистрации:', error);
        req.flash('error_msg', 'Внутренняя ошибка');
        res.redirect('/register');
    }
});

app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/dashboard');
    res.render('login', { title: 'Вход - Neon UI' });
});

app.post('/login', async (req, res) => {
    try {
        const { login, password } = req.body;
        req.flash('formData', { login });

        if (!login || !password) {
            req.flash('error_msg', 'Заполните все поля');
            return res.redirect('/login');
        }

        const user = await db.findUserByLoginOrEmail(login);
        if (!user) {
            req.flash('error_msg', 'Пользователь не найден');
            return res.redirect('/login');
        }

        const match = await bcrypt.compare(password, user.password_hash);
        if (!match) {
            req.flash('error_msg', 'Неверный пароль');
            return res.redirect('/login');
        }

        await db.updateLastLogin(user.id);

        req.session.user = {
            id: user.id,
            displayName: user.display_name,
            username: user.username,
            email: user.email
        };

        req.flash('success_msg', `Добро пожаловать, ${user.display_name}!`);
        res.redirect('/chat');
    } catch (error) {
        console.error('Ошибка входа:', error);
        req.flash('error_msg', 'Ошибка входа');
        res.redirect('/login');
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

// ---------- Защищённые страницы ----------
app.get('/dashboard', isAuthenticated, (req, res) => {
    res.render('dashboard', { title: 'Личный кабинет', user: req.session.user });
});

app.get('/profile', isAuthenticated, (req, res) => {
    res.render('profile', { title: 'Профиль', user: req.session.user });
});

// ---------- СТРАНИЦА ЧАТА (защищена) ----------
app.get('/chat', isAuthenticated, (req, res) => {
    res.render('new_version', { title: 'Чат', user: req.session.user });
});

// ---------- Дополнительные маршруты (API, пользователи) ----------
app.get('/users', isAuthenticated, async (req, res) => {
    try {
        const users = await db.getAllUsers();
        res.render('users', { title: 'Пользователи', users });
    } catch {
        req.flash('error_msg', 'Ошибка загрузки пользователей');
        res.redirect('/dashboard');
    }
});

// API для проверки username/email (для AJAX)
app.get('/api/check-username/:username', async (req, res) => {
    const user = await db.getUserInfo(req.params.username);
    res.json({ available: !user });
});
app.get('/api/check-email/:email', async (req, res) => {
    const exists = await db.checkEmail(req.params.email);
    res.json({ available: !exists });
});

// ---------- Валидация ----------
function validateInput(data) {
    const errors = [];
    const { displayName, login, email, password } = data;

    if (!displayName || displayName.trim().length < 2)
        errors.push('Имя должно содержать минимум 2 символа');
    if (!login || login.trim().length < 3)
        errors.push('Логин должен содержать минимум 3 символа');
    else if (!/^[a-zA-Z0-9_]+$/.test(login))
        errors.push('Логин только буквы, цифры, _');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        errors.push('Некорректный email');
    if (!password || password.length < 8)
        errors.push('Пароль минимум 8 символов');
    else {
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