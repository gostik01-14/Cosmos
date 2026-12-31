const groupUI = (() => {
    const policy = groupPolicy;
    const dialog = document.createElement('dialog');
    dialog.id = 'groupDialog';
    dialog.setAttribute('aria-labelledby','groupHeading');
    document.body.append(dialog);
    dialog.onkeydown = e => e.stopPropagation();
    let active, notice, pending = false;
    let editingDetails = false;
    const me = chat => chat.group.members.find(m => m.login === state.currentUser);
    const close = () => dialog.close();
    function node(tag, text, cls) {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    }
    function button(label, click, cls) {
        const el = node('button',label,cls);
        el.type = 'button';
        el.onclick = click;
        return el;
    }
    function menuItem(symbol, label, click, danger=false) {
        const item = button(label,click,danger ? 'window-row danger' : 'window-row');
        item.insertAdjacentHTML('afterbegin',icon(symbol));
        if (!danger) item.insertAdjacentHTML('beforeend',icon('chevron-right'));
        return item;
    }
    function screen(chat, heading, back) {
        editingDetails = false;
        active = chat?.id;
        const h = node('h2',heading);
        h.id = 'groupHeading';
        const header = windowHeader(h,close,back);
        dialog.oncancel = back ? e => { e.preventDefault(); back(); } : null;
        notice = node('div','','warning');
        notice.setAttribute('role','alert');
        dialog.replaceChildren(header,notice);
        if (!dialog.open) dialog.showModal();
        dialog.scrollTop = 0;
        header.querySelector('button').focus();
    }
    function field(label, value='', {multiline=false, caption=false}={}) {
        const el = node(multiline ? 'textarea' : 'input');
        el.value = value;
        if (!caption) el.placeholder = label;
        el.setAttribute('aria-label',label);
        if (caption) dialog.append(node('span',label,'field-caption'));
        dialog.append(el);
        return el;
    }
    function submit(chat, action, data={}, photo) {
        if (pending) return;
        const status = notice;
        const error = text => {
            if (dialog.open && notice === status) {
                status.textContent = text;
                dialog.scrollTop = 0;
            } else showToast(text,'error');
        };
        if (!socket.connected) return error('Нет подключения');
        pending = true;
        socket.timeout(8000).emit('group_action',{name:chat?.name,action,...data},(err,result) => {
            pending = false;
            if (err || !result || result.error) return error(result?.error || 'Нет подтверждения. Проверьте состояние группы.');
            if (action === 'create') {
                close();
                setGroup('Все');
                selectChat(result.id);
                if (photo) avatars.upload(result.name,photo).catch(() =>
                    showToast('Группа создана. Загрузите фото повторно в настройках группы.','error'));
            } else if (action === 'edit' && dialog.open && status === notice && getChat(chat.id)) {
                open(getChat(chat.id));
            }
        });
    }
    function avatar(el,chat,manage) {
        el.classList.add('group-avatar');
        el.style.setProperty('--group-color',colorFor(chat.name));
        avatars.bind(el,chat.name,chat.display_name,manage);
    }
    function portrait(login,name) {
        const el = node('span',null,'member-photo');
        el.style.color = colorFor(login);
        return avatars.bind(el,login,name);
    }
    function identity(el,m) {
        el.append(node('strong',m.name));
        const title = policy.title(m);
        if (title) {
            const badge = node('span',title,'group-title');
            badge.dataset.role = m.role;
            badge.title = policy.roles[m.role];
            el.append(badge);
        }
    }
    function author(chat,login) {
        const m = chat.group.members.find(m => m.login === login);
        const el = button('',e => {
            if (state.selected.size) return;
            e.stopPropagation();
            if (m) memberPage(chat,m);
            else openPeer(login);
        },'group-author');
        el.style.color = colorFor(login);
        identity(el,m || {name:authorLabel(chat,login),role:'member'});
        return el;
    }
    function picker(chat, selected=new Set(), draft={}) {
        screen(chat,chat ? 'Добавить участников' : 'Новая группа',chat && (() => open(chat)));
        const base = chat?.group.members.length || 1;
        const counter = node('p',null,'group-count');
        counter.setAttribute('aria-live','polite');
        const chips = node('div',null,'chips');
        const search = field('Поиск по имени или логину',draft.query);
        search.className = 'create-chat-search';
        const list = node('div',null,'roster picker-list');
        const next = button(chat ? 'Добавить' : 'Далее',() => {
            if (chat) submit(chat,'add',{users:[...selected]});
            else details(null,selected,{...draft,query:search.value});
        },'primary');
        dialog.append(counter,chips,list,next);
        let results = [], timer, serial = 0;
        const controls = new Map();
        function updateSelection() {
            counter.textContent = `Участников: ${base + selected.size} из 200`;
            next.disabled = !!chat && !selected.size;
            chips.replaceChildren();
            if (!selected.size) chips.textContent = 'Выберите участников из списка';
            for (const login of selected) {
                const chip = button('@'+login,() => {
                    selected.delete(login);
                    updateSelection();
                    (controls.get(login) || search).focus();
                });
                chip.setAttribute('aria-label',`Снять выбор @${login}`);
                chip.insertAdjacentHTML('beforeend',icon('close'));
                chips.append(chip);
            }
            for (const [login,control] of controls) {
                const checked = selected.has(login);
                control.disabled = !checked && base + selected.size >= 200;
                control.classList.toggle('added',checked);
                control.setAttribute('aria-pressed',String(checked));
                control.innerHTML = checked ? icon('check')+' Выбран' : icon('plus')+' Добавить';
                control.setAttribute('aria-label',checked ? `Снять выбор @${login}` : `Добавить @${login}`);
            }
        }
        function draw() {
            list.replaceChildren();
            controls.clear();
            for (const row of results) {
                const {username:login,display_name:name} = row;
                const item = node('div',null,'create-chat-user-item');
                const pic = portrait(login,name);
                pic.classList.add('user-avatar');
                const info = node('div',null,'user-info');
                info.append(node('div',name,'user-name'),node('div','@'+login,'user-login'));
                const add = button('',e => {
                    if (e.detail > 1) return;
                    if (selected.has(login)) selected.delete(login);
                    else selected.add(login);
                    updateSelection();
                },'user-add-btn');
                controls.set(login,add);
                item.append(pic,info,add);
                list.append(item);
            }
            updateSelection();
            if (!list.childElementCount) list.append(node('p','Нет других пользователей'));
        }
        function query() {
            const seq = ++serial;
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (!search.isConnected || !dialog.open) return;
                socket.timeout(6000).emit('group_search',{name:chat?.name,query:search.value},(err,rows) => {
                    if (seq !== serial || !search.isConnected) return;
                    if (err || !rows) {
                        controls.clear();
                        list.textContent = 'Не удалось загрузить список';
                        return;
                    }
                    results = rows;
                    draw();
                });
            },180);
        }
        search.oninput = query;
        updateSelection();
        list.textContent = 'Загрузка…';
        query();
        search.focus();
    }
    function details(chat,selected,draft={}) {
        screen(chat,chat ? 'Настройки группы' : 'Оформление группы',() => {
            if (chat) open(getChat(chat.id));
            else picker(null,selected,{...draft,label:label.value,description:desc.value});
        });
        editingDetails = true;
        if (chat) {
            const pic = node('button');
            avatar(pic,chat,policy.can(me(chat),'edit') ? 'edit' : 'view');
            dialog.append(pic);
        } else {
            const pic = button('',() => avatars.menu(null,true,draft.photo,preview),'group-avatar');
            pic.dataset.manage = 'edit';
            pic.setAttribute('aria-label','Фотография группы');
            function preview(photo) {
                draft.photo = photo;
                pic.textContent = '+';
                if (photo) {
                    const img = new Image();
                    img.className = 'avatar-photo';
                    img.src = photo.preview;
                    img.alt = '';
                    pic.replaceChildren(img);
                }
            }
            preview(draft.photo);
            dialog.append(pic);
        }
        const label = field('Название · 1–60 символов',draft.label ?? chat?.display_name,{caption:true});
        const desc = field('Описание · до 500 символов',draft.description ?? chat?.group.description,{multiline:true,caption:true});
        const original = chat ? {label:label.value,description:desc.value} : undefined;
        dialog.append(button(chat ? 'Сохранить' : 'Создать группу',() => {
            submit(chat,chat ? 'edit' : 'create',{original,label:label.value,description:desc.value,users:selected && [...selected]},draft.photo);
        },'primary'));
        label.focus();
    }
    function open(chat) {
        screen(chat,'О группе');
        const pic = node('button');
        avatar(pic,chat,policy.can(me(chat),'edit') ? 'edit' : 'view');
        const {members,description} = chat.group;
        const actor = me(chat);
        dialog.append(pic,node('h3',chat.display_name,'profile-name'),
            node('p',`Участников: ${members.length} из 200`,'group-count'));
        if (description) {
            const card = node('div',null,'profile-field group-description');
            card.append(node('span','Описание','label'),node('span',description,'value'));
            dialog.append(card);
        }
        if (policy.can(actor,'edit')) dialog.append(menuItem('settings','Настройки группы',() => details(chat)));
        dialog.append(menuItem('users','Участники',() => roster(chat)));
        if (policy.can(actor,'add') && members.length < 200)
            dialog.append(menuItem('person-add','Добавить участников',() => picker(chat)));
        dialog.append(menuItem('info','События группы',() => events(chat)));
        if (actor.role === 'owner') {
            dialog.append(menuItem('trash','Удалить группу',() => {
                information.confirm(`Удалить «${chat.display_name}»?`,()=>submit(chat,'delete',{confirm:true}),
                    'Вся история будет удалена для всех участников.');
            },true));
        } else dialog.append(menuItem('logout','Покинуть группу',() => {
            information.confirm('Покинуть группу?',()=>submit(chat,'leave'),'Доступ к истории будет закрыт.','Покинуть');
        },true));
    }
    function events(chat) {
        screen(chat,'События группы',() => open(chat));
        const list = node('div',null,'event-list');
        const note = node('p');
        note.setAttribute('role','status');
        let before;
        const more = button('Показать более ранние события',load);
        dialog.append(list,note,more);
        function load() {
            more.disabled = true;
            note.textContent = 'Загрузка…';
            socket.timeout(8000).emit('history',{name:chat.name,before},(err,page) => {
                if (!list.isConnected || !dialog.open) return;
                more.disabled = false;
                if (err || !page) {
                    note.textContent = 'Не удалось загрузить события.';
                    more.textContent = 'Повторить';
                    return;
                }
                const entries = page.messages.filter(m => m.system).reverse();
                for (const entry of entries) {
                    const row = node('div',null,'profile-field');
                    row.append(node('time',new Date(entry.ts).toLocaleString('ru-RU'),'label'),
                        node('span',entry.text.replace(/@deleted-\d+/g,'Удалённый аккаунт'),'value'));
                    list.append(row);
                }
                before = page.messages[0]?.id;
                note.textContent = entries.length ? '' : 'В этой части переписки нет событий.';
                more.hidden = !page.older || !before;
                more.textContent = 'Проверить предыдущие сообщения';
            });
        }
        load();
    }
    function roster(chat,query='',offset=0) {
        screen(chat,'Участники',() => open(chat));
        const {members} = chat.group;
        const search = field('Поиск участников',query);
        const list = node('div',null,'roster');
        dialog.append(list);
        search.oninput = () => {
            list.replaceChildren();
            for (const m of members) {
                if (!`${m.name} @${m.login} ${policy.title(m)}`.toLowerCase().includes(search.value.trim().toLowerCase())) continue;
                const row = button('',() => memberPage(chat,m,{query:search.value,offset:list.scrollTop}),'member');
                row.append(portrait(m.login,m.name));
                const info = node('span',null,'member-info');
                identity(info,m);
                info.append(node('small','@'+m.login));
                row.append(info);
                row.insertAdjacentHTML('beforeend',icon('chevron-right'));
                list.append(row);
            }
            if (!list.childElementCount) list.append(node('p','Участники не найдены'));
        };
        search.oninput();
        list.scrollTop = offset;
    }
    function memberPage(chat,m,origin) {
        screen(chat,'Участник',() => origin ? roster(chat,origin.query,origin.offset) : open(chat));
        const head = node('div',null,'member');
        head.append(portrait(m.login,m.name));
        identity(head,m);
        dialog.append(head,node('p',`@${m.login} · ${policy.roles[m.role]}`));
        const actor = me(chat);
        const target = m.login;
        if (actor !== m) dialog.append(menuItem('user','Открыть профиль',() => openPeer(target)));
        const action = (key,text,handler) => {
            if (!policy.can(actor,key,m)) return;
            const symbols = {title:'edit',rights:'shield',promote:'star',demote:'shield',transfer:'users',kick:'logout'};
            dialog.append(menuItem(symbols[key],text,handler || (() => {
                information.confirm(`${text} — @${target}?`,()=>submit(chat,key,{target}),'','Подтвердить');
            }),!handler));
        };
        action('title','Изменить звание',() => {
            screen(chat,'Звание',() => memberPage(chat,m,origin));
            dialog.append(node('p','До 24 символов. Оставьте поле пустым, чтобы убрать звание.'));
            const title = field('Звание',policy.title(m));
            dialog.append(button('Сохранить',() => submit(chat,'title',{target,title:title.value}),'primary'),
                button('Вернуть стандартное',() => submit(chat,'title',{target,title:null})));
        });
        action('rights','Настроить права',() => permissions(chat,m,false,origin));
        action('promote','Назначить администратором',() => permissions(chat,m,true,origin));
        action('demote','Снять с должности администратора');
        action('transfer','Передать владение группой');
        action('kick','Исключить из группы');
    }
    function permissions(chat,m,promoting,origin) {
        screen(chat,promoting ? 'Назначить администратором' : 'Настроить права',() => memberPage(chat,m,origin));
        dialog.append(node('p',`${m.name} · @${m.login}`));
        const actor = me(chat);
        const admin = promoting || m.role === 'admin';
        const title = promoting && policy.has(actor,'titleAdmin') ? field('Звание · до 24 символов',m.title ?? policy.roles.admin,{caption:true}) : null;
        const checks = [];
        for (const [key,label] of Object.entries(policy.labels)) {
            if (!admin && key !== 'add') continue;
            const row = node('label',label);
            const box = node('input');
            box.type = 'checkbox';
            box.value = key;
            box.disabled = !policy.has(actor,key) && (admin || !m.rights.includes(key));
            box.checked = promoting ? !box.disabled && policy.defaults.includes(key) : m.rights.includes(key);
            checks.push(box);
            row.append(box);
            dialog.append(row);
        }
        dialog.append(button(promoting ? 'Назначить' : 'Сохранить',() => {
            const data = {target:m.login,rights:checks.filter(c => c.checked).map(c => c.value)};
            if (title && title.value !== (m.title ?? policy.roles.admin)) data.title = title.value;
            submit(chat,promoting ? 'promote' : 'rights',data);
        },'primary'));
    }
    function moderation(chat,id) {
        dom.msgContext.querySelector('.group-delete')?.remove();
        if (!id || !chat?.group) return;
        const msg = chat.messages.find(m => m.id === id);
        if (!msg || msg.author === state.currentUser) return;
        const author = chat.group.members.find(m => m.login === msg.author) || {login:msg.author,role:'member'};
        if (!policy.can(me(chat),'moderate',author)) return;
        dom.msgContext.append(button('Удалить для всех',() => {
            closeMsgContext();
            information.confirm('Удалить сообщение для всех?',()=>submit(chat,'moderate',{messageId:id}));
        },'group-delete'));
    }
    socket.on('group_update',data => {
        let chat = getChat(data.id);
        if (!chat) {
            chat = {id:data.id,name:data.name,tags:data.tags,messages:[]};
            state.chats.unshift(chat);
            const radio = node('input');
            radio.type = 'radio';
            radio.name = 'chat';
            radio.id = `chat-${chat.id}`;
            dom.chatRadiosContainer.append(radio);
        }
        chat.group = data.group;
        chat.display_name = data.group.label;
        chat.preview = data.preview;
        if (!getChat(state.currentChatId) && state.chats.length === 1) {
            setCurrentChat(chat.id);
            document.getElementById(`chat-${chat.id}`).checked = true;
            loadHistory(chat);
        } else if (chat.id === state.currentChatId) {
            const top = timeline.scrollTop;
            const bottom = timeline.scrollHeight - top - timeline.clientHeight < 80;
            if (data.messageId) {
                chat.messages = chat.messages.filter(m => m.id !== data.messageId);
                for (const msg of chat.messages) if (msg.reply?.id === data.messageId) msg.reply = null;
                if (state.replyTo?.id === data.messageId) clearReply();
                state.selected.delete(data.messageId);
                applySelection();
            }
            closeMsgContext();
            if (!chat.newer) chat.messages.push(...data.events);
            renderMessages(chat.id);
            setTimelineScroll(bottom ? timeline.scrollHeight : top);
        }
        if (dialog.open && active === chat.id && !data.messageId && !editingDetails) open(chat);
        refreshForwardList();
        renderChatList();
    });
    socket.on('chat_deleted',id => { if (active === id) close(); });
    socket.on('disconnect',() => {
        if (!editingDetails && active != null) close();
    });
    socket.on('loadData',() => {
        if (dialog.open && active != null && !getChat(active)) close();
        else if (dialog.open && active != null && !editingDetails) open(getChat(active));
    });
    return {create:() => picker(null),open,avatar,author,moderation};
})();
