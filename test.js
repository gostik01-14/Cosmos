const chat_db = require("./users_chats.js");

chat_db.getChats("gostik", (err, row) => {
    console.log(row)
})