    // ====== ТЕРМИНАЛ ======
    (function(){
        const body = document.getElementById('terminal-body');
        const lines = [
            {t:'<span class="prompt">$</span> init registration_protocol', d:0},
            {t:'<span class="comment">// загрузка модулей...</span>', d:400},
            {t:'<span class="ok">[OK]</span> crypto_module loaded', d:900},
            {t:'<span class="ok">[OK]</span> user_database connected', d:1300},
            {t:'<span class="ok">[OK]</span> team_allocator ready', d:1700},
            {t:'', d:2000},
            {t:'<span class="warn">[INFO]</span> email auto-generated', d:2200},
            {t:'<span class="comment">// для совместимости с системой</span>', d:2600},
            {t:'', d:2900},
            {t:'<span class="prompt">$</span> awaiting user input...', d:3200},
        ];

        lines.forEach(l => {
            setTimeout(() => {
                const div = document.createElement('div');
                div.className = 'terminal-line';
                div.innerHTML = l.t || '&nbsp;';
                body.appendChild(div);
            }, l.d);
        });

        const start = Date.now();
        setInterval(() => {
            const s = Math.floor((Date.now() - start) / 1000);
            const h = String(Math.floor(s / 3600)).padStart(2, '0');
            const m = String(Math.floor(s / 60) % 60).padStart(2, '0');
            const sec = String(s % 60).padStart(2, '0');
            document.getElementById('terminal-time').textContent = `${h}:${m}:${sec}`;
        }, 1000);
    })();

    // ====== ОТПРАВКА ФОРМЫ ======
    async function submitReg(e){
        e.preventDefault();

        const form = document.getElementById('reg-form');
        const btn = document.getElementById('reg-submit');
        const btnIcon = document.getElementById('reg-btn-icon');
        const btnText = document.getElementById('reg-btn-text');
        const status = document.getElementById('reg-status');
        const errorBox = document.getElementById('reg-error');
        const termBody = document.getElementById('terminal-body');

        errorBox.style.display = 'none';
        document.querySelectorAll('.reg-input').forEach(i => i.classList.remove('error'));

        btn.disabled = true;
        btnIcon.textContent = '⟳';
        btnText.textContent = 'ОТПРАВКА...';
        status.innerHTML = '<span class="prompt">&gt;</span> отправка...';

        termBody.appendChild(Object.assign(document.createElement('div'), {
            className: 'terminal-line',
            innerHTML: '<span class="prompt">$</span> submit --user'
        }));
        setTimeout(() => {
            termBody.appendChild(Object.assign(document.createElement('div'), {
                className: 'terminal-line',
                innerHTML: '<span class="comment">// обработка запроса...</span>'
            }));
        }, 300);

        try{
            const formData = new FormData(form);
            const fakeEmail = `user_${Math.random().toString(36).slice(2,10)}@mivlgu.local`;
            formData.append('email', fakeEmail);

            const res = await fetch('/api/public/register', {
                method: 'POST',
                body: formData,
                credentials: 'same-origin'
            });

            if(!res.ok){
                let msg = 'ошибка регистрации';
                try{
                    const err = await res.json();
                    msg = err.detail || msg;
                } catch(_){}
                throw new Error(msg);
            }

            const data = await res.json();

            termBody.appendChild(Object.assign(document.createElement('div'), {
                className: 'terminal-line',
                innerHTML: '<span class="ok">[OK]</span> user registered'
            }));
            termBody.appendChild(Object.assign(document.createElement('div'), {
                className: 'terminal-line',
                innerHTML: `<span class="ok">[OK]</span> code: ${data.login_code}`
            }));

            // Сохраняем код для возможного retry
            window._lastLoginCode = data.login_code;

            // ====== АВТО-ВХОД ======
            await performAutoLogin(data);

        } catch(err){
            console.error(err);
            errorBox.textContent = err.message || 'ошибка сети';
            errorBox.style.display = 'flex';
            btn.disabled = false;
            btnIcon.textContent = '▶';
            btnText.textContent = 'ЗАРЕГИСТРИРОВАТЬСЯ';
            status.textContent = '';

            termBody.appendChild(Object.assign(document.createElement('div'), {
                className: 'terminal-line',
                innerHTML: `<span style="color:var(--danger)">[FAIL]</span> ${err.message}`
            }));
        }

        return false;
    }

    // ====== АВТО-ВХОД В СИСТЕМУ ======
    async function performAutoLogin(data){
        const termBody = document.getElementById('terminal-body');

        termBody.appendChild(Object.assign(document.createElement('div'), {
            className: 'terminal-line',
            innerHTML: '<span class="cyan">[AUTO]</span> initiating login...'
        }));

        // Показываем экран авто-входа
        document.getElementById('reg-grid').style.display = 'none';
        document.getElementById('auto-login-panel').style.display = 'block';
        document.getElementById('reg-code-preview').textContent = data.login_code;

        if(data.team_name){
            document.getElementById('team-name').textContent = data.team_name;
            document.getElementById('team-size').textContent =
                `${data.team_size || '?'} / ${data.team_max || '?'}`;
            document.getElementById('team-info').style.display = 'flex';
        }

        try{
            // Отправляем код как password (как требует бэкенд)
            const loginForm = new FormData();
            loginForm.append('password', data.login_code);

            const res = await fetch('/api/login', {
                method: 'POST',
                body: loginForm,
                credentials: 'same-origin'
            });

            if(res.ok){
                const loginData = await res.json().catch(() => ({}));

                termBody.appendChild(Object.assign(document.createElement('div'), {
                    className: 'terminal-line',
                    innerHTML: '<span class="ok">[OK]</span> authentication success'
                }));
                termBody.appendChild(Object.assign(document.createElement('div'), {
                    className: 'terminal-line',
                    innerHTML: `<span class="ok">[OK]</span> redirect → /team`
                }));

                document.getElementById('auto-login-status').innerHTML =
                    '<span style="color:var(--accent)">доступ разрешён ✓ · перенаправление...</span>';

                setTimeout(() => {
                    window.location.href = '/team';
                }, 800);
            } else {
                throw new Error('login_failed');
            }
        } catch(err){
            console.error('Auto-login failed:', err);

            termBody.appendChild(Object.assign(document.createElement('div'), {
                className: 'terminal-line',
                innerHTML: '<span style="color:var(--danger)">[FAIL]</span> auto-login failed'
            }));
            termBody.appendChild(Object.assign(document.createElement('div'), {
                className: 'terminal-line',
                innerHTML: '<span class="warn">[FALLBACK]</span> manual login required'
            }));

            // Показываем fallback-экран с кодом и кнопкой ручного входа
            document.getElementById('auto-login-panel').style.display = 'none';
            document.getElementById('success-panel').style.display = 'block';
            document.getElementById('reg-code').textContent = data.login_code;
            document.getElementById('retry-btn').style.display = 'inline-flex';
        }
    }

    // ====== RETRY АВТО-ВХОДА ======
    function retryAutoLogin(){
        if(!window._lastLoginCode){
            alert('Код не найден. Пожалуйста, войдите вручную.');
            return;
        }
        document.getElementById('success-panel').style.display = 'none';
        document.getElementById('auto-login-panel').style.display = 'block';
        document.getElementById('auto-login-status').textContent = 'повторная попытка...';
        performAutoLogin({login_code: window._lastLoginCode});
    }

    function copyCode(){
        const code = document.getElementById('reg-code').textContent.trim();
        if(!code || code.startsWith('—')) return;
        navigator.clipboard.writeText(code).then(() => {
            const hint = document.getElementById('copy-hint');
            hint.textContent = '✓ СКОПИРОВАНО!';
            hint.classList.add('ok');
            setTimeout(() => {
                hint.textContent = 'нажмите, чтобы скопировать';
                hint.classList.remove('ok');
            }, 1800);
        });
    }
