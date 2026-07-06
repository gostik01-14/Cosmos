const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./chat.db');
const chat_db = require("./users_chats.js");

    db.run(`CREATE TABLE IF NOT EXISTS chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        messages TEXT
    )`);

    function create_chat(name) {
        var nameArr = name.split("&")
        nameArr.sort()

        var name1 = `${nameArr[0]}&${nameArr[1]}`
        var name2 = `${nameArr[1]}&${nameArr[0]}`

        db.get("SELECT * FROM chats WHERE name = ?", name1, (err, row) => {
            if (!row) {
                db.get("SELECT * FROM chats WHERE name = ?", name2, (err, row) => {
                    if (!row) {
                        var messages = '[]';
                        const stmt = db.prepare("INSERT INTO chats (name, messages) VALUES (?, ?)");
                        stmt.run(name, messages);
                        stmt.finalize();
                    } else {
                        return;
                    }
                });
            } else {
                return;
            }
        });
    };

    function send_message(name, message, author) {
        var obj_message = {
            author: author,
            message: message
        };
        db.get("SELECT * FROM chats WHERE name = ?", [name], (err, row) => {
            if (err) {
                return console.error(err.message);
            }

            if (row) {
                var messages = JSON.parse(row.messages);
                messages.push(obj_message);
                var ready_messages = JSON.stringify(messages);
                const insert = db.prepare("UPDATE chats SET messages = ? WHERE name = ?");
                insert.run(ready_messages, name);
                insert.finalize();
            }
        });
    };

    // function allChat(name, callback) {
    //     var global_chat = null
    //     db.get("SELECT * FROM chats WHERE name = ?", [name], (err, row) => {
    //         if (err) {
    //             return console.error(err.message);
    //             return callback(err, null);
    //         }
    //         if (row) {
    //             var chat = JSON.parse(row.messages);
    //             callback(null, chat);
    //         }
    //     });
    // }

    function allDB(username, callback) {
        chat_db.getChats(username, (err, rows) => {
            if (err) {
                console.error(err.message);
                return callback(err, null);
            }

            // Если массив пуст, можно сразу вернуть пустой результат
            if (!rows || rows.length === 0) {
                return callback(null, []);
            }

            // Создаём строку плейсхолдеров: "?, ?, ..."
            const placeholders = rows.map(() => '?').join(',');
            const sql = `SELECT * FROM chats WHERE name IN (${placeholders})`;

            const ready_rows = rows.map((obj) => obj.name)
            console.log(ready_rows)

            const displayRows = rows.map((obj) => obj.display_name)
            console.log(ready_rows)

            // Передаём весь массив rows как параметры (они подставятся по порядку)
            db.all(sql, ready_rows, (err, result) => {
                if (err) {
                    console.error(err.message);
                    return callback(err, null);
                }
                var newResult = result;
                for (var i = 0; i < displayRows.length; i++) {
                    newResult[i].display_name = displayRows[i];
                }
                console.log(newResult)
                callback(null, newResult);
            });
        });
}

    function delete_chat(name) {
        db.get("SELECT * FROM chats WHERE name = ?", name, (err, row) => {
            if (!row) {
                return;
            } else {
                const del = db.prepare("DELETE FROM chats WHERE name = ?");
                del.run(name);
                del.finalize();
            }
        });
    }

    module.exports = {
        create_chat,
        send_message,
        allDB,
        delete_chat
    }