    // ====== МАТРИЧНЫЙ ДОЖДЬ ======
    (function(){
        const canvas = document.getElementById('matrix-canvas');
        const ctx = canvas.getContext('2d');
        let w, h, columns, drops;
        const chars = '01アイウエオカキクケコサシスセソタチツテトナニヌネノλΣΔΠφψω{}[]<>/\\';

        function resize(){
            w = canvas.width = window.innerWidth;
            h = canvas.height = window.innerHeight;
            columns = Math.floor(w / 18);
            drops = Array(columns).fill(0).map(()=>Math.random() * -100);
        }
        resize();
        window.addEventListener('resize', resize);

        function draw(){
            ctx.fillStyle = 'rgba(5,7,10,0.06)';
            ctx.fillRect(0, 0, w, h);
            ctx.font = '14px JetBrains Mono, monospace';

            for(let i = 0; i < drops.length; i++){
                const char = chars[Math.floor(Math.random() * chars.length)];
                const x = i * 18;
                const y = drops[i] * 18;

                const gradient = ctx.createLinearGradient(x, y - 20, x, y);
                gradient.addColorStop(0, 'rgba(0,255,156,0)');
                gradient.addColorStop(1, 'rgba(0,255,156,0.9)');
                ctx.fillStyle = gradient;
                ctx.fillText(char, x, y);

                if(y > h && Math.random() > 0.975) drops[i] = 0;
                drops[i]++;
            }
        }
        setInterval(draw, 55);
    })();

    // ====== ЧАСТИЦЫ ======
    (function(){
        const container = document.getElementById('particles');
        for(let i = 0; i < 15; i++){
            const p = document.createElement('div');
            p.className = 'particle';
            p.style.left = Math.random() * 100 + '%';
            p.style.animationDelay = Math.random() * 8 + 's';
            p.style.animationDuration = (6 + Math.random() * 6) + 's';
            const colors = ['var(--accent)', 'var(--accent-2)', 'var(--amber)'];
            const c = colors[Math.floor(Math.random() * colors.length)];
            p.style.background = c;
            p.style.boxShadow = `0 0 8px ${c}`;
            container.appendChild(p);
        }
    })();

    // ====== ПОКАЗАТЬ/СКРЫТЬ ======
    function toggleVisibility(){
        const input = document.getElementById('code-input');
        const btn = document.getElementById('toggle-btn');
        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        btn.classList.toggle('shown', isPassword);
        input.focus();
    }

    // ====== БЕЗ toUpperCase() ======
    const input = document.getElementById('code-input');
    input.addEventListener('input', function(){
        this.classList.remove('error');
        const status = document.getElementById('login-status');
        status.textContent = '';
        status.className = 'term-line';
    });

    // ====== ОТПРАВКА ======
    let judgeApprovalTimer = null;

    async function pollJudgeApproval(password){
        const btn = document.getElementById('login-submit');
        const icon = document.getElementById('btn-icon');
        const text = document.getElementById('btn-text');
        const status = document.getElementById('login-status');

        if(judgeApprovalTimer) clearInterval(judgeApprovalTimer);

        icon.textContent = '⟳';
        icon.className = 'approval-spinner';
        text.textContent = 'ОЖИДАНИЕ ПОДТВЕРЖДЕНИЯ';
        btn.disabled = true;
        btn.classList.add('approval-wait');
        status.innerHTML = '<span class="prompt">&gt;</span> IP-адрес отправлен на подтверждение администратору';
        status.className = 'term-line approval';

        const formData = new FormData();
        formData.set('password', password);

        const checkStatus = async () => {
            try{
                const res = await fetch('/api/judge-ip/status', {
                    method: 'POST',
                    body: formData,
                    credentials: 'same-origin'
                });

                if(res.ok){
                    clearInterval(judgeApprovalTimer);
                    judgeApprovalTimer = null;
                    icon.textContent = '✓';
                    icon.className = '';
                    text.textContent = 'ПОДТВЕРЖДЕНО';
                    status.innerHTML = '<span class="prompt">&gt;</span> доступ подтверждён ✓';
                    status.className = 'term-line success';
                    setTimeout(()=>{ window.location.href = '/staff'; }, 500);
                    return 'approved';
                }

                let msg = '';
                try{
                    const err = await res.json();
                    msg = err.detail || '';
                } catch(_){}

                if(res.status === 403 || msg.toLowerCase().includes('отклон')) {
                    clearInterval(judgeApprovalTimer);
                    judgeApprovalTimer = null;
                    btn.disabled = false;
                    btn.classList.remove('approval-wait');
                    icon.textContent = '🔓';
                    icon.className = '';
                    text.textContent = 'ВОЙТИ В СИСТЕМУ';
                    status.innerHTML = `<span class="prompt" style="color:var(--danger)">&gt;</span> ${msg || 'вход отклонён'}`;
                    status.className = 'term-line error';
                    input.classList.add('error');
                    return 'rejected';
                }
                return 'pending';
            } catch(err){
                console.error(err);
                return 'pending';
            }
        };

        const firstStatus = await checkStatus();
        if(firstStatus === 'pending'){
            judgeApprovalTimer = setInterval(checkStatus, 2000);
        }
    }

    document.getElementById('login-form').addEventListener('submit', async function(e){
        e.preventDefault();
        const form = this;
        const btn = document.getElementById('login-submit');
        const icon = document.getElementById('btn-icon');
        const text = document.getElementById('btn-text');
        const status = document.getElementById('login-status');
        const formData = new FormData(form);

        btn.disabled = true;
        icon.textContent = '⟳';
        text.textContent = 'ПРОВЕРКА...';
        status.innerHTML = '<span class="prompt">&gt;</span> аутентификация...';

        try{
            const res = await fetch('/api/login', {
                method: 'POST',
                body: formData,
                credentials: 'same-origin'
            });

            if(res.ok){
                const data = await res.json().catch(()=>({}));
                status.innerHTML = '<span class="prompt">&gt;</span> доступ разрешён ✓';
                status.className = 'term-line success';
                icon.textContent = '✓';
                text.textContent = 'УСПЕХ';

                setTimeout(()=>{
                    if(data.role === 'admin') window.location.href = '/admin';
                    else if(data.role === 'judge') window.location.href = '/staff';
                    else window.location.href = '/team';
                }, 500);
                return;
            }

            let msg = 'неверный код · доступ запрещён';
            let details = null;
            try{
                const err = await res.json();
                details = err.detail || null;
                if(err.detail) msg = err.detail;
            } catch(_){}

            if(res.status === 403 && (
                msg.toLowerCase().includes('ожидает подтверждения') ||
                msg.toLowerCase().includes('новый ip')
            )) {
                status.innerHTML = '<span class="prompt">&gt;</span> переход на страницу подтверждения IP...';
                status.className = 'term-line approval';
                setTimeout(()=>{ window.location.href = '/judge-ip-pending'; }, 300);
                return;
            }

            input.classList.add('error');
            status.innerHTML = `<span class="prompt" style="color:var(--danger)">&gt;</span> ${msg}`;
            status.className = 'term-line error';
            btn.disabled = false;
            icon.textContent = '🔓';
            text.textContent = 'ВОЙТИ В СИСТЕМУ';
            input.focus();
            input.select();
        } catch(err){
            console.error(err);
            status.innerHTML = '<span class="prompt">&gt;</span> ошибка сети';
            status.className = 'term-line error';
            btn.disabled = false;
            icon.textContent = '🔓';
            text.textContent = 'ВОЙТИ В СИСТЕМУ';
        }
    });

    // ====== ГОРЯЧАЯ КЛАВИША ======
    document.addEventListener('keydown', function(e){
        if((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v'){
            if(document.activeElement === input){
                e.preventDefault();
                const btn = document.getElementById('toggle-btn');
                if(input.type === 'password'){
                    input.type = 'text';
                    btn.classList.add('shown');
                    setTimeout(()=>{
                        input.type = 'password';
                        btn.classList.remove('shown');
                    }, 2000);
                }
            }
        }
    });
