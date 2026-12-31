function escapeHtml(str) {
    if (str == null) return '';
    return String(str).replace(/[&<>"']/g, (m) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
}

function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('').toUpperCase();
}

function getChat(id) {
    return state.chats.find(c => c.id === id);
}

function getLastMessage(chat) {
    if (chat && 'preview' in chat) return chat.preview;
    if (!chat || !chat.messages || chat.messages.length === 0) return null;
    return chat.messages[chat.messages.length - 1];
}

// Логин собеседника в личном чате (имя чата: "login1&login2")
function peerLogin(chat) {
    if (chat?.group) return '';
    return String((chat && chat.name) || '').split('&').find(p => p && p !== state.currentUser) || '';
}

function isPeerOnline(chat) {
    return state.online.has(peerLogin(chat));
}

// Как подписать автора в ответе: себя - «Вы», собеседника - его имя в чате
function authorLabel(chat, author) {
    if (author?.startsWith('deleted-')) return 'Удалённый аккаунт';
    if (chat?.group && author !== state.currentUser) return chat.group.members.find(m => m.login === author)?.name || author;
    return author === state.currentUser ? 'Вы' : ((chat && chat.display_name) || author || '');
}

function updateHeaderStatus() {
    const chat = getChat(state.currentChatId);
    const avatar = $('.chat-header-avatar');
    avatar.classList.toggle('group-avatar',!!chat?.group);
    if (!chat?.group) avatars.bind(avatar,peerLogin(chat),chat?.display_name);
    dom.chatHeaderStatus.querySelector('.status-dot').hidden = !!chat?.group;
    if (chat?.group) {
        groupUI.avatar(avatar,chat);
        dom.chatHeaderStatusText.textContent = `Участников: ${chat.group.members.length}`;
        return;
    }
    const online = !!chat && isPeerOnline(chat);
    dom.chatHeaderStatus.classList.toggle('offline', !online);
    dom.chatHeaderStatusText.textContent = online ? 'В сети' : 'Не в сети';
}

let toastTimer = null;

// SVG-иконка из спрайта (partials/icons)
function icon(name) {
    return '<svg class="i" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
}

function windowHeader(title, close, back) {
    const header = document.createElement('header');
    header.className = 'window-header';
    const control = (label, symbol, action) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'profile-close';
        button.setAttribute('aria-label', label);
        button.innerHTML = icon(symbol);
        button.onclick = action;
        return button;
    };
    if (back) header.append(control('Назад', 'chevron-left', back));
    header.append(title, control('Закрыть', 'close', close));
    return header;
}

function showToast(text, iconName = 'check-circle') {
    dom.toastText.textContent = text;
    dom.toast.querySelector('.toast-icon').innerHTML = icon(iconName);
    dom.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        dom.toast.classList.remove('show');
    }, 3000);
}

// ------------------------------------------------------------
// 5. РЕНДЕРИНГ ГРУПП (ТЕГОВ)
// ------------------------------------------------------------
