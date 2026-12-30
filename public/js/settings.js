const settingsDialog = $('#settingsDialog');

function renderSettingsAccount() {
    const login = state.profile?.username || state.currentUser;
    const name = state.profile?.displayName || login || 'Космический странник';
    $('#settingsName').textContent = name;
    $('#settingsLogin').textContent = login ? '@' + login : '';
    $('#settingsAvatar').textContent = initials(name);
}

function showSettingsThemes(show) {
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
$('#settingsBack').onclick = () => showSettingsThemes(false);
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
    if ($('#settingsThemes').hidden) return;
    e.preventDefault();
    showSettingsThemes(false);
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
