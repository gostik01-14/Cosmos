function openCreateChat() {
    dom.createChatOverlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    dom.createChatSearch.value = '';
    state.recommendations = [];
    state.recoLoading = true;
    state.recoError = false;
    renderUserList();
    requestRecommendations();
    setTimeout(() => dom.createChatSearch.focus(), 150);
}

function closeCreateChat() {
    dom.createChatOverlay.classList.remove('open');
    document.body.style.overflow = '';
}

dom.createChatCloseBtn.addEventListener('click', closeCreateChat);
dom.createChatOverlay.addEventListener('click', function(e) {
    if (e.target === dom.createChatOverlay) closeCreateChat();
});
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && dom.createChatOverlay.classList.contains('open')) closeCreateChat();
});

dom.addChatBtn.addEventListener('click', () => {
    showToast('Добавить группу чатов — в разработке', 'info');
});

// ------------------------------------------------------------
// 13. ЛОГИКА СОЗДАНИЯ ЧАТА (рекомендации приходят из БД)
// ------------------------------------------------------------
const AVATAR_COLORS = ['#9271d0', '#6fe0c0', '#ff8a9e', '#f5b56b', '#b084d3', '#6ac8ff', '#ff7eb3', '#8cd4a0'];

// Цвет аватара зависит от логина, поэтому у одного человека он всегда одинаковый
function colorFor(login) {
    let h = 0;
    for (let i = 0; i < login.length; i++) h = (h * 31 + login.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function requestRecommendations() {
    if (socket.connected) socket.emit('get_recommendations', dom.createChatSearch.value.trim());
}

socket.on('recommendations', (data) => {
    if (!data) return;
    // ответ на устаревший запрос (пользователь уже ввёл другое) игнорируем
    if (String(data.query || '') !== dom.createChatSearch.value.trim().slice(0, 64)) return;
    state.recommendations = Array.isArray(data.users) ? data.users : [];
    state.recoLoading = false;
    state.recoError = !!data.error;
    renderUserList();
});

function renderUserList() {
    const container = dom.createChatUsers;
    const query = dom.createChatSearch.value.trim();
    const users = state.recommendations;

    if (users.length === 0) {
        let html;
        if (state.recoLoading) html = 'Загрузка…';
        else if (state.recoError) html = icon('error') + ' Не удалось загрузить пользователей';
        else if (query) html = icon('search') + ' Пользователей не найдено';
        else html = icon('person-add') + ' Пока некого порекомендовать';
        container.innerHTML = `<div class="create-chat-empty">${html}</div>`;
        return;
    }

    container.innerHTML = users.map(user => {
        const isAdded = state.pending.has(user.login);
        const color = colorFor(user.login);
        const name = user.name || user.login;
        return `
            <div class="create-chat-user-item">
            <button class="user-avatar peer-link" data-peer="${escapeHtml(user.login)}" aria-label="Профиль ${escapeHtml(name)}" style="background:${color}20; color:${color};">${escapeHtml(name.charAt(0).toUpperCase())}</button>
                <div class="user-info">
                <button class="user-name peer-link" data-peer="${escapeHtml(user.login)}">${escapeHtml(name)}</button>
                    <div class="user-login">${user.online ? '<span class="status-dot"></span>' : ''}@${escapeHtml(user.login)}</div>
                </div>
                <button class="user-add-btn ${isAdded ? 'added' : ''}" data-login="${escapeHtml(user.login)}">
                    ${isAdded ? icon('check') + ' Добавлен' : icon('plus') + ' Добавить'}
                </button>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.user-avatar').forEach((el,i) =>
        avatars.bind(el,users[i].login,users[i].name || users[i].login));
    container.querySelectorAll('.user-add-btn').forEach(btn => {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            const login = this.dataset.login;
            const user = state.recommendations.find(u => u.login === login);
            if (!user) return;
            const name = user.name || user.login;

            if (state.pending.has(login)) {
                showToast(`Пользователь ${name} уже добавлен`, 'info');
                return;
            }

            socket.emit('create_chat', { login });
            state.pending.add(login);
            this.classList.add('added');
            this.innerHTML = icon('check') + ' Добавлен';
            showToast(`Запрос на создание чата с ${name} отправлен`, 'person-add');
        });
    });
}

// Ручной ввод логина: проверку «есть ли такой пользователь» делает сервер
dom.createChatAddBtn.addEventListener('click', function() {
    const login = dom.createChatSearch.value.trim().replace(/^@/, '').toLowerCase();
    if (!login) {
        showToast('Введите логин пользователя', 'warning');
        return;
    }
    socket.emit('create_chat', { login });
    showToast(`Запрос на создание чата с "${login}" отправлен`, 'person-add');
    dom.createChatSearch.value = '';
    requestRecommendations();
});

dom.createChatSearch.addEventListener('keypress', function(e) {
    if (e.key === 'Enter') dom.createChatAddBtn.click();
});

// Поиск по базе: запрос уходит на сервер с небольшой задержкой после ввода
let recoTimer = null;
dom.createChatSearch.addEventListener('input', function() {
    clearTimeout(recoTimer);
    recoTimer = setTimeout(requestRecommendations, 250);
});

// ------------------------------------------------------------
// 14. ОБРАБОТЧИКИ КНОПОК БОКОВОГО МЕНЮ
// ------------------------------------------------------------
