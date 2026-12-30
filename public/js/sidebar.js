function renderGroups() {
    const container = dom.groupsContainer;
    container.innerHTML = '';

    // "Все"
    const all = createGroupItem('Все', 'Все', state.currentGroup === 'Все');
    container.appendChild(all);
    container.appendChild(createGroupItem('Группы', 'groups-only', state.currentGroup === 'groups-only'));

    if (state.tags.length === 0) {
        const div = document.createElement('div');
        div.className = 'groups-divider';
        container.appendChild(div);
        const empty = document.createElement('div');
        empty.className = 'group-item';
        empty.style.opacity = '0.5';
        empty.innerHTML = `<span class="group-label">Нет тегов</span>`;
        container.appendChild(empty);
        return;
    }

    const divider = document.createElement('div');
    divider.className = 'groups-divider';
    container.appendChild(divider);

    [...state.tags].sort().forEach(tag => {
        const item = createGroupItem(tag, tag, state.currentGroup === tag);
        container.appendChild(item);
    });
}

function createGroupItem(label, value, active) {
    const div = document.createElement('div');
    div.className = 'group-item' + (active ? ' active' : '');
    div.dataset.group = value;
    div.innerHTML = `
        <div class="group-icon">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
        </div>
        <span class="group-label">${escapeHtml(label)}</span>
    `;
    div.addEventListener('click', () => setGroup(value));
    return div;
}

// ------------------------------------------------------------
// 6. УСТАНОВКА ГРУППЫ
// ------------------------------------------------------------
function setGroup(groupName) {
    state.currentGroup = groupName;
    renderGroups();
    renderChatList();
}

// ------------------------------------------------------------
// 7. РЕНДЕРИНГ СПИСКА ЧАТОВ
// ------------------------------------------------------------
function renderChatList() {
    const filter = state.searchQuery.toLowerCase().trim();
    const container = dom.chatsList;
    container.innerHTML = '';

    let count = 0;

    state.chats.forEach(chat => {
        // Фильтр по группе
        if (state.currentGroup === 'groups-only') {
            if (!chat.group) return;
        } else if (state.currentGroup !== 'Все') {
            const hasTag = chat.tags && Array.isArray(chat.tags) && chat.tags.includes(state.currentGroup);
            if (!hasTag) return;
        }

        // Поиск по имени
        const name = (chat.display_name || '').toLowerCase();
        if (filter && !name.includes(filter) && !peerLogin(chat).includes(filter)) return;

        count++;

        const last = getLastMessage(chat);
        const preview = last?.system ? last.text.replace(/@deleted-\d+/g,'Удалённый аккаунт') : last ? last.text : 'Нет сообщений';

        const label = document.createElement('div');
        label.className = 'chat-item';
        label.dataset.chatId = chat.id;

        const avatar = document.createElement('button');
        avatar.setAttribute('aria-label', `Профиль ${chat.display_name}`);
        avatar.addEventListener('click', e => {
            e.stopPropagation();
            if (chat.group) groupUI.open(chat);
            else openPeer(peerLogin(chat));
        });
        avatar.className = 'avatar' + (isPeerOnline(chat) ? ' avatar-online' : '');
        if (chat.group) groupUI.avatar(avatar,chat);
        else avatars.bind(avatar,peerLogin(chat),chat.display_name);

        const info = document.createElement('div');
        info.className = 'chat-info';

        const nameDiv = document.createElement('div');
        nameDiv.className = 'chat-name';
        nameDiv.textContent = chat.display_name || 'Без имени';

        const previewDiv = document.createElement('div');
        previewDiv.className = 'chat-preview';
        previewDiv.textContent = chat.group && last && !last.system ? `${authorLabel(chat,last.author)}: ${preview}` : preview;
        if (chat.group && last?.ts) {
            const time = document.createElement('time');
            time.className = 'group-time';
            time.textContent = new Date(last.ts).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
            nameDiv.prepend(time);
        }

        info.appendChild(nameDiv);
        info.appendChild(previewDiv);
        label.appendChild(avatar);
        label.appendChild(info);

        label.addEventListener('click', () => {
            selectChat(chat.id);
        });

        container.appendChild(label);
    });

    dom.chatsCount.textContent = count;

    if (count === 0) {
        container.innerHTML =
            `<div class="loading">${filter ? icon('search') + ' Ничего не найдено' : icon('chat-empty') + ' Нет чатов'}</div>`;
    }
}

// ------------------------------------------------------------
// 8. РЕНДЕРИНГ СООБЩЕНИЙ
// ------------------------------------------------------------
