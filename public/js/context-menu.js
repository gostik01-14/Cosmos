// ------------------------------------------------------------
// 12. ОБРАБОТЧИКИ UI
// ------------------------------------------------------------

// Поиск
dom.searchInput.addEventListener('input', function() {
    state.searchQuery = this.value;
    renderChatList();
});

// Отправка сообщения
dom.messageInput.addEventListener('input', () => {
    if (state.currentChatId == null) return;
    const text = dom.messageInput.value;
    if (text) state.drafts.set(state.currentChatId, text);
    else state.drafts.delete(state.currentChatId);
});

dom.sendBtn.addEventListener('click', function() {
    const text = dom.messageInput.value.trim();
    if (!text || !getChat(state.currentChatId)) return;
    sendMessage(text);
    state.drafts.delete(state.currentChatId);
    dom.messageInput.value = '';
});

dom.messageInput.addEventListener('keypress', function(e) {
    if (e.key === 'Enter') dom.sendBtn.click();
});

// ------------------------------------------------------------
// ОТВЕТЫ НА СООБЩЕНИЯ (правая кнопка мыши)
// ------------------------------------------------------------
let ctxMsgId = null;
let ctxOpenedFromButton = false;

// Сообщения, к которым применяется действие: выделенные (в порядке чата) или то, по которому кликнули
function targetMessages() {
    const chat = getChat(state.currentChatId);
    if (!chat) return [];
    if (state.selected.size > 0) return chat.messages.filter(m => state.selected.has(m.id));
    const m = chat.messages.find(x => x.id === ctxMsgId);
    return m ? [m] : [];
}

function closeMsgContext() {
    dom.msgContext.classList.remove('open');
    ctxMsgId = null;
    ctxOpenedFromButton = false;
}

function openMsgContext(x, y, fromButton = false) {
    ctxOpenedFromButton = fromButton;
    const n = state.selected.size;
    dom.msgContextHead.style.display = n > 0 ? 'block' : 'none';
    dom.msgContextHead.textContent = 'Выбрано: ' + n;
    // при двух и более выделенных сообщениях ответ недоступен
    dom.ctxReply.disabled = n >= 2;
    dom.ctxReply.title = n >= 2 ? 'Недоступно, когда выделено несколько сообщений' : '';
    dom.ctxSelectLabel.textContent = state.selected.has(ctxMsgId) ? 'Снять выделение' : 'Выделить';

    const m = dom.msgContext;
    groupUI.moderation(getChat(state.currentChatId), n ? null : ctxMsgId);
    information.menu(targetMessages());
    m.classList.add('open');
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
}

// ----- Ответ -----
function startReply(msgId) {
    const chat = getChat(state.currentChatId);
    const msg = chat && chat.messages.find(m => m.id === msgId);
    if (!msg) return;
    state.replyTo = { id: msg.id, author: msg.author, text: msg.text };
    dom.replyBarAuthor.textContent = 'Ответ: ' + authorLabel(chat, msg.author);
    dom.replyBarText.textContent = msg.text;
    dom.replyBar.classList.add('show');
    dom.messageInput.focus();
}

function clearReply() {
    state.replyTo = null;
    dom.replyBar.classList.remove('show');
}

function jumpToMessage(id) {
    const el = dom.messagesContainer.querySelector('[data-msg-id="' + CSS.escape(id) + '"]');
    if (!el) {
        const chat = getChat(state.currentChatId);
        if (chat) loadHistory(chat, { around: id });
        return;
    }
    const message = el.getBoundingClientRect();
    const viewport = timeline.getBoundingClientRect();
    setTimelineScroll(timeline.scrollTop + message.top - viewport.top
        - (timeline.clientHeight - message.height) / 2);
    el.classList.remove('flash');
    void el.offsetWidth; // перезапуск анимации
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1500);
}

// ----- Выделение -----
function applySelection() {
    const n = state.selected.size;
    dom.messagesContainer.querySelectorAll('.message').forEach(el => {
        el.classList.toggle('selected', state.selected.has(el.dataset.msgId));
    });
    dom.messagesContainer.classList.toggle('select-mode', n > 0);
    dom.selectBar.classList.toggle('show', n > 0);
    dom.selectBarCount.textContent = 'Выбрано: ' + n;
}

function toggleSelect(id) {
    if (!id) return;
    if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
    applySelection();
}

function clearSelection() {
    if (state.selected.size === 0) return;
    state.selected.clear();
    applySelection();
}

// ----- Копирование -----
function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    (document.querySelector('dialog[open]') || document.body).appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
}

function copyText(text) {
    // navigator.clipboard работает только на HTTPS и localhost, иначе используем запасной способ
    if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
}

