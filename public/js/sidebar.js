function folderIcon(name) {
    const image=document.createElement('span');
    image.className='folder-icon';
    image.style.maskImage=`url("/images/folders/${name}.svg")`;
    image.setAttribute('aria-hidden','true');
    return image;
}

function renderFolders() {
    const container = dom.groupsContainer;
    container.replaceChildren();
    for (const f of state.folders) {
        if (f.hidden) continue;
        const button=document.createElement('button');
        button.className='group-item';
        button.title=f.name;
        const image=document.createElement('span');
        image.className='group-icon';
        image.append(folderIcon(f.icon));
        const label=document.createElement('span');
        label.className='group-label';
        label.textContent=f.name;
        button.append(image,label);
        button.onclick=()=>selectFolder(state.currentFolder===f.id ? 'all' : f.id);
        button.folderId=f.id;
        container.append(button);
    }
    selectFolder(state.folders.some(f=>!f.hidden && f.id===state.currentFolder) ? state.currentFolder : 'all');
}

function selectFolder(id) {
    state.currentFolder=id;
    for (const button of dom.groupsContainer.children) {
        button.classList.toggle('active',button.folderId===id);
        button.setAttribute('aria-pressed',String(button.folderId===id));
    }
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

    const folder=state.folders.find(f=>f.id===state.currentFolder);
    const selected=folder?.chats && new Set(folder.chats);
    state.chats.forEach(chat => {
        if (folder?.id==='groups' && !chat.group) return;
        if (selected && !selected.has(chat.id)) return;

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
