const settingsDialog = $('#settingsDialog');

// Keep only the latest local choice while a save is in flight.
const themeButtons = [...document.querySelectorAll('#settingsThemes [data-choice]')];
let savedTheme = document.documentElement.dataset.theme;
let pendingTheme = null;
let savingTheme = false;

function displayTheme(theme) {
    const root = document.documentElement;
    if (root.dataset.theme === theme) return;
    const apply = () => {
        // A newer click or a failed save can supersede this frame.
        if (theme !== (pendingTheme ?? savedTheme)) return;
        root.dataset.theme = theme;
        for (const button of themeButtons)
            button.setAttribute('aria-pressed', String(button.dataset.choice === theme));
    };
    if (document.startViewTransition && !document.hidden &&
        matchMedia('(prefers-reduced-motion: no-preference)').matches) {
        // Rapid clicks can cancel the preceding animation before it starts.
        document.startViewTransition(apply).ready.catch(error => {
            if (error.name !== 'AbortError') console.warn('Анимация темы пропущена:', error);
        });
    } else apply();
}

function saveTheme() {
    if (savingTheme) return;
    const choice = pendingTheme;
    if (!socket.connected) {
        pendingTheme = null;
        displayTheme(savedTheme);
        $('#themeStatus').textContent = 'Нет связи. Повторите выбор после подключения.';
        return;
    }
    savingTheme = true;
    socket.timeout(5000).emit('set_theme', choice, (error, ok) => {
        savingTheme = false;
        if (pendingTheme !== choice) return saveTheme();
        pendingTheme = null;
        // The server broadcasts its authoritative value before acknowledging.
        if (savedTheme !== choice) displayTheme(savedTheme);
        $('#themeStatus').textContent = error || !ok ? 'Не удалось подтвердить выбор. Попробуйте ещё раз.' : '';
    });
}

socket.on('theme_changed', theme => {
    savedTheme = theme;
    if (!pendingTheme) {
        displayTheme(theme);
        $('#themeStatus').textContent = '';
    }
});
for (const button of themeButtons) {
    button.onclick = () => {
        pendingTheme = button.dataset.choice;
        displayTheme(pendingTheme);
        $('#themeStatus').textContent = 'Сохранение…';
        saveTheme();
    };
}

function renderSettingsAccount() {
    const login = state.profile?.username || state.currentUser;
    const name = state.profile?.displayName || login || 'Космический странник';
    $('#settingsName').textContent = name;
    $('#settingsLogin').textContent = login ? '@' + login : '';
    avatars.bind($('#settingsAvatar'),login,name);
}

function showSettingsThemes(show) {
    $('#folderPanel').hidden = true;
    $('#settingsTitle').textContent = show ? 'Кастомизация интерфейса' : 'Настройки';
    $('#settingsBack').hidden = !show;
    $('#settingsHome').hidden = show;
    $('#settingsThemes').hidden = !show;
    if (settingsDialog.open) $(show ? '#settingsBack' : '#settingsCustomize').focus();
}

function openSettings() {
    renderSettingsAccount();
    requestProfile();
    showSettingsThemes(false);
    settingsDialog.showModal();
}

$('#settingsCustomize').onclick = () => showSettingsThemes(true);
$('#settingsBack').onclick = () => {
    if (!$('#folderPanel').hidden) return folderUI.back();
    showSettingsThemes(false);
};
$('#settingsClose').onclick = () => settingsDialog.close();
$('#settingsProfile').onclick = () => {
    settingsDialog.close();
    openProfile();
    dom.profileCloseBtn.focus();
};
settingsDialog.addEventListener('keydown', e => {
    if (e.key === 'Escape') e.stopPropagation();
});
settingsDialog.addEventListener('cancel', e => {
    if (!$('#settingsHome').hidden) return;
    e.preventDefault();
    $('#settingsBack').click();
});
settingsDialog.addEventListener('click', e => {
    if (e.target !== settingsDialog) return;
    const rect = settingsDialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right ||
        e.clientY < rect.top || e.clientY > rect.bottom) settingsDialog.close();
});
settingsDialog.addEventListener('close', () => {
    if (!dom.profileOverlay.classList.contains('open')) dom.logoBtn.focus();
});
