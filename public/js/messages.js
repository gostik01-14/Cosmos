function messageAvatar(chat, login) {
    const self = login === state.currentUser;
    const name = self ? state.profile?.displayName || login : authorLabel(chat, login);
    const avatar = document.createElement('button');
    avatar.type = 'button';
    avatar.className = 'message-avatar';
    avatars.bind(avatar,login,name);
    avatar.style.color = colorFor(login);
    avatar.setAttribute('aria-label', self ? 'Мой профиль' : `Профиль ${name}`);
    avatar.addEventListener('click', () => {
        if (state.selected.size) return;
        if (self) openProfile();
        else openPeer(login);
    });
    return avatar;
}

function renderMessages(chatId) {
    const chat = getChat(chatId);
    const container = dom.messagesContainer;
    dom.chatArea.classList.toggle('is-empty', !chat);

    if (!chat) {
        container.classList.remove('is-blank');
        container.innerHTML = '<div class="loading">Чат не найден</div>';
        return;
    }

    dom.chatHeaderName.textContent = chat.display_name || 'Без имени';
    const deleted=peerLogin(chat).startsWith('deleted-');
    dom.messageInput.disabled=dom.sendBtn.disabled=deleted;
    if (!dom.messageInput.dataset.placeholder) dom.messageInput.dataset.placeholder=dom.messageInput.placeholder;
    dom.messageInput.placeholder=deleted ? 'Аккаунт удалён' : dom.messageInput.dataset.placeholder;
    updateHeaderStatus();
    // При перерисовке кнопки заменяются, даже если сообщение осталось в чате.
    const focused = container.querySelector('.message button:focus');
    const focusedId = focused?.closest('.message').dataset.msgId;
    const focusedAction = focused?.classList[0];
    container.innerHTML = '';

    const msgs = chat.messages || [];
    container.classList.toggle('is-blank', msgs.length === 0);

    if (msgs.length === 0) {
        // Подсказка по центру, в том же стиле, что и «Выберите, кому хотели написать»
        const hint = document.createElement('div');
        hint.className = 'messages-hint';
        const span = document.createElement('span');
        span.textContent = 'Нет сообщений. Напишите что‑нибудь!';
        hint.appendChild(span);
        container.appendChild(hint);
        return;
    }

    let previousDay;
    const today = new Date().toLocaleDateString('ru-RU');
    msgs.forEach((msg, index) => {
        const day = msg.ts && new Date(msg.ts).toLocaleDateString('ru-RU');
        if (day && day !== previousDay) {
            const divider = document.createElement('div');
            divider.className = 'date-divider';
            const label = document.createElement('span');
            label.textContent = day === today ? 'Сегодня' : day;
            divider.appendChild(label);
            container.appendChild(divider);
            previousDay = day;
        }
        if (msg.system) {
            const event = document.createElement('div');
            event.className = 'group-event';
            event.textContent = msg.text.replace(/@deleted-\d+/g,'Удалённый аккаунт');
            event.dataset.msgId = msg.id;
            container.appendChild(event);
            return;
        }
        const type = (msg.author === state.currentUser) ? 'sent' : 'received';
        const div = document.createElement('div');
        div.className = `message ${type}`;
        div.dataset.msgId = msg.id;
        const next = msgs[index + 1];
        if (!next || next.system || next.author !== msg.author ||
            (next.ts && new Date(next.ts).toLocaleDateString('ru-RU') !== day)) {
            div.append(messageAvatar(chat, msg.author));
        }
        if (chat.group) div.append(groupUI.author(chat,msg.author));
        if (state.selected.has(msg.id)) div.classList.add('selected');

        if (msg.reply) {
            const quote = document.createElement('button');
            quote.type = 'button';
            quote.className = 'msg-reply';
            quote.dataset.replyId = msg.reply.id;
            const qa = document.createElement('div');
            qa.className = 'msg-reply-author';
            qa.textContent = authorLabel(chat, msg.reply.author);
            const qt = document.createElement('div');
            qt.className = 'msg-reply-text';
            qt.textContent = msg.reply.text;
            quote.appendChild(qa);
            quote.appendChild(qt);
            div.appendChild(quote);
        }

        if (msg.forward) {
            const fw = document.createElement('button');
            fw.type = 'button';
            fw.className = 'msg-forward';
            fw.textContent = 'Переслано от ' + (msg.forward.author === state.currentUser ? 'Вас' :
                msg.forward.author.startsWith('deleted-') ? 'удалённого аккаунта' : msg.forward.author);
            fw.addEventListener('click', e => {
                if (state.selected.size) return;
                e.stopPropagation();
                if (msg.forward.author === state.currentUser) openProfile();
                else openPeer(msg.forward.author);
            });
            div.appendChild(fw);
        }

        const textEl = document.createElement('div');
        textEl.className = 'message-text';
        textEl.textContent = msg.text;
        div.appendChild(textEl);
        const footer = document.createElement('div');
        footer.className = 'message-footer';
        if (msg.ts) {
            const timeEl = document.createElement('div');
            timeEl.className = 'message-time';
            timeEl.textContent = new Date(msg.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            if (msg.edited) {
                const stamp=document.createElement('button');
                stamp.className='edit-stamp';
                stamp.textContent='изменено';
                stamp.title='Изменено: '+new Date(msg.edited).toLocaleString('ru-RU');
                stamp.onclick=e=>{e.stopPropagation(); showToast(stamp.title,'info');};
                timeEl.prepend(stamp,' ');
            }
            footer.appendChild(timeEl);
        }
        const menu = document.createElement('button');
        menu.type = 'button';
        menu.className = 'message-menu-button';
        menu.setAttribute('aria-label', 'Действия с сообщением');
        menu.setAttribute('aria-haspopup', 'true');
        menu.textContent = '⋯';
        footer.appendChild(menu);
        div.appendChild(footer);
        container.appendChild(div);
    });

    applySelection();
    if (focusedId && focusedAction) {
        const message = container.querySelector(`[data-msg-id="${CSS.escape(focusedId)}"]`);
        message?.querySelector(`button.${CSS.escape(focusedAction)}`)?.focus({ preventScroll: true });
    }
}

function setCurrentChat(chatId) {
    if (state.currentChatId === chatId) return;
    state.currentChatId = chatId;
    dom.messageInput.value = state.drafts.get(chatId) ?? '';
    clearReply();
    clearSelection();
    closeMsgContext();
}

// ------------------------------------------------------------
// 9. ВЫБОР ЧАТА
// ------------------------------------------------------------
function selectChat(chatId) {
    const chat = getChat(chatId);
    if (!chat) return;

    if (state.currentChatId !== chatId) {
        const previous = getChat(state.currentChatId);
        if (previous) {
            previous.messages = [];
            previous.request = null;
        }
    }
    setCurrentChat(chatId);

    // Отметить радиокнопку (для мобильной навигации)
    const radio = document.getElementById(`chat-${chatId}`);
    if (radio) radio.checked = true;

    document.body.classList.add('chat-open');
    loadHistory(chat);
    renderChatList();
    closeMenu();
}

// ------------------------------------------------------------
// 10. ОТПРАВКА СООБЩЕНИЯ
// ------------------------------------------------------------
function sendMessage(text) {
    const chat = getChat(state.currentChatId);
    if (!chat) return;
    if (!text.trim()) return;
    // третий аргумент - id сообщения, на которое отвечаем (цитату сервер берёт из БД сам)
    socket.emit('message', text, chat.name, state.replyTo ? state.replyTo.id : undefined,chat.id);
    clearReply();
}
