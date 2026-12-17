    // ====== СОСТОЯНИЕ ======
    const state = {
        team: null,
        global: null,
        tasks: [],
        participantId: null,
        teamId: null,
        currentTaskId: null,
        currentTask: null,
        ws: null,
        timerInterval: null,
        phaseDuration: 0,
    };

    let editor = null;

    const pythonMethods = {
        str: ['capitalize', 'casefold', 'center', 'count', 'endswith', 'find', 'format',
              'index', 'isalnum', 'isalpha', 'isascii', 'isdecimal', 'isdigit', 'isidentifier',
              'islower', 'isnumeric', 'isprintable', 'isspace', 'istitle', 'isupper', 'join',
              'lower', 'lstrip', 'partition', 'removeprefix', 'removesuffix', 'replace',
              'rfind', 'rindex', 'rjust', 'rpartition', 'rsplit', 'rstrip', 'split',
              'splitlines', 'startswith', 'strip', 'swapcase', 'title', 'upper', 'zfill'],
        list: ['append', 'clear', 'copy', 'count', 'extend', 'index', 'insert', 'pop',
               'remove', 'reverse', 'sort'],
        tuple: ['count', 'index'],
        dict: ['clear', 'copy', 'fromkeys', 'get', 'items', 'keys', 'pop', 'popitem',
               'setdefault', 'update', 'values'],
        set: ['add', 'clear', 'copy', 'difference', 'difference_update', 'discard',
              'intersection', 'intersection_update', 'isdisjoint', 'issubset',
              'issuperset', 'pop', 'remove', 'symmetric_difference',
              'symmetric_difference_update', 'union', 'update'],
        int: ['as_integer_ratio', 'bit_count', 'bit_length', 'conjugate', 'to_bytes'],
        float: ['as_integer_ratio', 'conjugate', 'fromhex', 'hex', 'is_integer'],
    };

    function inferExpressionType(expression){
        const value = expression.trim();
        if(/^(['"]).*\1$/.test(value) || /^input\s*\(/.test(value)) return 'str';
        if(/^(?:f|r|b|u)?(['"])/i.test(value)) return 'str';
        if(/^\.?\d+\.\d+/.test(value) || /^float\s*\(/.test(value)) return 'float';
        if(/^(?:int|len|sum)\s*\(/.test(value) || /^\d+$/.test(value)) return 'int';
        if(/^bool\s*\(/.test(value) || /^(?:True|False)\b/.test(value)) return 'bool';
        if(/^(?:list\s*\(|\[)/.test(value) || /\.split\s*\(/.test(value)) return 'list';
        if(/^(?:dict\s*\(|\{.*:)/s.test(value)) return 'dict';
        if(/^set\s*\(/.test(value) || /^\{\s*[^}:]+\s*\}$/.test(value)) return 'set';
        if(/^(?:tuple\s*\(|\()/.test(value)) return 'tuple';
        return null;
    }

    function inferVariableType(cm, name, lineNumber){
        const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const assignment = new RegExp(`^\\s*${escapedName}\\s*(?::[^=]+)?=\\s*(.+)$`);
        for(let line = lineNumber; line >= 0; line--){
            const text = cm.getLine(line).slice(0, line === lineNumber ? cm.getCursor().ch : undefined);
            const match = text.match(assignment);
            if(match) return inferExpressionType(match[1]);
        }
        return null;
    }

    function getDeclaredSymbols(source){
        const symbols = new Set();
        const declarations = /(?:\b(?:async\s+)?def|\bclass|\bfor|\bimport|\bas)\s+([A-Za-z_]\w*)|^\s*([A-Za-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/gm;
        let match;
        while((match = declarations.exec(source))){
            symbols.add(match[1] || match[2]);
        }

        const parameters = /\b(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(([^)]*)\)/g;
        while((match = parameters.exec(source))){
            for(const parameter of match[1].split(',')){
                const name = parameter.trim().match(/^\*{0,2}([A-Za-z_]\w*)/);
                if(name) symbols.add(name[1]);
            }
        }
        return [...symbols];
    }

    function getObjectAttributes(source, objectName){
        const escapedName = objectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const attributes = new Set();
        const pattern = new RegExp(`\\b${escapedName}\\s*\\.\\s*([A-Za-z_]\\w*)`, 'g');
        let match;
        while((match = pattern.exec(source))) attributes.add(match[1]);
        return [...attributes];
    }

    function pythonHint(cm){
        const cursor = cm.getCursor();
        const line = cm.getLine(cursor.line);
        const beforeCursor = line.slice(0, cursor.ch);
        const token = cm.getTokenAt(cursor);
        if(token.type && /string|comment/.test(token.type)) return null;

        const member = beforeCursor.match(/([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)?$/);
        const source = cm.getValue();
        let prefix;
        let from;
        let candidates;

        if(member){
            const objectName = member[1];
            prefix = member[2] || '';
            from = CodeMirror.Pos(cursor.line, cursor.ch - prefix.length);
            const type = inferVariableType(cm, objectName, cursor.line);
            candidates = [
                ...(pythonMethods[type] || []),
                ...getObjectAttributes(source, objectName),
            ];
        } else {
            const tokenIsWord = token.start < cursor.ch && /^[A-Za-z_]\w*$/.test(token.string);
            from = CodeMirror.Pos(cursor.line, tokenIsWord ? token.start : cursor.ch);
            prefix = tokenIsWord ? line.slice(token.start, cursor.ch) : '';
            candidates = [
                ...(cm.getHelper(cursor, 'hintWords') || []),
                ...getDeclaredSymbols(source),
            ];
        }

        const uniqueCandidates = [...new Set(candidates)]
            .filter(candidate => candidate.toLowerCase().startsWith(prefix.toLowerCase()))
            .sort((a, b) => a.localeCompare(b));

        return {
            list: uniqueCandidates,
            from,
            to: CodeMirror.Pos(cursor.line, token.start < cursor.ch ? token.end : cursor.ch),
        };
    }

    // ====== CODEMIRROR ======
    function initEditor(){
        const textarea = document.getElementById('code-editor');
        editor = CodeMirror.fromTextArea(textarea, {
            mode: 'python',
            theme: 'default',
            lineNumbers: true,
            matchBrackets: true,
            autoCloseBrackets: true,
            styleActiveLine: true,
            indentUnit: 4,
            tabSize: 4,
            indentWithTabs: false,
            lineWrapping: false,
            extraKeys: {
                'Ctrl-Space': 'autocomplete',
                'Cmd-Space': 'autocomplete',
                'Tab': (cm) => {
                    if(cm.somethingSelected()) cm.indentSelection('add');
                    else cm.replaceSelection('    ', 'end');
                },
                'Ctrl-Enter': () => runCode(),
                'Cmd-Enter': () => runCode(),
                'Ctrl-S': (cm) => saveCodeToCache(cm),
                'Cmd-S': (cm) => saveCodeToCache(cm),
            }
        });

        // ====== УМНОЕ АВТОДОПОЛНЕНИЕ ======
        editor.on('inputRead', (cm, change) => {
            if(change.origin !== '+input') return;
            const insertedText = change.text.join('\n');
            const ch = insertedText.slice(-1);
            if(!ch || /\s/.test(ch)) return;

            if(ch === '.' || /[a-zA-Z_]/.test(ch)){
                clearTimeout(window._hintTimeout);
                window._hintTimeout = setTimeout(() => {
                    const cur = cm.getCursor();
                    const token = cm.getTokenAt(cur);
                    const isMemberCompletion = cm.getLine(cur.line)
                        .slice(0, cur.ch).match(/[A-Za-z_]\w*\.\w*$/);
                    if(ch === '.' || isMemberCompletion || token.string.length >= 2){
                        cm.showHint({
                            completeSingle: false,
                            closeOnUnfocus: true,
                            alignWithWord: true
                        });
                    }
                }, ch === '.' ? 60 : 220);
            }
        });

        editor.on('change', (cm) => {
            updateCodeLines();
            if(state.currentTaskId){
                saveCodeToCache(cm);
            }
        });

        CodeMirror.registerHelper('hint', 'python', pythonHint);

        loadTemplate();
    }

    function updateCodeLines(){
        const lines = editor.lineCount();
        document.getElementById('code-lines').textContent = `${lines} строк`;
    }

    function codeStorageKey(taskId){
        const owner = state.participantId !== null
            ? `participant_${state.participantId}`
            : `team_${state.teamId ?? 'unknown'}`;
        return `code_${owner}_${taskId}`;
    }

    function saveCodeToCache(cm = editor){
        if(!state.currentTaskId) return;
        const status = document.getElementById('save-status');
        try{
            localStorage.setItem(codeStorageKey(state.currentTaskId), cm.getValue());
            status.textContent = 'Сохранено локально';
            status.style.color = 'var(--accent)';
        } catch(err){
            console.error('Не удалось сохранить код в локальное хранилище', err);
            status.textContent = 'Ошибка сохранения';
            status.style.color = 'var(--danger)';
        }
    }

    function loadTemplate(){
        const template = `def solve():
    # ваш код здесь
    pass

solve()`;
        editor.setValue(template);
    }

    // ====== МОБИЛЬНЫЕ ТАБЫ ======
    function showMobileTab(tab, ev){
        document.querySelectorAll('.mobile-tab').forEach(t => t.classList.remove('active'));
        if(ev && ev.target) ev.target.classList.add('active');

        if(tab === 'statement'){
            document.getElementById('statement-col').classList.add('mob-active');
            document.getElementById('editor-col').classList.remove('mob-active');
        } else {
            document.getElementById('statement-col').classList.remove('mob-active');
            document.getElementById('editor-col').classList.add('mob-active');
            setTimeout(() => editor.refresh(), 100);
        }
    }

    function enableFullscreenOnFirstInteraction(){
        const enterFullscreen = (event) => {
            document.removeEventListener('pointerdown', enterFullscreen);
            document.removeEventListener('keydown', enterFullscreen);

            if(document.fullscreenElement) return;

            document.documentElement.requestFullscreen().catch(err => {
                console.error('Автоматический переход в полноэкранный режим отклонён', err);
            });
        };

        document.addEventListener('pointerdown', enterFullscreen);
        document.addEventListener('keydown', enterFullscreen);
    }

    function makeVerdictDraggable(){
        const toast = document.getElementById('verdict-toast');
        const handle = document.getElementById('verdict-drag-handle');
        let drag = null;

        handle.addEventListener('pointerdown', event => {
            if(event.button !== 0) return;
            const rect = toast.getBoundingClientRect();
            drag = {
                pointerId: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                left: rect.left,
                top: rect.top,
            };
            toast.style.left = `${rect.left}px`;
            toast.style.top = `${rect.top}px`;
            toast.style.right = 'auto';
            toast.style.bottom = 'auto';
            toast.classList.add('dragging');
            handle.setPointerCapture(event.pointerId);
            event.preventDefault();
        });

        handle.addEventListener('pointermove', event => {
            if(!drag || event.pointerId !== drag.pointerId) return;
            const left = Math.max(0, Math.min(
                window.innerWidth - toast.offsetWidth,
                drag.left + event.clientX - drag.x
            ));
            const top = Math.max(0, Math.min(
                window.innerHeight - toast.offsetHeight,
                drag.top + event.clientY - drag.y
            ));
            toast.style.left = `${left}px`;
            toast.style.top = `${top}px`;
        });

        const stopDragging = event => {
            if(!drag || event.pointerId !== drag.pointerId) return;
            if(handle.hasPointerCapture(event.pointerId)){
                handle.releasePointerCapture(event.pointerId);
            }
            drag = null;
            toast.classList.remove('dragging');
        };
        handle.addEventListener('pointerup', stopDragging);
        handle.addEventListener('pointercancel', stopDragging);
    }

    function preventCopying(){
        const isInTeamWorkspace = target =>
            target instanceof Element && target.closest('.cab-wrap');

        document.addEventListener('copy', event => {
            if(isInTeamWorkspace(event.target)) event.preventDefault();
        });
        document.addEventListener('contextmenu', event => {
            if(isInTeamWorkspace(event.target)) event.preventDefault();
        });
        document.addEventListener('keydown', event => {
            if(isInTeamWorkspace(event.target) &&
               (event.ctrlKey || event.metaKey) &&
               event.key.toLowerCase() === 'c'){
                event.preventDefault();
            }
        });
    }

    function registerRunShortcuts(){
        document.addEventListener('keydown', event => {
            const plainF5 = event.key === 'F5' &&
                !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
            const shiftF10 = event.key === 'F10' &&
                event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;

            if((plainF5 || shiftF10) && !event.repeat){
                event.preventDefault();
                event.stopPropagation();
                runCode();
            }
        });
    }

    // ====== ИНИЦИАЛИЗАЦИЯ ======
    async function init(){
        initEditor();
        makeVerdictDraggable();
        preventCopying();
        registerRunShortcuts();
        enableFullscreenOnFirstInteraction();
        await loadTeamState();
        connectWebSocket();
        startTimer();
    }

    // ====== ЗАГРУЗКА СОСТОЯНИЯ ======
    async function loadTeamState(){
        try{
            const res = await fetch('/api/team/me');
            if(res.status === 401){
                window.location.href = '/';
                return;
            }
            if(!res.ok) throw new Error('Ошибка загрузки');

            const data = await res.json();
            state.team = data.team;
            state.global = data.global;
            state.tasks = data.tasks || [];
            state.participantId = data.participant_id ?? null;
            state.teamId = data.team_id ?? null;

            updateTeamUI();
            checkWaitingState();

            // ⭐ АВТООТКРЫТИЕ ТЕКУЩЕЙ ЗАДАЧИ
            const currentTaskId = state.global.phase_task_id;
            if(currentTaskId && !state.currentTaskId){
                selectTask(currentTaskId, true);
            } else if(currentTaskId && state.currentTaskId !== currentTaskId){
                selectTask(currentTaskId, true);
            }

        } catch(err){
            console.error(err);
        }
    }

    // ====== UI КОМАНДЫ ======
    function updateTeamUI(){
        if(!state.team) return;

        const displayName = state.team.participant_name || state.team.name;
        document.getElementById('team-name').textContent = displayName;

        const g = state.global;
        document.getElementById('phase-badge').textContent =
            `Фаза ${g.current_phase_index + 1} / ${g.total_phases} · ${g.phase_type === 'task' ? 'ЗАДАЧА' : g.phase_type === 'sport' ? 'СПОРТ' : '—'}`;

        state.phaseDuration = g.phase_time_left || 0;
        updateTimer();
    }

    // ====== ОЖИДАНИЕ ======
    function checkWaitingState(){
        const overlay = document.getElementById('waiting-overlay');
        const title = document.getElementById('waiting-title');
        const text = document.getElementById('waiting-text');
        const breakCountdown = document.getElementById('break-countdown');
        breakCountdown.style.display = 'none';

        if(!state.global.is_started){
            overlay.classList.add('show');
            title.textContent = 'ОЖИДАНИЕ СТАРТА';
            text.textContent = 'Соревнование ещё не началось. Ожидайте команды судьи.';
        } else if(state.team.waiting_for_team){
            overlay.classList.add('show');
            if(state.team.waiting_reason === 'scheduled'){
                title.textContent = 'ЗАПЛАНИРОВАННЫЙ СТАРТ';
                const mins = Math.ceil(state.team.scheduled_in_seconds / 60);
                text.textContent = `Старт через ${mins} мин.`;
            } else {
                title.textContent = 'ОЖИДАНИЕ КОМАНДЫ';
                text.textContent = `Соберите команду: ${state.team.team_size} / ${state.team.team_max}`;
            }
        } else if(state.global.is_break){
            overlay.classList.add('show');
            title.textContent = 'ПЕРЕРЫВ НА СПОРТ';
            text.textContent = state.global.phase_sport_name || 'Спортивное задание';
            breakCountdown.style.display = 'flex';
        } else if(state.team.finished_at){
            overlay.classList.add('show');
            title.textContent = 'ЗАВЕРШЕНО';
            text.textContent = 'Вы прошли все фазы. Перейдите к результатам.';
            setTimeout(() => { window.location.href = '/results'; }, 3000);
        } else {
            overlay.classList.remove('show');
        }
    }

    // ====== ВЫБОР ЗАДАЧИ ======
    async function selectTask(taskId, silent = false){
        state.currentTaskId = taskId;

        const body = document.getElementById('statement-body');
        body.innerHTML = '<div class="statement-empty"><div class="icon">⟳</div><div>Загрузка условия...</div></div>';

        try{
            const res = await fetch(`/api/team/tasks/${taskId}`);
            if(!res.ok) throw new Error('Ошибка загрузки задачи');

            const task = await res.json();
            state.currentTask = task;

            body.innerHTML = `
                <h1>${escapeHTML(task.title)}</h1>
                <div style="margin-bottom:10px;font-size:9px;color:var(--muted);letter-spacing:2px">
                    MAX POINTS: ${task.max_points}
                </div>
                <div>${task.statement}</div>`;

            document.getElementById('task-points').textContent = `${task.max_points} pts`;

            // ОБНОВЛЯЕМ БАЛЛЫ ЗА ТЕКУЩУЮ ЗАДАЧУ
            updateScoreBar(taskId);

            let savedCode = null;
            try{
                savedCode = localStorage.getItem(codeStorageKey(taskId));
            } catch(err){
                console.error('Не удалось прочитать код из локального хранилища', err);
                const status = document.getElementById('save-status');
                status.textContent = 'Ошибка чтения сохранения';
                status.style.color = 'var(--danger)';
            }
            if(savedCode !== null){
                editor.setValue(savedCode);
            } else {
                loadTemplate();
            }

            if(!silent && window.innerWidth <= 1100){
                showMobileTab('statement');
            }

        } catch(err){
            console.error(err);
            body.innerHTML = `<div class="statement-empty"><div class="icon">⚠</div><div>Не удалось загрузить задачу</div></div>`;
        }
    }

    // Обновление прогресс-бара баллов
    function updateScoreBar(taskId){
        const scoreBar = document.getElementById('task-score-bar');
        const scoreValue = document.getElementById('task-score-value');
        const scoreFill = document.getElementById('task-score-fill');

        const taskData = state.tasks.find(t => t.id === taskId);
        const currentScore = taskData?.current_score || 0;
        const maxScore = state.currentTask?.max_points || 0;

        scoreValue.textContent = `${currentScore} / ${maxScore}`;
        const percent = maxScore > 0 ? (currentScore / maxScore) * 100 : 0;
        scoreFill.style.width = `${percent}%`;

        // Цветовая индикация
        scoreValue.classList.remove('has-score', 'full');
        scoreFill.classList.remove('full');

        if(currentScore > 0){
            scoreValue.classList.add('has-score');
            if(currentScore >= maxScore){
                scoreValue.classList.add('full');
                scoreFill.classList.add('full');
            }
        }

        scoreBar.style.display = 'flex';
    }

    // ====== ЗАПУСК КОДА ======
    async function runCode(){
        const code = editor.getValue();
        const input = document.getElementById('test-input').value;
        const output = document.getElementById('test-output');

        if(!code.trim()){
            alert('Введите код');
            return;
        }
        output.value = '⏳ Выполнение...';

        try{
            const res = await fetch('/api/team/run', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({code, input})
            });

            const data = await res.json();

            if(data.status === 'error'){
                output.value = `❌ Ошибка:\n${data.error}`;
            } else {
                output.value = data.output || '(пустой вывод)';
                if(data.error){
                    output.value += `\n\n⚠ Предупреждение:\n${data.error}`;
                }
            }

        } catch(err){
            output.value = `❌ Ошибка сети: ${err.message}`;
        }
    }

    // ====== ОТПРАВКА РЕШЕНИЯ ======
    async function submitCode(){
        if(!state.currentTaskId){
            alert('Выберите задачу');
            return;
        }

        const code = editor.getValue();
        if(!code.trim()){
            alert('Введите код');
            return;
        }

        const btn = document.getElementById('btn-submit');
        btn.disabled = true;
        btn.innerHTML = '⟳ ПРОВЕРКА...';

        try{
            const res = await fetch('/api/team/submissions', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    task_id: state.currentTaskId,
                    code: code
                })
            });

            const data = await res.json();

            if(!res.ok){
                throw new Error(data.detail || 'Ошибка отправки');
            }

            showVerdict(data);
            await loadTeamState();
            // Обновляем баллы после проверки
            if(state.currentTaskId){
                updateScoreBar(state.currentTaskId);
            }

        } catch(err){
            alert('Ошибка: ' + err.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = '🚀 ОТПРАВИТЬ';
        }
    }

    // ====== ВЕРДИКТ ======
    let verdictTimeout = null;

    function showVerdict(data){
        const toast = document.getElementById('verdict-toast');
        const badge = document.getElementById('verdict-badge');
        const score = document.getElementById('verdict-score');
        const details = document.getElementById('verdict-details');

        const verdictMap = {
            'OK': {class: 'ok', text: '✓ OK'},
            'WA': {class: 'wa', text: '✗ WRONG ANSWER'},
            'TL': {class: 'tl', text: '⏱ TIME LIMIT'},
            'CE': {class: 'ce', text: '⚠ COMPILATION ERROR'},
            'RE': {class: 're', text: '⚠ RUNTIME ERROR'},
        };

        const v = verdictMap[data.verdict] || {class: 'wa', text: data.verdict};

        badge.className = `verdict-badge ${v.class}`;
        badge.textContent = v.text;
        score.textContent = `${data.score} / ${data.max_points}`;
        details.textContent = data.details || '';

        toast.classList.remove('show');
        void toast.offsetWidth;
        toast.classList.add('show');

        // Автоскрытие через 15 секунд (вместо 5)
        clearTimeout(verdictTimeout);
        verdictTimeout = setTimeout(() => {
            toast.classList.remove('show');
        }, 15000);
    }

    // НОВАЯ ФУНКЦИЯ: закрытие тоста по клику
    function closeVerdict(){
        clearTimeout(verdictTimeout);
        document.getElementById('verdict-toast').classList.remove('show');
    }

    // ====== ТАЙМЕР ======
    function startTimer(){
        if(state.timerInterval) clearInterval(state.timerInterval);
        state.timerInterval = setInterval(updateTimer, 1000);
    }

    function updateTimer(){
        const timerEl = document.getElementById('timer-value');
        const breakTimerEl = document.getElementById('break-timer-value');

        if(!state.global || state.global.phase_time_left <= 0){
            timerEl.textContent = '00:00';
            timerEl.classList.add('critical');
            breakTimerEl.textContent = '00:00';
            breakTimerEl.classList.add('critical');
            return;
        }

        const timeLeft = state.global.phase_time_left;
        const mins = Math.floor(timeLeft / 60);
        const secs = timeLeft % 60;
        const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        timerEl.textContent = formattedTime;
        breakTimerEl.textContent = formattedTime;

        if(timeLeft < 60){
            timerEl.classList.add('critical');
            breakTimerEl.classList.add('critical');
        } else {
            timerEl.classList.remove('critical');
            breakTimerEl.classList.remove('critical');
        }

        state.global.phase_time_left = Math.max(0, timeLeft - 1);
    }

    // ====== WEBSOCKET ======
    function connectWebSocket(){
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        state.ws = new WebSocket(`${protocol}//${location.host}/ws`);

        state.ws.onmessage = (event) => {
            const msg = event.data;
            if(msg === 'update_rating' || msg === 'timer_changed'){
                loadTeamState();
            }
        };

        state.ws.onclose = () => setTimeout(connectWebSocket, 3000);
    }

    // ====== УТИЛИТЫ ======
    function escapeHTML(str){
        if(!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    // ====== СТАРТ ======
    init();
    setInterval(loadTeamState, 30000);
