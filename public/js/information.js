const information=(()=>{
    function element(tag,text='',className='') {
        const el=document.createElement(tag);
        el.textContent=text;
        el.className=className;
        return el;
    }

    function panel(title,description='') {
        const dialog=element('dialog','','info-dialog');
        const form=element('form');
        const footer=element('footer');
        const status=element('p');
        status.setAttribute('role','alert');
        dialog.setAttribute('aria-label',title);
        dialog.append(form);
        const header=windowHeader(element('h2',title),()=>dialog.close());
        form.append(header);
        if (description) form.append(element('p',description));
        form.append(status,footer);
        document.body.append(dialog);
        dialog.onclose=()=>dialog.remove();
        dialog.onkeydown=e=>e.stopPropagation();
        function field(label,name,type='text',value='',max=254,optional=false) {
            const wrap=element('label',label);
            const input=element(type==='area' ? 'textarea' : 'input');
            if (type==='area') input.rows=4;
            else input.type=type;
            input.name=name;
            input.required=!optional;
            input.maxLength=max;
            input.value=value;
            if (type==='password') input.autocomplete=name==='password' ? 'current-password' : 'new-password';
            wrap.append(input);
            status.before(wrap);
            return input;
        }
        function action(label,fn,style='primary') {
            const button=element('button',label,style);
            button.type='button';
            button.onclick=async ()=>{
                if (!form.reportValidity()) return;
                status.textContent='';
                for (const b of form.querySelectorAll('button')) b.disabled=true;
                try {
                    const result=await fn(Object.fromEntries(new FormData(form)));
                    if (result!==false) dialog.close();
                } catch (error) {
                    status.textContent=error.message;
                } finally {
                    for (const b of form.querySelectorAll('button')) b.disabled=false;
                }
            };
            footer.append(button);
            return button;
        }
        function show() {
            const cancel=element('button','Отмена');
            cancel.type='button';
            cancel.onclick=()=>dialog.close();
            footer.append(cancel);
            form.onsubmit=e=>e.preventDefault();
            const first=form.querySelector('input:not(:disabled),textarea');
            if (first) first.autofocus=true;
            dialog.showModal();
        }
        return {field,action,show,dialog,status};
    }
    function confirm(title,fn,detail='',label='Удалить') {
        const p=panel(title,detail);
        p.action(label,fn,'danger');
        p.show();
    }
    async function change(chat,action,extra={}) {
        if (!socket.connected || getChat(chat.id)?.name!==chat.name)
            throw Error('Нет подключения или чат изменился.');
        const ok=await socket.timeout(8000).emitWithAck('message_action',{name:chat.name,chatId:chat.id,action,...extra})
            .catch(()=>null);
        if (!ok) throw Error('Действие недоступно. Проверьте соединение и актуальность сообщения.');
        if (action!=='forget') showToast(action==='edit' ? 'Изменения сохранены' : 'Готово');
    }
    function remove(messages) {
        const chat=getChat(state.currentChatId);
        if (!chat || !messages.length) return;
        const ids=messages.map(m=>m.id);
        if (ids.length>50) return showToast('Выберите до 50 сообщений','error');
        const mine=messages.every(m=>m.author===state.currentUser);
        const p=panel(`Удалить сообщения (${ids.length})?`,mine ?
            'При удалении для всех исчезнут и цитаты. Пересланные копии останутся.' :
            'Сообщения останутся у других участников.');
        p.action('Удалить у себя',()=>change(chat,'hide',{ids}),'danger');
        if (mine) p.action('Удалить у всех',()=>change(chat,'remove',{ids}),'danger');
        p.show();
    }
    function edit(message) {
        const chat=getChat(state.currentChatId);
        const edited=message.edited ?? null;
        const p=panel('Изменить сообщение');
        const input=p.field('Текст','text','area',message.text,4000);
        p.action('Сохранить',({text})=>change(chat,'edit',{ids:[message.id],edited,text}));
        p.show();
        input.focus();
        input.setSelectionRange(input.value.length,input.value.length);
    }
    function menu(messages) {
        dom.msgContext.querySelectorAll('.info-action').forEach(el=>el.remove());
        if (!messages.length) return;
        function add(label,fn,style='') {
            const button=element('button',label,'info-action '+style);
            button.onclick=()=>{closeMsgContext(); fn();};
            dom.msgContext.append(button);
        }
        const [msg]=messages;
        if (messages.length===1 && msg.author===state.currentUser && !msg.forward) add('Изменить',()=>edit(msg));
        add('Удалить…',()=>remove(messages),'remove-action');
    }
    $('#selectDelete').onclick=()=>remove(targetMessages());
    for (const [selector,action,title] of [
        ['#clearChatBtn','clear','Очистить историю'],
        ['#deleteChatBtn','forget','Удалить чат и историю'],
    ]) {
        $(selector).onclick=()=>{
            closeMenu();
            const chat=getChat(state.currentChatId);
            if (!chat || chat.group) return;
            confirm(`${title} у себя?`,()=>change(chat,action),
                `«${chat.display_name}». Собеседник сохранит переписку. Восстановить историю у себя будет нельзя.`,
                action==='clear' ? 'Очистить' : 'Удалить');
        };
    }
    socket.on('messages_changed',({name,action,ids=[],message,preview})=>{
        const chat=state.chats.find(c=>c.name===name);
        if (!chat) return;
        chat.preview=preview;
        renderChatList();
        const current=chat.id===state.currentChatId;
        if (!current) {chat.messages=[]; return;}
        closeMsgContext();
        if (action==='clear') {
            clearReply();
            loadHistory(chat);
            return;
        }
        const top=timeline.scrollTop;
        const bottom=timeline.scrollHeight-top-timeline.clientHeight<60;
        const editing=action==='edit';
        if (!editing) chat.messages=chat.messages.filter(m=>!ids.includes(m.id));
        for (const m of chat.messages) {
            if (editing && m.id===message.id) Object.assign(m,message);
            if (!ids.includes(m.reply?.id)) continue;
            if (!editing) m.reply=null;
            else {
                const raw=message.text.replace(/\s+/g,' ').trim();
                m.reply.text=raw.length>200 ? raw.slice(0,199)+'…' : raw;
            }
        }
        if (ids.includes(state.replyTo?.id)) {
            if (!editing) clearReply();
            else state.replyTo.text=dom.replyBarText.textContent=message.text;
        }
        for (const id of ids) state.selected.delete(id);
        applySelection();
        if (!chat.messages.length && !chat.request && preview) return loadHistory(chat);
        renderMessages(chat.id);
        setTimelineScroll(bottom ? timeline.scrollHeight : top);
    });

    async function save(action,revision,data) {
        const response=await fetch('/api/account',{
            method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':$('meta[name=csrf-token]').content},
            body:JSON.stringify({...data,action,revision})
        });
        const result=await response.json().catch(()=>null);
        if (!response.ok || !result) throw Error(result?.error || 'Проверьте подключение или повторите позже.');
        if (result.logout) location.assign('/login');
        else if (!result.sent) showToast('Изменения сохранены');
    }
    function credentials(action) {
        const {revision}=state.profile;
        const email=action==='email';
        const p=panel(email ? 'Смена почты' : 'Смена пароля',email ?
            'На новый адрес придёт код подтверждения.' : 'От 8 символов: заглавная и строчная латинские буквы и цифра. Потребуется повторный вход на всех устройствах.');
        p.field('Текущий пароль','password','password');
        if (!email) p.field('Новый пароль','newPassword','password','',72);
        else {
            p.field('Новая почта','email','email');
            const code=p.field('Код из письма','code','text','',6,true);
            code.autocomplete='one-time-code';
            p.action('Получить код',async data=>{
                await save('code',revision,data);
                p.status.textContent='Код отправлен. Он действует 10 минут.';
                code.focus();
                return false;
            },'');
        }
        p.action('Сохранить',data=>save(action,revision,data));
        p.show();
    }
    $('#editProfile').onclick=()=>{
        const {revision,displayName,username,bio}=state.profile;
        const p=panel('Редактировать профиль','Логин можно изменить раз в 30 дней. После смены войдите заново на всех устройствах.');
        p.field('Имя','displayName','text',displayName,50);
        const login=p.field('Логин','login','text',username,32);
        p.field('О себе · до 250 символов','bio','area',bio || '',500,true);
        const password=p.field('Подтвердите смену логина паролем','password','password');
        login.oninput=()=>{password.disabled=password.parentElement.hidden=login.value.trim().toLowerCase()===username;};
        login.oninput();
        p.action('Сохранить',data=>save('profile',revision,data));
        for (const [key,label] of [['email','Сменить почту'],['password','Сменить пароль']]) {
            const button=p.action(label,()=>{},'');
            button.onclick=()=>{p.dialog.close(); credentials(key);};
        }
        p.show();
    };
    $('#deleteAccount').onclick=()=>{
        const {revision}=state.profile;
        const p=panel('Удалить аккаунт?', 'Все сеансы завершатся. В течение 14 дней можно отменить удаление при входе. Затем профиль и фото будут удалены, сообщения останутся с подписью «Удалённый аккаунт». Сначала передайте владение группами или удалите их.');
        p.field('Текущий пароль','password','password');
        p.action('Запланировать удаление',data=>save('delete',revision,data),'danger');
        p.show();
    };
    socket.on('profile_changed',login=>{
        if (peerDialog.open && peerDialog.dataset.login===login) openPeer(login);
    });
    return {menu,confirm};
})();
