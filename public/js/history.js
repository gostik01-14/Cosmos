const timeline = dom.messagesContainer;
const pageStatus = document.createElement('button');
pageStatus.className = 'page-status';
pageStatus.hidden = true;
timeline.before(pageStatus);
let lastTimelineTop = timeline.scrollTop;

function setTimelineScroll(top) {
    timeline.scrollTop = top;
    // Программный переход не должен запускать подгрузку у края.
    lastTimelineTop = timeline.scrollTop;
}

function loadHistory(chat, cursor = {}) {
    const append = !!cursor.after;
    const prepend = !!cursor.before;
    if ((append || prepend) && chat.request) return;
    const token = Symbol();
    chat.request = token;
    if (!append && !prepend && !cursor.around) {
        clearSelection();
        chat.messages = [];
        chat.older = chat.newer = false;
        renderMessages(chat.id);
        timeline.replaceChildren();
        setTimelineScroll(0);
    }
    pageStatus.hidden = false;
    pageStatus.disabled = true;
    pageStatus.textContent = 'Загрузка…';
    socket.timeout(8000).emit('history', { name: chat.name, ...cursor }, (err, page) => {
        if (chat.request !== token || chat !== getChat(state.currentChatId)) return;
        chat.request = null;
        pageStatus.hidden = true;
        if (err || !page) {
            pageStatus.hidden = false;
            pageStatus.disabled = false;
            pageStatus.textContent = 'Не удалось загрузить. Повторить';
            pageStatus.onclick = () => loadHistory(chat,cursor);
            return;
        }
        const oldHeight = timeline.scrollHeight;
        const top = timeline.scrollTop;
        const existing = cursor.around ? [] : chat.messages;
        const unique = new Map([...existing,...page.messages].map(m => [m.id,m]));
        chat.messages = [...unique.values()].sort((a,b) => Number(a.id)-Number(b.id));
        if (!append) chat.older = page.older;
        if (!prepend) chat.newer = page.newer;
        renderMessages(chat.id);
        if (prepend) {
            setTimelineScroll(top + timeline.scrollHeight - oldHeight);
        } else if (append) {
            setTimelineScroll(top);
        } else if (cursor.around) {
            if (unique.has(cursor.around)) jumpToMessage(cursor.around);
            else showToast('Исходное сообщение не найдено', 'info');
        } else {
            setTimelineScroll(timeline.scrollHeight);
        }
    });
}

function loadHistoryAtEdge(movement) {
    const top = timeline.scrollTop;
    const chat = getChat(state.currentChatId);
    if (!chat?.messages.length || chat.request || !pageStatus.hidden) return;
    if (movement < 0 && chat.older && top <= 60) loadHistory(chat,{ before:chat.messages[0].id });
    else if (movement > 0 && chat.newer && timeline.scrollHeight - top - timeline.clientHeight <= 60)
        loadHistory(chat,{ after:chat.messages.at(-1).id });
}

timeline.addEventListener('scroll', () => {
    const top = timeline.scrollTop;
    const movement = top - lastTimelineTop;
    lastTimelineTop = top;
    loadHistoryAtEdge(movement);
});

// У верхней границы попытка прокрутить выше не вызывает scroll.
timeline.addEventListener('wheel', e => {
    if (!e.ctrlKey && e.deltaY < 0 && timeline.scrollTop <= 0) loadHistoryAtEdge(e.deltaY);
}, { passive: true });

timeline.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (timeline.scrollTop <= 0 && ['ArrowUp', 'PageUp', 'Home'].includes(e.key)) {
        loadHistoryAtEdge(-1);
    }
});

let historyTouch = null;
timeline.addEventListener('touchstart', e => {
    historyTouch = e.touches.length === 1 && timeline.scrollTop <= 0
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
        : null;
}, { passive: true });

timeline.addEventListener('touchmove', e => {
    if (!historyTouch || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - historyTouch.x;
    const dy = e.touches[0].clientY - historyTouch.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 16) return;
    historyTouch = null;
    if (dy > Math.abs(dx) && timeline.scrollTop <= 0) loadHistoryAtEdge(-1);
}, { passive: true });
