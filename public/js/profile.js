function toggleMenu(e) {
    e.stopPropagation();
    const chat = getChat(state.currentChatId);
    if (chat?.group) return groupUI.open(chat);
    dom.menuDropdown.classList.toggle('active');
}

function closeMenu() {
    dom.menuDropdown.classList.remove('active');
}

dom.menuToggle.addEventListener('click', toggleMenu);

document.addEventListener('click', function(e) {
    const target = e.target;
    if (!dom.menuDropdown.contains(target) &&
        target !== dom.menuToggle &&
        !dom.menuToggle.contains(target)) {
        closeMenu();
    }
});

document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') closeMenu();
});

// Удаление чата
dom.deleteChatBtn.addEventListener('click', function() {
    const chat = getChat(state.currentChatId);
    if (!chat || chat.group) return;
    if (!confirm(`Удалить чат "${chat.display_name}"?`)) return;
    socket.emit('delete_chat', { name: chat.name });
    closeMenu();
});

// Боковое меню (логотип)
function openModal() {
    dom.modalOverlay.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function closeModal() {
    dom.modalOverlay.classList.remove('open');
    document.body.style.overflow = '';
}

dom.logoBtn.addEventListener('click', openModal);
dom.modalCloseBtn.addEventListener('click', closeModal);
dom.modalOverlay.addEventListener('click', function(e) {
    if (e.target === dom.modalOverlay) closeModal();
});
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && dom.modalOverlay.classList.contains('open')) closeModal();
});

// Профиль
function registrationDate(created) {
    if (!created) return '—';
    // SQLite возвращает CURRENT_TIMESTAMP в UTC без обозначения часового пояса.
    const iso = String(created).replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d+)?)$/, '$1T$2Z');
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('ru-RU', {dateStyle: 'long'});
}

function renderProfile(p) {
    state.profile = p;
    if (settingsDialog.open) renderSettingsAccount();
    const name = p.displayName || p.username || 'Космический странник';
    dom.modalUsername.textContent = name;
    dom.profileName.textContent = name;
    avatars.bind($('#profileAvatar'),p.username,name,'edit');
    avatars.bind($('.modal-avatar'),p.username,name);
    $('#profileDate').textContent = registrationDate(p.created);
    dom.profileUsername.textContent = p.username ? '@' + p.username : '—';
    dom.profileEmail.textContent = p.email || '—';
}

function setProfileStatus(online) {
    dom.profileStatusText.textContent = online ? 'В сети' : 'Не в сети';
    dom.profileStatusDot.style.background = online ? '' : '#8a8f98';
}

function requestProfile() {
    if (socket.connected) socket.emit('get_profile');
}

// Раз в 15 секунд обновляем данные, пока вкладка видна, и при возврате на вкладку
setInterval(() => { if (!document.hidden) requestProfile(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) requestProfile(); });

function openProfile() {
    requestProfile();
    dom.profileOverlay.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function closeProfile() {
    dom.profileOverlay.classList.remove('open');
    document.body.style.overflow = '';
}

dom.profileCloseBtn.addEventListener('click', closeProfile);
dom.profileOverlay.addEventListener('click', function(e) {
    if (e.target === dom.profileOverlay) closeProfile();
});
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && dom.profileOverlay.classList.contains('open')) closeProfile();
});

// Окно создания чата
