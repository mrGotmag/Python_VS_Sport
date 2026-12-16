    // ====== МАТРИЧНЫЙ ДОЖДЬ (янтарный) ======
    (function(){
        const canvas = document.getElementById('matrix-canvas');
        const ctx = canvas.getContext('2d');
        let w, h, columns, drops;
        const chars = '01アイウエオカキクケコサシスセソタチツテトナニヌネノλΣΔΠφψω{}[]<>/\\';

        function resize(){
            w = canvas.width = window.innerWidth;
            h = canvas.height = window.innerHeight;
            columns = Math.floor(w / 18);
            drops = Array(columns).fill(0).map(() => Math.random() * -100);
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
                gradient.addColorStop(0, 'rgba(255,179,71,0)');
                gradient.addColorStop(1, 'rgba(255,179,71,0.9)');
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
            const colors = ['var(--amber)', '#ffd700', 'var(--accent)'];
            const c = colors[Math.floor(Math.random() * colors.length)];
            p.style.background = c;
            p.style.boxShadow = `0 0 8px ${c}`;
            container.appendChild(p);
        }
    })();

    // ====== ПОКАЗАТЬ/СКРЫТЬ ======
    function toggleVisibility(){
        const input = document.getElementById('setup-input');
        const btn = document.getElementById('toggle-btn');
        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';
        btn.classList.toggle('shown', isPassword);
        input.focus();
    }

    // ====== ИНДИКАТОР СЛОЖНОСТИ ======
    const input = document.getElementById('setup-input');
    const strengthFill = document.getElementById('strength-fill');
    const strengthText = document.getElementById('strength-text');
    const status = document.getElementById('setup-status');

    input.addEventListener('input', function(){
        this.classList.remove('error');
        status.textContent = '';
        status.className = 'term-line';

        const val = this.value;
        let score = 0;
        if (val.length >= 5) score++;
        if (val.length >= 8) score++;
        if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score++;
        if (/\d/.test(val)) score++;
        if (/[^A-Za-z0-9]/.test(val)) score++;

        strengthFill.className = 'strength-fill';
        if (val.length === 0) {
            strengthText.textContent = '—';
        } else if (score <= 2) {
            strengthFill.classList.add('weak');
            strengthText.textContent = 'СЛАБЫЙ';
            strengthText.style.color = 'var(--danger)';
        } else if (score <= 3) {
            strengthFill.classList.add('medium');
            strengthText.textContent = 'СРЕДНИЙ';
            strengthText.style.color = 'var(--amber)';
        } else {
            strengthFill.classList.add('strong');
            strengthText.textContent = 'НАДЁЖНЫЙ';
            strengthText.style.color = 'var(--accent)';
        }
    });

    // ====== ОТПРАВКА ======
    async function submitSetup(e){
        e.preventDefault();

        const form = document.getElementById('setup-form');
        const btn = document.getElementById('setup-submit');
        const btnIcon = document.getElementById('btn-icon');
        const btnText = document.getElementById('btn-text');

        const pwd = input.value.trim();
        if (pwd.length < 5) {
            input.classList.add('error');
            status.innerHTML = '<span class="prompt" style="color:var(--danger)">&gt;</span> пароль должен быть не короче 5 символов';
            status.className = 'term-line error';
            return false;
        }

        btn.disabled = true;
        btnIcon.textContent = '⟳';
        btnText.textContent = 'СОЗДАНИЕ...';
        status.innerHTML = '<span class="prompt">&gt;</span> инициализация системы...';
        status.className = 'term-line';

        try {
            const formData = new FormData(form);
            const res = await fetch('/api/setup', {
                method: 'POST',
                body: formData,
                credentials: 'same-origin'
            });

            if (res.ok) {
                status.innerHTML = '<span class="prompt">&gt;</span> администратор создан ✓ · перенаправление...';
                status.className = 'term-line success';
                btnIcon.textContent = '✓';
                btnText.textContent = 'УСПЕХ';

                setTimeout(() => {
                    window.location.href = '/';
                }, 1200);
            } else {
                let msg = 'ошибка создания';
                try {
                    const err = await res.json();
                    msg = err.detail || msg;
                } catch(_) {}
                throw new Error(msg);
            }
        } catch (err) {
            console.error(err);
            input.classList.add('error');
            status.innerHTML = `<span class="prompt" style="color:var(--danger)">&gt;</span> ${err.message}`;
            status.className = 'term-line error';
            btn.disabled = false;
            btnIcon.textContent = '🔐';
            btnText.textContent = 'СОЗДАТЬ АДМИНИСТРАТОРА';
            input.focus();
        }

        return false;
    }