function copyMessages(msgs) {
    if (!msgs.length) return;
    copyText(msgs.map(m => m.text).join('\n')).then(ok => {
        if (ok) showToast(msgs.length > 1 ? 'Сообщения скопированы' : 'Текст скопирован', 'check-circle');
        else showToast('Не удалось скопировать', 'error');
    });
}

// ----- Пересылка -----
let forwardIds = [];
const forwardMembers = new Map();
const memberSnapshot = chat => JSON.stringify(chat.group.members.map(m => m.login).sort());

function refreshForwardList() {
    if (!dom.forwardOverlay.classList.contains('open')) return;
    for (const chat of state.chats) {
        if (!chat.group) continue;
        const snapshot = memberSnapshot(chat);
        if (forwardMembers.has(chat.id) && forwardMembers.get(chat.id) !== snapshot) {
            closeForward();
            showToast('Состав группы изменился. Проверьте получателей и повторите пересылку.', 'info');
            return;
        }
        forwardMembers.set(chat.id,snapshot);
    }
    renderForwardList();
}

function renderForwardList() {
    const q = dom.forwardSearch.value.toLowerCase().trim();
    const list = state.chats.filter(c => !peerLogin(c).startsWith('deleted-') &&
        (!q || (c.display_name || '').toLowerCase().includes(q) || peerLogin(c).includes(q)));
    if (list.length === 0) {
        dom.forwardList.innerHTML = `<div class="create-chat-empty">${icon('search')} Чатов не найдено</div>`;
        return;
    }
    dom.forwardList.innerHTML = list.map(c => {
        const name = c.display_name || 'Без имени';
        const color = colorFor(c.group ? c.name : peerLogin(c) || name);
        let detail = `<small>@${escapeHtml(peerLogin(c))}</small>`;
        if (c.group) {
            const others = c.group.members.filter(m => m.login !== state.currentUser)
                .map(m => '@' + escapeHtml(m.login));
            const summary = others.slice(0,3).join(', ') || 'Только вы';
            const roster = others.length > 3
                ? `<details><summary>Все участники (${c.group.members.length})</summary>Вы, ${others.join(', ')}</details>` : '';
            detail = `<small>Группа · Участников: ${c.group.members.length} · Владелец: @${escapeHtml(c.group.members.find(m => m.role === 'owner')?.login)}
                <br>${summary}${others.length > 3 ? '…' : ''}</small>${roster}`;
        }
        return `
            <div class="create-chat-user-item forward-item" data-chat-id="${escapeHtml(c.id)}">
                <div class="user-avatar" style="background:${color}20; color:${color};">${escapeHtml(name.charAt(0).toUpperCase())}</div>
                <div class="user-info"><div class="user-name">${escapeHtml(name)}</div>${detail}</div>
            </div>`;
    }).join('');
    dom.forwardList.querySelectorAll('.user-avatar').forEach((el,i) => {
        const chat = list[i];
        avatars.bind(el,chat.group ? chat.name : peerLogin(chat),chat.display_name);
    });
}

function openForward(msgs) {
    if (!msgs.length) return;
    if (msgs.length > 50) return showToast('За один раз можно переслать до 50 сообщений', 'info');
    forwardIds = msgs.map(m => m.id);
    forwardMembers.clear();
    for (const chat of state.chats) if (chat.group) forwardMembers.set(chat.id,memberSnapshot(chat));
    dom.forwardTitle.textContent = 'Переслать' + (msgs.length > 1 ? ' (' + msgs.length + ')' : '');
    dom.forwardSearch.value = '';
    renderForwardList();
    dom.forwardOverlay.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => dom.forwardSearch.focus(), 150);
}

function closeForward() {
    dom.forwardOverlay.classList.remove('open');
    document.body.style.overflow = '';
    forwardIds = [];
    forwardMembers.clear();
}

function forwardTo(chatId) {
    const from = getChat(state.currentChatId);
    const to = getChat(chatId);
    if (!from || !to || forwardIds.length === 0) return;
    // сервер сам берёт текст и автора из БД и отправляет сообщения по порядку
    if (!socket.connected) return closeForward();
    socket.emit('forward', { from: from.name, to: to.name, targetId:to.id, ids: forwardIds, members:forwardMembers.get(to.id) });
    closeForward();
}

socket.on('forwarded', ({ from, count }) => {
    if (getChat(state.currentChatId)?.name === from) clearSelection();
    showToast(count > 1 ? 'Переслано сообщений: ' + count : 'Сообщение переслано', 'check-circle');
});

dom.forwardList.addEventListener('click', function(e) {
    if (e.target.closest('details')) return;
    const item = e.target.closest('.forward-item');
    if (item) forwardTo(Number(item.dataset.chatId));
});
dom.forwardSearch.addEventListener('input', renderForwardList);
socket.on('disconnect', () => { if (dom.forwardOverlay.classList.contains('open')) closeForward(); });
socket.on('chat_deleted',refreshForwardList);
dom.forwardCloseBtn.addEventListener('click', closeForward);
dom.forwardOverlay.addEventListener('click', function(e) {
    if (e.target === dom.forwardOverlay) closeForward();
});

