const folderUI = (() => {
    const panel=$('#folderPanel'), body=$('#folderBody'), error=$('#folderError');
    const icons={'all-chats':'Все чаты',friends:'Друзья',family:'Семья',favorites:'Избранное',
        games:'Игры',study:'Учёба',work:'Работа'};
    let editing=false, saving=false, refreshPicker=null;

    function node(tag,cls,text='') {
        const el=document.createElement(tag);
        el.className=cls;
        el.textContent=text;
        return el;
    }
    function button(cls,text,click) {
        const el=node('button',cls,text);
        el.type='button';
        el.onclick=click;
        return el;
    }
    function page(title,editor) {
        editing=editor;
        refreshPicker=null;
        $('#settingsTitle').textContent=title;
        $('#settingsHome').hidden=true;
        $('#settingsBack').hidden=panel.hidden=false;
        body.replaceChildren();
        error.textContent='';
        settingsDialog.scrollTop=0;
        $('#settingsBack').focus();
    }
    function submit(data,revision=state.folderRevision,focusIndex) {
        if (saving) return;
        if (!socket.connected) {
            error.textContent='Нет связи. Повторите после подключения.';
            return;
        }
        saving=body.inert=true;
        error.textContent='';
        const original=body.firstChild;
        socket.timeout(5000).emit('folder_action',{...data,revision},(err,result)=>{
            saving=body.inert=false;
            if (panel.hidden || !settingsDialog.open || original!==body.firstChild) return;
            if (err || !result || result.error) {
                error.textContent=result?.error || 'Не удалось подтвердить сохранение. Проверьте папки.';
                error.scrollIntoView({block:'nearest'});
            } else {
                list();
                if (focusIndex!=null) body.querySelectorAll('.folder-grip')[focusIndex]?.focus();
            }
        });
    }

    function handleFor(row,index,name) {
        const move=target=>{
            if (target===index || target<0 || target>=state.folders.length) return;
            const order=state.folders.map(f=>f.id);
            order.splice(target,0,...order.splice(index,1));
            submit({action:'order',order},state.folderRevision,target);
        };
        const grip=node('span','folder-grip');
        grip.tabIndex=0;
        grip.role='slider';
        grip.setAttribute('aria-label',`Позиция папки «${name}»`);
        grip.setAttribute('aria-valuemin',1);
        grip.setAttribute('aria-valuemax',state.folders.length);
        grip.setAttribute('aria-valuenow',index+1);
        grip.setAttribute('aria-orientation','vertical');
        grip.onkeydown=e=>{
            if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            move(index+(e.key==='ArrowDown'?1:-1));
        };
        grip.onpointerdown=e=>{
            if (e.button!==0 || !e.isPrimary) return;
            grip.setPointerCapture(e.pointerId);
            const rows=[...body.querySelectorAll('.folder-row')];
            let target=index;
            row.classList.add('moving');
            grip.onpointermove=event=>{
                const y=event.clientY;
                const bounds=settingsDialog.getBoundingClientRect();
                if (y<bounds.top+45) settingsDialog.scrollTop-=14;
                if (y>bounds.bottom-45) settingsDialog.scrollTop+=14;
                target=rows.findIndex(item=>item.getBoundingClientRect().bottom>=y);
                if (target<0) target=rows.length-1;
                rows.forEach((item,i)=>item.classList.toggle('drop-target',i===target));
            };
            grip.onlostpointercapture=()=>{
                grip.onpointermove=null;
                row.classList.remove('moving');
                rows.forEach(item=>item.classList.remove('drop-target'));
            };
            grip.onpointerup=()=>move(target);
        };
        return grip;
    }

    function list() {
        page('Папки с чатами',false);
        body.append(button('folder-add','＋ Создать папку',()=>edit()));
        body.append(node('p','folder-help','Перетащите папку за точки слева. Нажмите на название, чтобы изменить папку.'));
        state.folders.forEach((f,i)=>{
            const row=node('div','folder-row');
            const open=button('folder-open','',()=>edit(f));
            const info=node('span','folder-info',f.name);
            const ids=new Set(f.chats);
            const count=state.chats.filter(c=>f.id==='all' || (f.id==='groups' ? c.group : ids.has(c.id))).length;
            info.append(node('small','',`${f.system?'Системная · ':''}Чатов: ${count}`));
            open.append(folderIcon(f.icon),info);
            row.append(handleFor(row,i,f.name),open);
            if (f.system) {
                const toggle=button('folder-toggle','',()=>submit({action:'system',id:f.id,icon:f.icon,hidden:!f.hidden}));
                toggle.role='switch';
                toggle.setAttribute('aria-checked',String(!f.hidden));
                toggle.setAttribute('aria-label',`Показывать «${f.name}»`);
                toggle.title=f.hidden?'Показать':'Скрыть';
                row.append(toggle);
            } else {
                const arrow=node('span','folder-arrow');
                arrow.innerHTML=icon('chevron-right');
                open.append(arrow);
            }
            body.append(row);
        });
    }

    function edit(f={id:null,name:'',icon:'favorites',chats:[]}) {
        const revision=state.folderRevision;
        page(f.system?f.name:f.id?'Изменить папку':'Новая папка',true);
        const form=node('form','folder-form');
        body.append(form);
        const name=node('input','folder-input');
        if (!f.system) {
            const label=node('label','folder-caption','Название');
            name.value=f.name;
            name.maxLength=40;
            name.placeholder='Например, Работа';
            name.required=true;
            label.append(name);
            form.append(label);
        }
        const grid=node('div','folder-icons');
        let selected=f.icon;
        for (const [key,label] of Object.entries(icons)) {
            const choice=button('folder-choice','',()=>{
                selected=key;
                for (const btn of grid.children) btn.setAttribute('aria-pressed',String(btn===choice));
            });
            choice.title=label;
            choice.setAttribute('aria-label',label);
            choice.setAttribute('aria-pressed',String(selected===key));
            choice.append(folderIcon(key));
            grid.append(choice);
        }
        form.append(node('h3','folder-caption','Значок'),grid);
        const checked=new Set(state.chats.filter(c=>f.chats?.includes(c.id)).map(c=>c.id));
        if (f.system) {
            form.append(node('p','folder-help',f.id==='all'?'Все переписки добавляются автоматически.':'Групповые чаты добавляются автоматически.'));
        } else {
            const search=node('input','folder-input');
            search.type='search';
            search.placeholder='Поиск по чатам';
            search.setAttribute('aria-label',search.placeholder);
            const caption=node('h3','folder-caption');
            const count=()=>caption.textContent=`Чаты · выбрано: ${checked.size}`;
            count();
            const chats=node('div','folder-chats');
            const filter=()=>{
                chats.replaceChildren();
                const q=search.value.toLowerCase().trim();
                for (const chat of state.chats) {
                    const detail=chat.group?`Группа · ${chat.group.members.length} уч.`:`@${peerLogin(chat)}`;
                    if (!`${chat.display_name} ${detail}`.toLowerCase().includes(q)) continue;
                    const label=node('label','folder-chat');
                    const avatar=node('span','avatar');
                    if (chat.group) groupUI.avatar(avatar,chat);
                    else avatars.bind(avatar,peerLogin(chat),chat.display_name);
                    const info=node('span','folder-info',chat.display_name);
                    info.append(node('small','',detail));
                    const check=node('input','');
                    check.type='checkbox';
                    check.checked=checked.has(chat.id);
                    check.onchange=()=>{
                        if (check.checked) checked.add(chat.id);
                        else checked.delete(chat.id);
                        count();
                    };
                    label.append(avatar,info,check);
                    chats.append(label);
                }
                if (!chats.children.length) chats.append(node('p','folder-help',q?'Ничего не найдено':'Пока нет чатов'));
            };
            search.oninput=filter;
            refreshPicker=()=>{
                for (const id of checked) if (!getChat(id)) checked.delete(id);
                count();
                filter();
            };
            filter();
            form.append(caption,search,chats);
        }
        const save=node('button','folder-save',f.id?'Сохранить':'Создать папку');
        save.type='submit';
        form.onsubmit=e=>{
            e.preventDefault();
            submit(f.system ? {action:'system',id:f.id,icon:selected,hidden:f.hidden} :
                {action:'save',id:f.id,name:name.value,icon:selected,chats:[...checked]},revision);
        };
        form.append(save);
        if (f.id && !f.system) {
            const remove=button('folder-remove','Удалить папку',()=>{
                const yes=button('folder-remove','Удалить',()=>submit({action:'delete',id:f.id},revision));
                const no=button('folder-add','Отмена',()=>{ confirm.replaceWith(remove); remove.focus(); });
                const confirm=node('div','folder-confirm');
                confirm.append(node('p','folder-help','Удалить папку? Все переписки останутся.'),no,yes);
                remove.replaceWith(confirm);
                no.focus();
            });
            form.append(remove);
        }
    }
    socket.on('folders',({revision,list:folders})=>{
        state.folders=folders;
        state.folderRevision=revision;
        renderFolders();
        if (settingsDialog.open && !panel.hidden && !editing && !saving) list();
    });
    for (const event of ['chat_created','chat_deleted','group_update','loadData']) {
        socket.on(event,()=>{
            if (!settingsDialog.open || panel.hidden || saving) return;
            if (editing) refreshPicker?.();
            else list();
        });
    }
    $('#settingsFolders').onclick=list;
    return {
        create:()=>edit(),
        back(){
            if (editing) return list();
            showSettingsThemes(false);
            $('#settingsFolders').focus();
        }
    };
})();
