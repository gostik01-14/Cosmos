const { open, transaction } = require('./connection');

class Database {
    constructor(file) {
        this.db = open(file);
        this.db.function('fold', text => text.toLowerCase());
    }
    write(fn) { return transaction(this.db,fn); }
    close() { this.db.close(); }
}
Object.assign(Database.prototype, require('./users'), require('./chats'), require('./messages'), require('./groups'), require('./accounts'), require('./folders'));
module.exports = Database;
