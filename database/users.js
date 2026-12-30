const DEFAULT_TAG = 'Все чаты';
const normalize = s => String(s).trim().toLowerCase();

function registerUser({ displayName, username, email, passwordHash }) {
    try {
        return this.write(() => {
            const { lastInsertRowid: userId } = this.db.prepare(
                'INSERT INTO users(display_name,username,email,password_hash) VALUES (?,?,?,?)'
            ).run(displayName, normalize(username), normalize(email), passwordHash);
            this.addTag(userId, DEFAULT_TAG);
            return { userId };
        });
    } catch (err) {
        if (err.errcode !== 2067) throw err;
        throw Object.assign(new Error('Пользователь с таким логином или email уже существует'), { expose: true });
    }
}

function getRecommendations({ exclude, query, limit }) {
    const q = normalize(query).slice(0, 64);
    return this.db.prepare(`SELECT display_name, username FROM users WHERE is_active=1
        AND username NOT IN (SELECT value FROM json_each(?))
        AND (instr(lower(username),?) OR instr(fold(display_name),?))
        ORDER BY last_login DESC, created_at DESC LIMIT ?`)
        .all(JSON.stringify(exclude), q, q, Math.min(50, limit));
}

module.exports = {
    DEFAULT_TAG, registerUser, getRecommendations,
    getTheme(id) {
        return this.db.prepare('SELECT theme FROM users WHERE id=?').get(id)?.theme ?? 'dark';
    },
    setTheme(id, theme) {
        if (!['dark', 'light', 'glass', 'alien'].includes(theme)) return false;
        return this.db.prepare('UPDATE users SET theme=? WHERE id=? AND is_active=1').run(theme, id).changes === 1;
    },
    findUserByLoginOrEmail(login) {
        const key = normalize(login);
        return this.db.prepare('SELECT * FROM users WHERE (username=? OR email=?) AND is_active=1').get(key,key);
    },
    updateLastLogin(id) {
        this.db.prepare('UPDATE users SET last_login=CURRENT_TIMESTAMP WHERE id=?').run(id);
    },
    getUserInfo(login) {
        return this.db.prepare(`SELECT id,display_name,username,email,created_at,last_login,is_active,bio,revision,session_version
            FROM users WHERE username=?`).get(normalize(login));
    },
    publicProfile(login) {
        return this.db.prepare(`SELECT username,display_name AS name,created_at AS created,bio
            FROM users WHERE username=? AND is_active=1`).get(normalize(login));
    },
    userExists(login) { return !!this.publicProfile(login); },
    checkEmail(email) {
        return !!this.db.prepare('SELECT 1 FROM users WHERE email=?').get(normalize(email));
    },
    addTag(id, name) {
        this.db.prepare('INSERT INTO tags(user_id,name) VALUES (?,?) ON CONFLICT DO NOTHING').run(id,name);
        return this.db.prepare('SELECT id FROM tags WHERE user_id=? AND name=?').get(id,name).id;
    },
    getTags(login) {
        return this.db.prepare(`SELECT name FROM tags WHERE user_id=(SELECT id FROM users WHERE username=?)
            ORDER BY id`).all(login).map(t => t.name);
    },
};
