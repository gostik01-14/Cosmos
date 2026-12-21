const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// Ошибка, текст которой можно безопасно показать пользователю
function exposed(message) {
    const e = new Error(message);
    e.expose = true;
    return e;
}

class Database {
    constructor() {
        this.db = new sqlite3.Database(
            process.env.USERS_DB || path.join(__dirname, 'users.db'),
            (err) => {
                if (err) console.error('Ошибка подключения к БД:', err.message);
                else console.log('Подключение к SQLite установлено');
            }
        );
        this.init();
    }

    init() {
        this.db.serialize(() => {
            this.db.run(`
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    display_name TEXT NOT NULL,
                    username TEXT UNIQUE NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    last_login DATETIME,
                    is_active BOOLEAN DEFAULT 1
                )
            `);
            this.db.run('CREATE INDEX IF NOT EXISTS idx_username ON users(username)');
            this.db.run('CREATE INDEX IF NOT EXISTS idx_email ON users(email)');
            // Регистронезависимая уникальность (Ivan и ivan - один человек).
            // Если в старой базе уже есть такие дубли, индекс не создастся - увидите сообщение в консоли.
            this.db.run(
                'CREATE UNIQUE INDEX IF NOT EXISTS idx_username_lower ON users(lower(username))',
                (e) => e && console.error('Не удалось создать idx_username_lower:', e.message)
            );
            this.db.run(
                'CREATE UNIQUE INDEX IF NOT EXISTS idx_email_lower ON users(lower(email))',
                (e) => e && console.error('Не удалось создать idx_email_lower:', e.message)
            );
        });
        console.log('База данных инициализирована');
    }

    // username и email должны прийти уже нормализованными, но на всякий случай приводим к нижнему регистру
    registerUser({ displayName, username, email, passwordHash }) {
        return new Promise((resolve, reject) => {
            const u = String(username).trim().toLowerCase();
            const e = String(email).trim().toLowerCase();

            this.db.get(
                'SELECT id FROM users WHERE lower(username) = ? OR lower(email) = ?',
                [u, e],
                (err, row) => {
                    if (err) return reject(new Error('Ошибка базы данных'));
                    if (row) return reject(exposed('Пользователь с таким логином или email уже существует'));

                    this.db.run(
                        `INSERT INTO users (display_name, username, email, password_hash)
                         VALUES (?, ?, ?, ?)`,
                        [displayName, u, e, passwordHash],
                        function (err) {
                            if (err) {
                                // Гонка двух одновременных регистраций ловится UNIQUE-индексом
                                if (err.code === 'SQLITE_CONSTRAINT') {
                                    return reject(exposed('Пользователь с таким логином или email уже существует'));
                                }
                                return reject(new Error('Ошибка при создании пользователя: ' + err.message));
                            }
                            resolve({ success: true, message: 'Регистрация успешна!', userId: this.lastID });
                        }
                    );
                }
            );
        });
    }

    // Нужен для отката регистрации, если не удалось создать запись в users_chats.db
    deleteUser(id) {
        return new Promise((resolve, reject) => {
            this.db.run('DELETE FROM users WHERE id = ?', [id], (err) => (err ? reject(err) : resolve()));
        });
    }

    // ИСПРАВЛЕНО: скобки вокруг OR, иначе is_active проверялся только для email.
    // Поиск без учёта регистра.
    findUserByLoginOrEmail(login) {
        const l = String(login).trim().toLowerCase();
        return new Promise((resolve, reject) => {
            this.db.get(
                `SELECT * FROM users
                 WHERE (lower(username) = ? OR lower(email) = ?) AND is_active = 1`,
                [l, l],
                (err, row) => (err ? reject(err) : resolve(row))
            );
        });
    }

    findUserById(id) {
        return new Promise((resolve, reject) => {
            this.db.get(
                `SELECT id, display_name, username, email, created_at, last_login, is_active
                 FROM users WHERE id = ?`,
                [id],
                (err, row) => (err ? reject(err) : resolve(row))
            );
        });
    }

    updateLastLogin(userId) {
        return new Promise((resolve, reject) => {
            this.db.run(
                'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?',
                [userId],
                (err) => (err ? reject(err) : resolve())
            );
        });
    }

    getUserInfo(username) {
        return new Promise((resolve, reject) => {
            this.db.get(
                `SELECT id, display_name, username, email, created_at, last_login, is_active
                 FROM users WHERE lower(username) = ?`,
                [String(username).trim().toLowerCase()],
                (err, row) => (err ? reject(err) : resolve(row))
            );
        });
    }

    checkEmail(email) {
        return new Promise((resolve, reject) => {
            this.db.get(
                'SELECT id FROM users WHERE lower(email) = ?',
                [String(email).trim().toLowerCase()],
                (err, row) => (err ? reject(err) : resolve(!!row))
            );
        });
    }

    // ИСПРАВЛЕНО: публичный список БЕЗ email и служебных полей
    getPublicUsers() {
        return new Promise((resolve, reject) => {
            this.db.all(
                `SELECT id, display_name, username, created_at
                 FROM users WHERE is_active = 1 ORDER BY created_at DESC`,
                [],
                (err, rows) => (err ? reject(err) : resolve(rows))
            );
        });
    }

    close() {
        this.db.close((err) => {
            if (err) console.error('Ошибка при закрытии БД:', err.message);
            else console.log('Соединение с БД закрыто');
        });
    }
}

module.exports = Database;