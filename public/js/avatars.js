const avatars = (() => {
    const cache = new Map(), pending = new Set(), loading = new Set();
    const dialog = $('#avatarDialog'), actions = $('#avatarActions');
    const notice = dialog.querySelector('p');
    let busy = false;
    const url = key => `/api/avatars/${encodeURIComponent(key)}`;
    const photo = (key,id,size) => `${url(key)}/${id}/${size}`;
    const group = key => key.startsWith('group:');
    function current(key) {
        return group(key) ? state.chats.find(c => c.name === key)?.group?.avatar : cache.get(key);
    }
    function flush() {
        if (!socket.connected) return;
        const keys = [...pending];
        pending.clear();
        while (keys.length) {
            const batch = keys.splice(0,200);
            batch.forEach(key => loading.add(key));
            socket.timeout(8000).emit('avatar_watch',batch,(err,rows) => {
                batch.forEach(key => loading.delete(key));
                if (err || !rows) return;
                const changed = new Set();
                for (const [key,id] of rows) {
                    if (cache.has(key)) continue;
                    cache.set(key,id);
                    changed.add(key);
                }
                refresh(changed);
            });
        }
    }
    function paint(el) {
        const {avatar:key, fallback} = el.dataset;
        const id = key && current(key);
        const full = el.matches('.profile-avatar, #groupDialog .group-avatar');
        const src = id && photo(key,id,full ? 'full' : 'small');
        if (el.dataset.manage != null) {
            const edit = el.dataset.manage === 'edit';
            el.disabled = !edit && !id;
            el.setAttribute('aria-label',edit ? 'Изменить фотографию' : 'Посмотреть фотографию');
        }
        if (!src) {
            el.textContent = fallback;
            if (key && !group(key) && !cache.has(key) && !loading.has(key)) {
                if (!pending.size) queueMicrotask(flush);
                pending.add(key);
            }
            return;
        }
        if (el.firstElementChild?.getAttribute('src') === src) return;
        const img = new Image();
        img.alt = '';
        img.className = 'avatar-photo';
        img.onerror = () => { if (img.parentNode === el) el.textContent = el.dataset.fallback; };
        img.src = src;
        el.replaceChildren(img);
    }
    function bind(el,key,name,manage) {
        el.dataset.avatar = key || '';
        el.dataset.fallback = initials(name || '');
        if (manage) {
            el.dataset.manage = manage;
            el.onclick = () => menu(key,manage === 'edit');
        }
        paint(el);
        return el;
    }
    function refresh(keys) {
        for (const el of $$('[data-avatar]')) if (keys.has(el.dataset.avatar)) paint(el);
    }
    socket.on('connect',() => {
        cache.clear();
        pending.clear();
        loading.clear();
        for (const el of $$('[data-avatar]')) if (!group(el.dataset.avatar)) paint(el);
    });
    socket.on('disconnect',() => {
        if (dialog.open && dialog.dataset.key && !busy) dialog.close();
    });
    socket.on('avatar_changed',({key,id}) => {
        if (group(key)) {
            const chat = state.chats.find(c => c.name === key);
            if (chat?.group) chat.group.avatar = id;
        } else cache.set(key,id);
        refresh(new Set([key]));
        if (dialog.open && dialog.dataset.key === key && !busy && !actions.querySelector('canvas')) dialog.close();
    });
    socket.on('chat_deleted',id => {
        if (dialog.open && dialog.dataset.chat === String(id)) dialog.close();
    });

    dialog.onkeydown = e => e.stopPropagation();
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    $('#avatarCancel').onclick = () => dialog.close();
    dialog.addEventListener('close',() => { if (!dialog.open) actions.replaceChildren(); });
    function button(text,click,cls='') {
        const el = document.createElement('button');
        el.type = 'button';
        el.textContent = text;
        el.className = cls;
        el.onclick = click;
        actions.append(el);
        return el;
    }
    function screen(title) {
        $('#avatarTitle').textContent = title;
        notice.textContent = '';
        actions.replaceChildren();
        if (!dialog.open) dialog.showModal();
    }
    async function upload(key,draft) {
        const headers = {'x-csrf-token': $('meta[name="csrf-token"]').content};
        if (draft) {
            headers['Content-Type'] = 'application/octet-stream';
            headers['X-Avatar-Crop'] = JSON.stringify(draft.crop);
        }
        const res = await fetch(url(key),{method:draft ? 'PUT' : 'DELETE',headers,body:draft?.file});
        if (!res.ok) throw new Error(({
            401:'Войдите снова.',403:'Нет прав на изменение фотографии.',
            409:'Данные изменились. Откройте профиль заново.',
            413:'Максимальный размер — 5 МБ.',422:'Проверьте формат и размер изображения (до 25 Мп).',
            429:'Слишком много попыток. Попробуйте через минуту.'
        })[res.status] || 'Не удалось сохранить фотографию.');
    }
    async function save(key,draft,onDraft) {
        if (busy) return;
        busy = true;
        dialog.querySelectorAll('button').forEach(b => b.disabled = true);
        notice.textContent = 'Сохранение…';
        try {
            if (onDraft) onDraft(draft);
            else await upload(key,draft);
            dialog.close();
        } catch (e) {
            notice.textContent = e instanceof TypeError ? 'Проверьте соединение и повторите.' : e.message;
        } finally {
            busy = false;
            dialog.querySelectorAll('button').forEach(b => b.disabled = false);
        }
    }
    function menu(key,edit,draft,onDraft) {
        const id = key && current(key);
        dialog.dataset.key = key || '';
        dialog.dataset.chat = state.chats.find(c => c.name === key)?.id ?? '';
        screen('Фотография');
        function view() {
            screen('Фотография');
            const img = new Image();
            img.alt = 'Аватар';
            img.src = draft?.preview || photo(key,id,'full');
            actions.append(img);
        }
        if (!edit) return view();
        if (id || draft) button('Посмотреть',view);
        const file = document.createElement('input');
        file.type = 'file';
        file.hidden = true;
        file.accept = 'image/jpeg,image/png,image/webp';
        actions.append(file);
        file.onchange = async () => {
            const source = file.files[0];
            file.value = '';
            if (!source) return;
            if (!file.accept.split(',').includes(source.type) || source.size > 5*1024*1024) {
                notice.textContent = 'Выберите JPG, PNG или WebP до 5 МБ.';
                return;
            }
            const img = new Image();
            img.src = URL.createObjectURL(source);
            try {
                await img.decode();
                if (!file.isConnected || !dialog.open) return;
                if (img.naturalWidth * img.naturalHeight > 25000000) throw new Error();
                crop(img,source,result => save(key,result,onDraft));
            } catch {
                notice.textContent = 'Не удалось открыть фото. Выберите изображение до 25 Мп.';
            } finally { URL.revokeObjectURL(img.src); }
        };
        button('Загрузить фотографию',() => file.click(),'primary');
        if (id || draft) button('Удалить',() => {
            screen('Удалить фотографию?');
            button('Удалить',() => save(key,null,onDraft),'danger');
        },'danger');
        actions.firstElementChild?.focus();
    }
    function crop(img,file,done) {
        screen('Изменить фотографию');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 512;
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label','Перемещайте фотографию пальцем, мышью или стрелками');
        const ctx = canvas.getContext('2d');
        const zoom = document.createElement('input');
        zoom.type = 'range';
        zoom.min = 1; zoom.max = 5; zoom.step = .01; zoom.value = 1;
        zoom.setAttribute('aria-label','Масштаб');
        actions.append(canvas,zoom);
        const w = img.naturalWidth, h = img.naturalHeight, min = Math.min(w,h);
        let cx = w/2, cy = h/2, side, drag;
        function draw() {
            side = min / zoom.value;
            cx = Math.max(side/2,Math.min(w-side/2,cx));
            cy = Math.max(side/2,Math.min(h-side/2,cy));
            ctx.clearRect(0,0,512,512);
            ctx.drawImage(img,cx-side/2,cy-side/2,side,side,0,0,512,512);
        }
        zoom.oninput = draw;
        canvas.onpointerdown = e => {
            if (!e.isPrimary) return;
            canvas.setPointerCapture(e.pointerId);
            drag = e;
        };
        canvas.onlostpointercapture = () => { drag = null; };
        canvas.onpointermove = e => {
            if (!drag || drag.pointerId !== e.pointerId) return;
            cx -= (e.clientX-drag.clientX)*side/canvas.clientWidth;
            cy -= (e.clientY-drag.clientY)*side/canvas.clientHeight;
            drag = e;
            draw();
        };
        canvas.onkeydown = e => {
            if (!e.key.startsWith('Arrow')) return;
            e.preventDefault();
            cx += ((e.key === 'ArrowLeft')-(e.key === 'ArrowRight'))*side/40;
            cy += ((e.key === 'ArrowUp')-(e.key === 'ArrowDown'))*side/40;
            draw();
        };
        button('Сохранить',() => done({file,preview:canvas.toDataURL('image/webp'),
            crop:{x:(cx-side/2)/w,y:(cy-side/2)/h,size:side/min}}),'primary');
        draw();
        canvas.focus();
    }
    return {bind,menu,upload};
})();
