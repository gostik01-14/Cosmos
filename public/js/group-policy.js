// Shared by the UI and the server. Only the server supplies authoritative members.
const groupPolicy = (() => {
    const labels = {
        add: 'Добавлять участников', kick: 'Исключать участников',
        kickAdmin: 'Исключать администраторов', edit: 'Изменять информацию группы',
        promote: 'Назначать администраторов', demote: 'Снимать администраторов',
        rights: 'Настраивать права участников', rightsAdmin: 'Настраивать права администраторов',
        title: 'Изменять звания участников', titleAdmin: 'Изменять звания администраторов',
        moderate: 'Удалять сообщения участников'
    };
    const defaults = ['add','kick','edit','title','moderate'];
    const roles = { owner:'Владелец', admin:'Администратор', member:'Участник' };
    const title = m => m.title ?? (m.role === 'member' ? '' : roles[m.role]);
    const has = (actor, key) => actor.role === 'owner' || actor.rights.includes(key);
    function can(actor, action, target) {
        if (!actor) return false;
        const owner = actor.role === 'owner';
        if (action === 'delete') return owner;
        if (action === 'leave') return !owner;
        if (action === 'edit' || action === 'add') return has(actor,action);
        if (!target) return false;
        const self = actor.login === target.login;
        const admin = target.role === 'admin';
        if (target.role === 'owner') return action === 'title' && self;
        if (self && action !== 'title') return false;
        if (action === 'transfer') return owner;
        if (action === 'moderate') return owner || (!admin && has(actor,'moderate'));
        if (admin && !target.rights.every(key => has(actor,key))) return false;
        if (action === 'promote') return !admin && has(actor,action);
        if (action === 'demote') return admin && has(actor,action);
        return ['rights','title','kick'].includes(action) && has(actor, action + (admin ? 'Admin' : ''));
    }
    return { labels, defaults, roles, title, has, can };
})();
if (typeof module !== 'undefined') module.exports = groupPolicy;
