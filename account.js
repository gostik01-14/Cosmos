const bcrypt=require('bcrypt');
const {randomInt}=require('node:crypto');
const nodemailer=require('nodemailer');

module.exports=function account(db,validate,notify) {
    const codes=new Map();
    const mail=process.env.SMTP_URL && nodemailer.createTransport(process.env.SMTP_URL);
    return async (req,res)=>{
        const fail=error=>res.status(400).json({error});
        if (!db.validSession(req.session.user)) return res.sendStatus(401);
        const user=db.findUserByLoginOrEmail(req.session.user.username);
        const {action,revision,password,newPassword,code}=req.body;
        const value=key=>typeof req.body[key]==='string' ? req.body[key].trim() : '';
        const login=value('login').toLowerCase();
        const displayName=value('displayName');
        const bio=value('bio');
        const email=value('email').toLowerCase();
        if (revision!==user.revision) return fail('Профиль изменился. Откройте форму заново.');
        try {
            if (action!=='profile' || login!==user.username) {
                if (typeof password!=='string' || !await bcrypt.compare(password,user.password_hash))
                    return fail('Проверьте текущий пароль.');
            }
            const errors=action==='delete' ? [] : validate({
                displayName:action==='profile' ? displayName : user.display_name,
                login:action==='profile' ? login : user.username,
                email:['email','code'].includes(action) ? email : user.email,
                password:typeof newPassword==='string' ? newPassword : '',
            },action==='password');
            if (errors.length) return fail(errors.join('. '));
            if ([...bio].length>250) return fail('О себе — до 250 символов.');
            if (action==='code') {
                if (/[<>,;:"\\]/.test(email)) return fail('Укажите один почтовый адрес.');
                if (!mail || !process.env.SMTP_FROM) return fail('Отправка почты на сервере не настроена.');
                if (db.checkEmail(email)) return fail('Адрес уже используется.');
                const pin=String(randomInt(100000,1000000));
                const ticket={pin,email,revision,expires:Date.now()+600000,tries:5};
                codes.set(user.id,ticket);
                setTimeout(()=>{if (codes.get(user.id)===ticket) codes.delete(user.id);},600000).unref();
                await mail.sendMail({from:process.env.SMTP_FROM,to:{address:email},subject:'Подтверждение почты Cosmos',
                    text:`Код: ${pin}. Действует 10 минут.`});
                return res.json({sent:true});
            }
            if (action==='email') {
                const ticket=codes.get(user.id);
                if (!ticket || ticket.expires<=Date.now() || ticket.revision!==revision ||
                    ticket.email!==email || ticket.tries--<=0 || ticket.pin!==code)
                    return fail('Неверный или просроченный код.');
                codes.delete(user.id);
            }
            if (action==='password' && (typeof newPassword!=='string' || Buffer.byteLength(newPassword)>72))
                return fail('Пароль должен занимать до 72 байт.');
            const hash=action==='password' ? await bcrypt.hash(newPassword,12) : null;
            if (!db.validSession(req.session.user)) return res.sendStatus(401);
            const logout=db.updateAccount(user,{action,login,displayName,bio,email,hash});
            res.json({logout});
            notify(user,action,logout,login!==user.username || displayName!==user.display_name);
        } catch (err) {
            if (!res.headersSent) fail(err.expose ? err.message : 'Операция не выполнена. Проверьте данные и соединение.');
        }
    };
};
