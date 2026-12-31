// ------------------------------------------------------------
// 11. СОБЫТИЯ СОКЕТА
// ------------------------------------------------------------

// Загрузка тегов
socket.on('loadTags', (data) => {
    if (data && data.tags && Array.isArray(data.tags)) {
        state.tags = data.tags;
    } else if (data && Array.isArray(data)) {
        // fallback: если сервер прислал просто массив
        state.tags = data;
    } else {
        state.tags = [];
    }
    renderGroups();
    renderChatList();
});

// Загрузка данных чатов
socket.on('loadData', (data) => {

    if (!data || !Array.isArray(data.chats)) {
        console.error('Некорректные данные loadData');
        dom.chatsList.innerHTML = '<div class="loading">' + icon('error') + ' Ошибка загрузки</div>';
        return;
    }

    state.currentUser = data.username || 'Космический странник';
    state.online = new Set(Array.isArray(data.online) ? data.online : []);
    clearReply();
    clearSelection();
    // пока не пришли полные данные профиля (profile_data), показываем хотя бы логин
    if (!state.profile) renderProfile({ displayName: state.currentUser, username: state.currentUser });

    state.chats = data.chats.map(item => ({
        id: item.id,
        group: item.group,
        name: item.name || '',
        display_name: item.display_name || 'Чат',
        preview: item.messages.at(-1),
        messages: [],
        tags: item.tags || [],
    }));
    for (const chatId of state.drafts.keys()) {
        if (!getChat(chatId)) state.drafts.delete(chatId);
    }

    console.log(`Загружено ${state.chats.length} чатов`);

    // Создаём радиокнопки для мобильной навигации
    dom.chatRadiosContainer.innerHTML = '';
    state.chats.forEach(chat => {
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'chat';
        radio.id = `chat-${chat.id}`;
        dom.chatRadiosContainer.appendChild(radio);
    });

    // Если теги ещё не пришли, извлекаем из чатов
    if (state.tags.length === 0) {
        const set = new Set();
        state.chats.forEach(c => {
            if (c.tags) c.tags.forEach(t => set.add(t));
        });
        state.tags = Array.from(set);
        renderGroups();
    }

    if (state.currentChatId != null && !getChat(state.currentChatId)) {
        clearUnavailableChat();
        renderChatList();
    } else if (state.chats.length > 0) {
        const first = getChat(state.currentChatId)?.id ?? state.chats[0].id;
        const radio = document.getElementById(`chat-${first}`);
        if (radio) radio.checked = true;
        setCurrentChat(first);
        renderChatList();
        loadHistory(getChat(first));
    } else {
        setCurrentChat(null);
        document.body.classList.remove('chat-open');
        pageStatus.hidden = true;
        dom.chatsList.innerHTML = '<div class="loading">' + icon('chat-empty') + ' Нет чатов</div>';
        dom.messagesContainer.innerHTML = '<div class="loading">Нет чатов</div>';
        document.getElementById('chatArea').classList.add('is-empty');
    }
});

// Получение нового сообщения
socket.on('message', (msg) => {
    const chat = state.chats.find(c => c.name === msg.chat);
    if (!chat) return;
    chat.preview = msg;
    if (chat.id === state.currentChatId) {
        if (chat.newer && msg.author === state.currentUser) loadHistory(chat);
        else if (!chat.newer && !chat.messages.some(m => m.id === msg.id)) {
            const box = dom.messagesContainer;
            const top = box.scrollTop;
            const reading = box.scrollHeight - top - box.clientHeight > 80;
            chat.messages.push(msg);
            renderMessages(chat.id);
            setTimelineScroll(reading && msg.author !== state.currentUser ? top : box.scrollHeight);
        }
    }
    renderChatList();
});

// Сервер разорвал соединение (выход / истекшая сессия)
socket.on('disconnect', (reason) => {
    state.pending.clear();
    setProfileStatus(false);
    // пока нет связи с сервером, статусы собеседников неизвестны - при переподключении придут заново
    state.online.clear();
    renderChatList();
    updateHeaderStatus();
    if (reason === 'io server disconnect') window.location.href = '/login';
});
socket.on('connect_error', () => setProfileStatus(false));
socket.on('connect', () => setProfileStatus(true));

// Свежие данные профиля из БД (имя, логин, email, статус)
socket.on('profile_data', (d) => {
    if (!d) return;
    renderProfile(d);
    setProfileStatus(d.status === 'online');
});

// Собеседник появился в сети / вышел из сети
socket.on('presence', (p) => {
    if (!p || typeof p.username !== 'string') return;
    if (p.online) state.online.add(p.username); else state.online.delete(p.username);
    renderChatList();
    updateHeaderStatus();
});

// Чат создан
socket.on('chat_created', (newChat) => {
    if (getChat(newChat.id)) return;
    const chatObj = {
        id: newChat.id,
        name: newChat.name || '',
        display_name: newChat.display_name || 'Новый чат',
        messages: [],
        tags: newChat.tags || [],
    };

    state.chats.push(chatObj);

    // статус собеседника в новом чате
    const peer = peerLogin(chatObj);
    if (peer) { if (newChat.online) state.online.add(peer); else state.online.delete(peer); }
    state.pending.delete(peer);
    if (dom.createChatOverlay.classList.contains('open')) requestRecommendations();

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'chat';
    radio.id = `chat-${chatObj.id}`;
    dom.chatRadiosContainer.appendChild(radio);

    // Обновляем теги
    const set = new Set(state.tags);
    if (chatObj.tags) chatObj.tags.forEach(t => set.add(t));
    state.tags = Array.from(set);
    renderGroups();

    renderChatList();
    if (newChat.initiator === socket.id) {
        if (peerDialog.open && peerDialog.dataset.login === peer) {
            $('#groupDialog').close();
            peerDialog.close();
        }
        closeCreateChat();
        selectChat(chatObj.id);
    }
    showToast(`Чат "${chatObj.display_name}" создан!`, 'check-circle');
});

// Never put another conversation's draft under a pending Enter or tap.
function clearUnavailableChat() {
    dom.messageInput.blur();
    dom.sendBtn.blur();
    if (dom.forwardOverlay.classList.contains('open')) closeForward();
    setCurrentChat(null);
    document.body.classList.remove('chat-open');
    dom.messagesContainer.replaceChildren();
    pageStatus.hidden = true;
    dom.chatArea.classList.add('is-empty');
    dom.chatHeaderName.textContent = '';
    updateHeaderStatus();
    closeMenu();
}

// Чат удалён
socket.on('chat_deleted', (chatId) => {
    const idx = state.chats.findIndex(c => c.id === chatId);
    if (idx === -1) return;
    state.drafts.delete(chatId);
    state.chats.splice(idx, 1);
    const radio = document.getElementById(`chat-${chatId}`);
    if (radio) radio.remove();

    if (state.currentChatId === chatId) clearUnavailableChat();

    // Пересобираем теги
    const set = new Set();
    state.chats.forEach(c => {
        if (c.tags) c.tags.forEach(t => set.add(t));
    });
    state.tags = Array.from(set);
    renderGroups();
    renderChatList();
    showToast('Чат убран из списка', 'trash');
});

socket.on('forward_error', (err) => showToast(String(err || 'Не удалось переслать'), 'error'));

// Ошибка создания чата
socket.on('chat_creation_error', (err) => {
    state.pending.clear();
    renderUserList();
    showToast(`Ошибка: ${err}`, 'error');
});
