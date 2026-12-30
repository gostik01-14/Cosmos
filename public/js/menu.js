function logout() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/logout';
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = '_csrf';
    input.value = meta ? meta.content : '';
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
}

document.querySelectorAll('.modal-menu-item').forEach(item => {
    item.addEventListener('click', function(e) {
        e.preventDefault();
        const action = this.dataset.action;

        const actionMap = {
            'settings': () => { closeModal(); openSettings(); },
            'create-group': () => { closeModal(); groupUI.create(); },
            'profile': () => { closeModal();
                setTimeout(openProfile, 350); },
            'create-chat': () => { closeModal();
                setTimeout(openCreateChat, 350); },
            'logout': () => {
                showToast('Выход из системы...', 'logout');
                logout();
            },
        };

        const defaults = {
            'create-channel': 'Создание канала',
            'contacts': 'Контакты',
            'favorites': 'Избранное',
        };

        if (actionMap[action]) {
            actionMap[action]();
        } else if (defaults[action]) {
            showToast(`${defaults[action]} — в разработке`, 'info');
        } else {
            showToast(`Действие "${action}" — в разработке`, 'info');
        }
    });
});

// ------------------------------------------------------------
// 15. ИНИЦИАЛИЗАЦИЯ
// ------------------------------------------------------------
console.log('Cosmos Messenger запущен');
renderGroups();
socket.connect();
