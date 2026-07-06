const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('C:/Users/User/Desktop/Cosmos/MAIN/users_chats.db');

// Не забываем про запятую между tags и chats
db.run(`CREATE TABLE IF NOT EXISTS privat_chats (
    username TEXT NOT NULL,
    tags TEXT,
    chats TEXT
)`);

function getChats(username, callback) {
    // Используем db.get – ожидаем одну строку
    db.get("SELECT * FROM privat_chats WHERE username = ?", username, (err, row) => {
        if (err) {
            console.error(err.message);
            return callback(err, null);
        }

        // Если запись не найдена – row === undefined
        if (!row) {
            return callback(null, []);
        }

        // Парсим JSON из поля chats
        let chatsArray;
        try {
            chatsArray = JSON.parse(row.chats);
        } catch (parseErr) {
            console.error('Ошибка парсинга JSON в поле chats:', parseErr.message);
            return callback(parseErr, null);
        }

        if (chatsArray == null) {
            callback(null, []);
        } else {
             // Извлекаем имена чатов (предполагаем, что каждый элемент – объект с полем name)
            const sortedNames = chatsArray.map((chat) => {
                return {
                    name: chat.name,
                    display_name: chat.display_name
                }
            });
            callback(null, sortedNames);
        }
    });
};

function addUser(username) {
    const insert = db.prepare("INSERT INTO privat_chats (username, tags, chats) VALUES (?, ?, ?)");
    insert.run(username, '[]', '[]');
    insert.finalize();
}

function check_login(login, callback) {
    db.get("SELECT * FROM privat_chats WHERE username = ?", login, (err, row) => {
        if (err) {
            console.error(err.message);
            return callback(err, null);
        }

        if (!row) {
            return callback(null, { type: false, error: "Не найден человек с таким логином"});
        } else {
            return callback(null, { type: true, error: null});
        }
    });
}

function add_chat_to_users(name, users) {
    getChats(users[0], (err, row) => {
        var is_here = null

        var nameArr = name.split("&")
        nameArr.sort()

        var name1 = `${nameArr[0]}&${nameArr[1]}`
        var name2 = `${nameArr[1]}&${nameArr[0]}`

        for (var i = 0; i < row.length; i++) {
            if (row[i].name == name1 || row[i].name == name2) {
                is_here = true;
            }
        }

        if (is_here) {
            return;
        } else {
            getChats(users[1], (err, row) => {
                var is_here = null

                var nameArr = name.split("&")
                nameArr.sort()

                var name1 = `${nameArr[0]}&${nameArr[1]}`
                var name2 = `${nameArr[1]}&${nameArr[0]}`

                for (var i = 0; i < row.length; i++) {
                    if (row[i].name == name1 || row[i].name == name2) {
                        is_here = true;
                    }
                }

                if (is_here) {
                    return;
                } else {
                    db.get("SELECT * FROM privat_chats WHERE username = ?", users[0], (err, row) => {
                        if (err) {
                            return console.error(err.message);
                        }

                        if (row) {
                            var obj_chat = {
                                "name": name,
                                "tag": [
                                    "none"
                                ],
                                "display_name": users[1]
                            }
                            var chats = JSON.parse(row.chats);
                            chats.push(obj_chat);
                            var ready_chats = JSON.stringify(chats);
                            const insert = db.prepare("UPDATE privat_chats SET chats = ? WHERE username = ?");
                            insert.run(ready_chats, users[0]);
                            insert.finalize();
                        }
                    });

                    db.get("SELECT * FROM privat_chats WHERE username = ?", users[1], (err, row) => {
                        if (err) {
                            return console.error(err.message);
                        }

                        if (row) {
                            var obj_chat = {
                                "name": name,
                                "tag": [
                                    "none"
                                ],
                                "display_name": users[0]
                            }
                            var chats = JSON.parse(row.chats);
                            chats.push(obj_chat);
                            var ready_chats = JSON.stringify(chats);
                            const insert = db.prepare("UPDATE privat_chats SET chats = ? WHERE username = ?");
                            insert.run(ready_chats, users[1]);
                            insert.finalize();
                        }
                    });
                }
            })
        }
    })
}

function delete_chat_from_users(name, users) {
    getChats(users[0], (err, row) => {
        var is_here = null

        for (var i = 0; i < row.length; i++) {
            if (row[i].name == name) {
                is_here = true;
            }
        }

        if (is_here) {
            getChats(users[1], (err, row) => {
                var is_here = null

                for (var i = 0; i < row.length; i++) {
                    if (row[i].name == name) {
                        is_here = true;
                    }
                }

                if (is_here) {
                    db.get("SELECT * FROM privat_chats WHERE username = ?", users[0], (err, row) => {
                        if (err) {
                            return console.error(err.message);
                        }

                        if (row) {
                            var chats = JSON.parse(row.chats);
                            for (var i = 0; i < chats.length; i++) {
                                if (chats[i].name == name) {
                                    chats = chats.filter(item => item !== chats[i]);
                                    var ready_chats = JSON.stringify(chats);
                                    const insert = db.prepare("UPDATE privat_chats SET chats = ? WHERE username = ?");
                                    insert.run(ready_chats, users[0]);
                                    insert.finalize();
                                }
                            }
                        }
                    });

                    db.get("SELECT * FROM privat_chats WHERE username = ?", users[1], (err, row) => {
                        if (err) {
                            return console.error(err.message);
                        }

                        if (row) {
                            var chats = JSON.parse(row.chats);
                            for (var i = 0; i < chats.length; i++) {
                                if (chats[i].name == name) {
                                    chats = chats.filter(item => item !== chats[i]);
                                    var ready_chats = JSON.stringify(chats);
                                    const insert = db.prepare("UPDATE privat_chats SET chats = ? WHERE username = ?");
                                    insert.run(ready_chats, users[1]);
                                    insert.finalize();
                                }
                            }
                        }
                    });
                } else {
                    return;
                }
            })
        } else {
            return;
        }
    })
}

module.exports = { 
    getChats,
    addUser,
    check_login,
    add_chat_to_users,
    delete_chat_from_users
};