// ----- События -----
let press;
let pressedMessage;
function cancelMessagePress() {
    if (press) clearTimeout(press.timer);
    press = null;
}

dom.messagesContainer.addEventListener('pointerdown', e => {
    cancelMessagePress();
    pressedMessage = null;
    const message = e.target.closest('.message');
    if (e.pointerType !== 'touch' || !e.isPrimary || !message || e.target.closest('button')) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY };
    press.timer = setTimeout(() => {
        if (!message.isConnected) return;
        pressedMessage = message;
        ctxMsgId = message.dataset.msgId;
        openMsgContext(e.clientX, e.clientY);
    }, 500);
});

dom.messagesContainer.addEventListener('pointermove', e => {
    if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) {
        cancelMessagePress();
    }
});
for (const event of ['pointerup', 'pointercancel', 'pointerleave', 'scroll']) {
    dom.messagesContainer.addEventListener(event, cancelMessagePress);
}

dom.messagesContainer.addEventListener('contextmenu', function(e) {
    const el = e.target.closest('.message');
    if (!el || !el.dataset.msgId) return;
    e.preventDefault();
    if (press) pressedMessage = el;
    cancelMessagePress();
    ctxMsgId = el.dataset.msgId;
    openMsgContext(e.clientX, e.clientY);
});

dom.messagesContainer.addEventListener('click', function(e) {
    const message = e.target.closest('.message');
    if (pressedMessage && message === pressedMessage) {
        pressedMessage = null;
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    const button = e.target.closest('.message-menu-button');
    if (button) {
        e.stopPropagation();
        const bounds = button.getBoundingClientRect();
        ctxMsgId = message.dataset.msgId;
        openMsgContext(bounds.left, bounds.bottom, true);
        dom.msgContext.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
        return;
    }
    const q = e.target.closest('.msg-reply');
    if (q && state.selected.size === 0) { jumpToMessage(q.dataset.replyId); return; }
    // пока есть выделение, клик по сообщению добавляет/снимает его
    if (state.selected.size > 0) {
        if (message) toggleSelect(message.dataset.msgId);
    }
});

dom.msgContext.addEventListener('click', function(e) {
    e.stopPropagation();
    const btn = e.target.closest('button[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const msgs = targetMessages();
    const usedSelection = state.selected.size > 0;

    if (act === 'reply') { if (msgs.length === 1) startReply(msgs[0].id); }
    else if (act === 'forward') openForward(msgs);
    else if (act === 'copy') { copyMessages(msgs); if (usedSelection) clearSelection(); }
    else if (act === 'select') toggleSelect(ctxMsgId);
    closeMsgContext();
});

dom.selectBarForward.addEventListener('click', () => openForward(targetMessages()));
dom.selectBarCopy.addEventListener('click', () => { copyMessages(targetMessages()); clearSelection(); });
dom.selectBarCancel.addEventListener('click', clearSelection);

// ПКМ вне сообщений, клик, прокрутка, ресайз - закрывают меню
document.addEventListener('contextmenu', function(e) { if (!e.target.closest('.message')) closeMsgContext(); });
document.addEventListener('click', closeMsgContext);
window.addEventListener('resize', closeMsgContext);
window.addEventListener('blur', closeMsgContext);
dom.messagesContainer.addEventListener('scroll', closeMsgContext, { passive: true });

dom.replyBarClose.addEventListener('click', clearReply);

// Esc по очереди закрывает: меню -> окно пересылки -> выделение -> ответ
document.addEventListener('keydown', function(e) {
    if (e.key !== 'Escape') return;
    if (dom.msgContext.classList.contains('open')) {
        const button = ctxOpenedFromButton
            ? dom.messagesContainer.querySelector('[data-msg-id="' + CSS.escape(ctxMsgId) + '"] .message-menu-button')
            : null;
        closeMsgContext();
        button?.focus({ preventScroll: true });
        return;
    }
    if (dom.forwardOverlay.classList.contains('open')) { closeForward(); return; }
    if (document.querySelector('.modal-overlay.open, .profile-overlay.open, .create-chat-overlay.open')) return;
    if (state.selected.size > 0) { clearSelection(); return; }
    if (state.replyTo) clearReply();
});

// Назад (мобильная версия)
dom.backBtn.addEventListener('click', function(e) {
    e.preventDefault();
    document.body.classList.remove('chat-open');
    const radios = document.querySelectorAll('input[name="chat"]');
    radios.forEach(r => r.checked = false);
    closeMenu();
});

// Меню чата (три точки)
