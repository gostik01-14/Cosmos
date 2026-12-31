const peerDialog = $('#peerDialog');
const startPeer = $('#peerStart');
const peerNote = $('#peerNotice');
const existingPeerChat = login => state.chats.find(chat => peerLogin(chat) === login);

function peerStatus(online) {
    $('#peerPresence').classList.toggle('online', online === true);
    $('#peerPresence').textContent = online == null ? '' : online ? '● В сети' : 'Не в сети';
}

function openPeer(login) {
    if (!login || login === state.currentUser) return;
    peerDialog.dataset.login = login;
    $('#peerBio').textContent='';
    $('#peerBio').parentElement.hidden=true;
    $('#peerName').textContent = 'Загрузка…';
    avatars.bind($('#peerAvatar'),'','','view');
    $('#peerLogin').textContent = '—';
    $('#peerLogin').disabled = true;
    $('#peerDate').textContent = '—';
    peerNote.textContent = '';
    peerStatus(null);
    startPeer.disabled = true;
    if (!peerDialog.open) peerDialog.showModal();
    socket.timeout(6000).emit('peer_profile', login, (err, data) => {
        if (!peerDialog.open || peerDialog.dataset.login !== login) return;
        if (err || !data) {
            $('#peerName').textContent = 'Профиль недоступен';
            return;
        }
        $('#peerName').textContent = data.name;
        $('#peerBio').textContent=data.bio || '';
        $('#peerBio').parentElement.hidden=!data.bio?.trim();
        avatars.bind($('#peerAvatar'),data.username,data.name || data.username,'view');
        $('#peerLogin').textContent = '@' + data.username;
        $('#peerLogin').disabled = false;
        peerStatus(data.online);
        $('#peerDate').textContent = registrationDate(data.created);
        startPeer.disabled = false;
        startPeer.textContent = existingPeerChat(login) ? 'Перейти в чат' : 'Начать общение';
    });
}

dom.createChatUsers.addEventListener('click', e => openPeer(e.target.closest('[data-peer]')?.dataset.peer));
for (const el of document.querySelectorAll('.chat-header-avatar, .chat-header-info')) {
    el.tabIndex = 0;
    el.setAttribute('role','button');
    el.setAttribute('aria-label','Информация о чате');
    el.addEventListener('click', () => {
        const chat = getChat(state.currentChatId);
        if (chat?.group) groupUI.open(chat);
        else openPeer(peerLogin(chat));
    });
    el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
    });
}
$('#peerBack').onclick = $('#peerClose').onclick = () => peerDialog.close();
peerDialog.addEventListener('keydown', e => {
    if (e.key === 'Escape') e.stopPropagation();
});
peerDialog.addEventListener('close', () => {
    if (socket.connected) socket.emit('peer_profile',null);
});
$('#peerLogin').onclick = async () => {
    const ok = await copyText('@' + peerDialog.dataset.login);
    peerNote.textContent = ok ? 'Логин скопирован' : 'Не удалось скопировать логин';
};
startPeer.onclick = () => {
    const login = peerDialog.dataset.login;
    const chat = existingPeerChat(login);
    if (chat) {
        $('#groupDialog').close();
        peerDialog.close();
        closeCreateChat();
        selectChat(chat.id);
    } else if (!state.pending.has(login) && socket.connected) {
        startPeer.disabled = true;
        state.pending.add(login);
        socket.timeout(8000).emit('create_chat',{ login }, (err, ok) => {
            if (!err && ok !== null) return;
            state.pending.delete(login);
            if (peerDialog.open && peerDialog.dataset.login === login) {
                startPeer.disabled = false;
                peerNote.textContent = 'Не удалось подтвердить создание чата. Повторите попытку.';
            }
        });
    }
};
socket.on('presence', p => {
    if (peerDialog.open && peerDialog.dataset.login === p.username) peerStatus(p.online);
});
socket.on('chat_creation_error', error => {
    if (peerDialog.open) {
        startPeer.disabled = false;
        peerNote.textContent = error;
    }
});
socket.on('disconnect', () => {
    if (peerDialog.open) { startPeer.disabled = true; peerStatus(null); }
});
socket.on('loadData', () => {
    if (peerDialog.open) openPeer(peerDialog.dataset.login);
    if (dom.createChatOverlay.classList.contains('open')) requestRecommendations();
});
