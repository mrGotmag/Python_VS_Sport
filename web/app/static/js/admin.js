    // ====== STATE ======
    const state = {
        stats: null,
        phases: [],
        tasks: [],
        judges: [],
        judgeIPRequests: [],
        currentPhaseId: null,
        draggedPhase: null,
    };

    // ====== INIT ======
    async function init(){
        setupTabs();
        await loadAll();
        connectWS();
        setInterval(loadAll, 15000);
    }

    async function loadAll(){
        await Promise.all([
            loadStats(),
            loadPhases(),
            loadTasks(),
            loadJudges(),
            loadJudgeIPRequests(),
        ]);
    }

    // ====== TABS ======
    function setupTabs(){
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                btn.classList.add('active');
                document.querySelector(`.tab-content[data-tab="${btn.dataset.tab}"]`).classList.add('active');
            });
        });
    }

    // ====== STATS ======
    async function loadStats(){
        try{
            const res = await fetch('/api/admin/stats');
            if(res.status === 401) return window.location.href = '/';
            const data = await res.json();
            state.stats = data;

            // Global status
            const pill = document.getElementById('global-status');
            const text = document.getElementById('global-status-text');
            const btn = document.getElementById('btn-toggle-global');

            if(data.global_is_started){
                if(data.global_is_paused){
                    pill.className = 'status-pill paused';
                    text.textContent = 'ПАУЗА';
                    btn.innerHTML = '▶ ПРОДОЛЖИТЬ';
                } else {
                    pill.className = 'status-pill live';
                    text.textContent = 'LIVE';
                    btn.innerHTML = '⏸ ПАУЗА';
                }
            } else {
                pill.className = 'status-pill';
                text.textContent = 'ОЖИДАНИЕ';
                btn.innerHTML = '▶ ЗАПУСТИТЬ';
            }

            // Current phase
            const phases = await (await fetch('/api/admin/phases')).json();
            state.phases = phases;
            if(phases[data.current_phase]){
                const p = phases[data.current_phase];
                state.currentPhaseId = p.id;
                const name = p.type === 'task' ? `Задача ${p.task_id}` : p.sport_name;
                document.getElementById('current-phase-info').textContent = `Фаза ${data.current_phase + 1}: ${name}`;
            }

            // Stats cards
            document.getElementById('stat-participants').textContent = data.participants.length;
            document.getElementById('stat-participants-sub').textContent = 'всего зарегистрировано';
            document.getElementById('stat-teams').textContent = data.teams.length;
            const activeTeams = data.teams.filter(t => t.is_active && !t.finished_at).length;
            document.getElementById('stat-teams-sub').textContent = `${activeTeams} активных`;
            document.getElementById('stat-phase').textContent = data.current_phase + 1;
            document.getElementById('stat-phase-sub').textContent = `из ${phases.length} фаз`;
            document.getElementById('stat-tasks').textContent = state.tasks.length;
            document.getElementById('stat-tasks-sub').textContent = 'активных задач';

            document.getElementById('phases-count').textContent = phases.length;
            document.getElementById('teams-count').textContent = data.teams.length;
            document.getElementById('judges-count').textContent = state.judges.length;

            // Rating table
            renderRating(data.participants);

        } catch(err){
            console.error(err);
        }
    }

    function renderRating(participants){
        const body = document.getElementById('rating-body');
        if(!participants || participants.length === 0){
            body.innerHTML = '<tr><td colspan="6" class="empty-state">Нет участников</td></tr>';
            return;
        }
        body.innerHTML = participants.map((p, i) => `
            <tr>
                <td data-label="Место">
                    <span class="mono text-accent" style="font-weight:700">${p.final_place}</span>
                </td>
                <td data-label="Участник">
                    <div style="font-weight:600">${escapeHTML(p.name)}</div>
                </td>
                <td data-label="Команда" class="text-muted">${escapeHTML(p.team_name)}</td>
                <td data-label="Код">
                    <span class="mono text-accent">${p.score}</span>
                    <span class="text-muted" style="font-size:10px;margin-left:4px">(место ${p.place_python})</span>
                </td>
                <td data-label="Спорт">
                    <span class="mono text-cyan">${p.place_sport}</span>
                    <span class="text-muted" style="font-size:10px;margin-left:4px">${p.sport_attempts} поп.</span>
                </td>
                <td data-label="Итог" style="text-align:right">
                    <span class="mono text-amber" style="font-weight:700;font-size:14px">${p.final_place}</span>
                </td>
            </tr>
        `).join('');
    }

    // ====== PHASES ======
    async function loadPhases(){
        try{
            const res = await fetch('/api/admin/phases');
            const phases = await res.json();
            state.phases = phases;
            renderPhases();
        } catch(err){
            console.error(err);
        }
    }

    function renderPhases(){
        const list = document.getElementById('phases-list');
        if(state.phases.length === 0){
            list.innerHTML = '<div class="empty-state"><div class="icon">📭</div><div>Фаз нет</div></div>';
            return;
        }
        const currentIdx = state.stats?.current_phase ?? -1;
        list.innerHTML = state.phases.map((p, idx) => {
            const isCurrent = idx === currentIdx;
            const title = p.type === 'task' ? `Задача ${p.task_id}` : p.sport_name;
            const mins = Math.floor(p.duration_seconds / 60);
            return `
                <div class="phase-card ${isCurrent ? 'current' : ''}" draggable="true" data-id="${p.id}" data-idx="${idx}">
                    <div class="phase-drag">≡</div>
                    <div class="phase-info">
                        <div class="phase-title">${escapeHTML(title)}</div>
                        <div class="phase-meta">
                            ${isCurrent ? '⚡ ТЕКУЩАЯ · ' : ''}ПОРЯДОК ${idx + 1}
                        </div>
                    </div>
                    <div class="phase-type-badge ${p.type}">${p.type === 'task' ? 'ЗАДАЧА' : 'СПОРТ'}</div>
                    <div class="phase-duration">${mins} мин</div>
                    <button class="btn amber sm" onclick="openStartPhaseModal(${p.id})">▶ СТАРТ</button>
                    <div class="flex gap-8">
                        <button class="btn ghost icon" onclick="editPhase(${p.id})" title="Редактировать">✎</button>
                        <button class="btn danger icon" onclick="deletePhase(${p.id})" title="Удалить">🗑</button>
                    </div>
                </div>
            `;
        }).join('');

        // Setup drag-and-drop
        setupPhaseDrag();
    }

    function setupPhaseDrag(){
        const cards = document.querySelectorAll('.phase-card');
        cards.forEach(card => {
            card.addEventListener('dragstart', e => {
                state.draggedPhase = card;
                card.classList.add('dragging');
            });
            card.addEventListener('dragend', e => {
                card.classList.remove('dragging');
                document.querySelectorAll('.phase-card').forEach(c => c.classList.remove('drag-over'));
            });
            card.addEventListener('dragover', e => {
                e.preventDefault();
                card.classList.add('drag-over');
            });
            card.addEventListener('dragleave', e => {
                card.classList.remove('drag-over');
            });
            card.addEventListener('drop', async e => {
                e.preventDefault();
                card.classList.remove('drag-over');
                if(state.draggedPhase === card) return;

                const fromIdx = parseInt(state.draggedPhase.dataset.idx);
                const toIdx = parseInt(card.dataset.idx);
                if(fromIdx === toIdx) return;

                // Перестраиваем порядок
                const newOrder = [...state.phases];
                const [moved] = newOrder.splice(fromIdx, 1);
                newOrder.splice(toIdx, 0, moved);

                try{
                    await fetch('/api/admin/phases/reorder', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({phase_ids: newOrder.map(p => p.id)})
                    });
                    await loadPhases();
                    await loadStats();
                    toast('Порядок фаз обновлён', 'ok');
                } catch(err){
                    toast('Ошибка: ' + err.message, 'err');
                }
            });
        });
    }

    function openPhaseModal(phase = null){
        document.getElementById('phase-id').value = phase?.id || '';
        document.getElementById('phase-type').value = phase?.type || 'task';
        document.getElementById('phase-task-id').value = phase?.task_id || '';
        document.getElementById('phase-sport-name').value = phase?.sport_name || '';
        document.getElementById('phase-direction').value = phase?.sport_direction || 'more';
        document.getElementById('phase-duration').value = phase ? Math.floor(phase.duration_seconds / 60) : 30;
        document.getElementById('phase-modal-title').textContent = phase ? 'РЕДАКТИРОВАТЬ ФАЗУ' : 'НОВАЯ ФАЗА';

        // Заполнить список задач
        const taskSelect = document.getElementById('phase-task-id');
        taskSelect.innerHTML = state.tasks.map(t =>
            `<option value="${t.id}" ${phase?.task_id === t.id ? 'selected' : ''}>${t.id}. ${escapeHTML(t.title)}</option>`
        ).join('');

        togglePhaseFields();
        openModal('phase-modal');
    }

    function togglePhaseFields(){
        const type = document.getElementById('phase-type').value;
        document.getElementById('phase-task-field').style.display = type === 'task' ? '' : 'none';
        document.getElementById('phase-sport-field').style.display = type === 'sport' ? '' : 'none';
        document.getElementById('phase-direction-field').style.display = type === 'sport' ? '' : 'none';
    }

    async function savePhase(e){
        e.preventDefault();
        const id = document.getElementById('phase-id').value;
        const type = document.getElementById('phase-type').value;
        const data = {
            type,
            duration_seconds: parseInt(document.getElementById('phase-duration').value) * 60,
        };
        if(type === 'task'){
            data.task_id = parseInt(document.getElementById('phase-task-id').value);
        } else {
            data.sport_name = document.getElementById('phase-sport-name').value;
            data.sport_direction = document.getElementById('phase-direction').value;
        }

        try{
            const url = id ? `/api/admin/phases/${id}/edit` : '/api/admin/phases';
            const res = await fetch(url, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(data)
            });
            if(!res.ok) throw new Error((await res.json()).detail || 'Ошибка');
            closeModal('phase-modal');
            await loadPhases();
            await loadStats();
            toast(id ? 'Фаза обновлена' : 'Фаза создана', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
        return false;
    }

    function editPhase(id){
        const phase = state.phases.find(p => p.id === id);
        if(phase) openPhaseModal(phase);
    }

    async function deletePhase(id){
        if(!confirm('Удалить фазу?')) return;
        try{
            await fetch(`/api/admin/phases/${id}/delete`, {method: 'POST'});
            await loadPhases();
            await loadStats();
            toast('Фаза удалена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    function openStartPhaseModal(phaseId){
        document.getElementById('start-phase-id').value = phaseId;
        openModal('start-phase-modal');
    }

    async function startPhaseFor(scope){
        const phaseId = document.getElementById('start-phase-id').value;
        try{
            await fetch(`/api/admin/phases/${phaseId}/start`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({})
            });
            closeModal('start-phase-modal');
            await loadAll();
            toast('Фаза запущена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    // ====== TEAMS ======
    async function loadTeams(){
        if(!state.stats) return;
        const container = document.getElementById('teams-container');
        const teams = state.stats.teams;

        if(teams.length === 0){
            container.innerHTML = '<div class="empty-state"><div class="icon">📭</div><div>Команд нет</div></div>';
            return;
        }

        container.innerHTML = teams.map(t => {
            const status = t.finished_at ? '🏁 Завершена' :
                          t.is_paused ? '⏸ Пауза' :
                          t.started_at ? '▶ Активна' : '⏳ Ожидание';
            const statusColor = t.finished_at ? 'text-muted' :
                               t.is_paused ? 'text-amber' :
                               t.started_at ? 'text-accent' : 'text-muted';

            // ⭐ Форматирование времени
            const timeLeft = t.phase_time_left || 0;
            const mins = Math.floor(timeLeft / 60);
            const secs = timeLeft % 60;
            const timeDisplay = `${mins}:${String(secs).padStart(2, '0')}`;

            return `
                <div class="team-card">
                    <div class="team-card-head">
                        <div>
                            <div class="team-card-name">${escapeHTML(t.name)}</div>
                            <div class="team-card-meta ${statusColor}">${status} · ${t.team_size}/${t.team_max} участников</div>
                        </div>
                        <div class="flex gap-8">
                            <button class="btn ghost icon" onclick="editTeam(${t.id})" title="Настройки">⚙</button>
                            <button class="btn danger icon" onclick="deleteTeam(${t.id})" title="Удалить">🗑</button>
                        </div>
                    </div>
                    <div class="team-card-stats">
                        <div class="team-card-stat">
                            <div class="label">Фаза</div>
                            <div class="value">${t.current_phase_index + 1}</div>
                        </div>
                        <div class="team-card-stat">
                            <div class="label">Осталось</div>
                            <div class="value ${timeLeft < 60 ? 'text-danger' : ''}">${timeDisplay}</div>
                        </div>
                        <div class="team-card-stat">
                            <div class="label">Баллы</div>
                            <div class="value">${t.score}</div>
                        </div>
                    </div>
                    <div class="team-card-actions">
                        ${!t.started_at ? `<button class="btn primary sm" onclick="forceStartTeam(${t.id})">▶ СТАРТ</button>` : ''}
                        ${t.started_at && !t.finished_at ? `<button class="btn amber sm" onclick="finishTeam(${t.id})">⏹ ЗАВЕРШИТЬ</button>` : ''}
                        ${t.is_paused ? `<button class="btn ghost sm" onclick="toggleTeamPause(${t.id}, false)">▶ ПРОДОЛЖИТЬ</button>` :
                          (t.started_at && !t.finished_at ? `<button class="btn amber sm" onclick="toggleTeamPause(${t.id}, true)">⏸ ПАУЗА</button>` : '')}
                        <button class="btn ghost sm" onclick="resetTeam(${t.id})">↺ СБРОС</button>
                    </div>
                    ${t.participants.length > 0 ? `
                        <div class="participants-list">
                            ${t.participants.map(p => `
                                <div class="participant-item">
                                    <div>
                                        <span class="name">${escapeHTML(p.name)}</span>
                                        <span class="text-muted" style="font-size:10px;margin-left:6px">${escapeHTML(p.email)}</span>
                                    </div>
                                    <div class="flex gap-8">
                                        <span class="code">${p.login_code}</span>
                                        <button class="btn danger icon" style="width:24px;height:24px;font-size:10px" onclick="deleteParticipant(${p.id})">×</button>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');
    }

    function openTeamModal(team = null){
        document.getElementById('team-id').value = team?.id || '';
        document.getElementById('team-name').value = team?.name || '';
        document.getElementById('team-max-size').value = team?.max_size || 5;
        const scheduledStart = team?.scheduled_start_at || '';
        const [scheduledDate, scheduledTime] = scheduledStart.slice(0, 16).split('T');
        const scheduledDateInput = document.getElementById('team-scheduled-date');
        const scheduledTimeInput = document.getElementById('team-scheduled-time');
        const autoDateCheckbox = document.getElementById('team-auto-start-date');
        autoDateCheckbox.checked = true;
        scheduledDateInput.value = scheduledDate || '';
        scheduledTimeInput.value = scheduledTime || '';

        let autoFilledDate = '';
        if (!scheduledDate) {
            const now = new Date();
            autoFilledDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            scheduledDateInput.value = autoFilledDate;
        }
        autoDateCheckbox.onchange = () => {
            if (autoDateCheckbox.checked && !scheduledDateInput.value) {
                const now = new Date();
                autoFilledDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                scheduledDateInput.value = autoFilledDate;
            } else if (!autoDateCheckbox.checked && autoFilledDate && scheduledDateInput.value === autoFilledDate) {
                scheduledDateInput.value = '';
                autoFilledDate = '';
            }
        };

        // Стартовая фаза
        const phaseSelect = document.getElementById('team-start-phase');
        phaseSelect.innerHTML = state.phases.map((p, i) => {
            const name = p.type === 'task' ? `Задача ${p.task_id}` : p.sport_name;
            const selected = team?.current_phase_index === i ? 'selected' : '';
            return `<option value="${i}" ${selected}>${i + 1}. ${escapeHTML(name)}</option>`;
        }).join('');

            // КОНЕЧНАЯ ФАЗА
        const endPhaseSelect = document.getElementById('team-end-phase');
        endPhaseSelect.innerHTML = '<option value="">Без ограничений</option>' + state.phases.map((p, i) => {
            const name = p.type === 'task' ? `Задача ${p.task_id}` : p.sport_name;
            const selected = team?.end_phase_index === i ? 'selected' : '';
            return `<option value="${i}" ${selected}>${i + 1}. ${escapeHTML(name)}</option>`;
        }).join('');


        // Участники
        const participantsDiv = document.getElementById('team-participants');
        participantsDiv.innerHTML = '';
        if(team?.participants){
            team.participants.forEach(p => addParticipantRow(p.name, p.email, true));
        } else {
            addParticipantRow();
        }

        document.getElementById('team-modal-title').textContent = team ? 'РЕДАКТИРОВАТЬ КОМАНДУ' : 'НОВАЯ КОМАНДА';
        document.getElementById('team-submit-button').textContent = team ? 'СОХРАНИТЬ' : 'СОЗДАТЬ';
        openModal('team-modal');
    }

    function addParticipantRow(name = '', email = '', existing = false){
        const div = document.createElement('div');
        div.className = existing ? 'form-row existing-participant-row' : 'form-row';
        div.dataset.existing = existing ? 'true' : 'false';
        div.style.marginBottom = '8px';
        div.innerHTML = `
            <input class="form-input p-name" placeholder="Имя" value="${escapeHTML(name)}">
            <input class="form-input p-email" type="email" placeholder="Email" value="${escapeHTML(email)}">
            <button type="button" class="btn danger icon" onclick="this.parentElement.remove()">×</button>
        `;
        if(existing){
            div.querySelectorAll('input').forEach(input => input.readOnly = true);
            div.querySelector('button').hidden = true;
        }
        document.getElementById('team-participants').appendChild(div);
    }

    async function saveTeam(e){
        e.preventDefault();
        const id = document.getElementById('team-id').value;
        const name = document.getElementById('team-name').value;
        const maxSize = parseInt(document.getElementById('team-max-size').value);
        const startPhase = parseInt(document.getElementById('team-start-phase').value);
        const endPhase = document.getElementById('team-end-phase').value;
        const scheduledDate = document.getElementById('team-scheduled-date').value;
        const scheduledTime = document.getElementById('team-scheduled-time').value;
        const scheduledStart = scheduledDate && scheduledTime ? `${scheduledDate}T${scheduledTime}` : null;

        const participantRows = Array.from(document.querySelectorAll('#team-participants .form-row')).map(row => ({
            name: row.querySelector('.p-name').value.trim(),
            email: row.querySelector('.p-email').value.trim(),
            existing: row.dataset.existing === 'true',
        }));

        try{
            if(participantRows.some(p => (p.name || p.email) && (!p.name || !p.email))){
                throw new Error('Укажите имя и email участника или удалите незаполненную строку');
            }
            if(scheduledTime && !scheduledDate){
                throw new Error('Для запланированного старта укажите дату');
            }
            const participants = participantRows
                .filter(p => p.name && p.email && (!id || !p.existing))
                .map(({name, email}) => ({name, email}));

            if(id){
                // Редактирование существующей
                const settingsResponse = await fetch(`/api/admin/teams/${id}/settings`, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({
                        max_size: maxSize,
                        start_phase_index: startPhase,
                        end_phase_index: endPhase ? parseInt(endPhase) : null,
                        scheduled_start_at: scheduledStart,
                    })
                });
                await parseApiResponse(settingsResponse);
                if(participants.length){
                    const participantsResponse = await fetch(`/api/admin/teams/${id}/participants`, {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({participants})
                    });
                    const data = await parseApiResponse(participantsResponse);
                    if(data.participants?.length) showTeamCodes(data.participants);
                }
            } else {
                // Создание новой
                const res = await fetch('/api/admin/teams', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({name, participants, scheduled_start_at: scheduledStart})
                });
                const data = await parseApiResponse(res);

                if(data.participants && data.participants.length > 0){
                    showTeamCodes(data.participants);
                }
            }
            closeModal('team-modal');
            await loadAll();
            toast(id ? 'Команда обновлена' : 'Команда создана', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
        return false;
    }

    function editTeam(id){
        const team = state.stats.teams.find(t => t.id === id);
        if(team) openTeamModal(team);
    }

    function showTeamCodes(participants){
        const body = document.getElementById('team-codes-body');
        body.innerHTML = participants.map(p => `
            <tr>
                <td data-label="Имя">${escapeHTML(p.name)}</td>
                <td data-label="Email">${escapeHTML(p.email)}</td>
                <td data-label="Код"><span class="mono text-accent" style="font-weight:700">${p.login_code}</span></td>
            </tr>
        `).join('');
        openModal('team-codes-modal');
    }

    async function deleteTeam(id){
        if(!confirm('Удалить команду и всех её участников?')) return;
        try{
            await fetch(`/api/admin/teams/${id}/delete`, {method: 'POST'});
            await loadAll();
            toast('Команда удалена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    async function forceStartTeam(id){
        try{
            await fetch(`/api/admin/teams/${id}/force_start`, {method: 'POST'});
            await loadAll();
            toast('Команда запущена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    async function toggleTeamPause(id, pause){
        try{
            await fetch(`/api/admin/team/${id}/timer`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({is_paused: pause})
            });
            await loadAll();
            toast(pause ? 'Команда на паузе' : 'Команда возобновлена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    async function finishTeam(id){
        if(!confirm('Завершить команду?')) return;
        try{
            await fetch(`/api/admin/teams/${id}/finish`, {method: 'POST'});
            await loadAll();
            toast('Команда завершена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    async function resetTeam(id){
        if(!confirm('Сбросить прогресс команды?')) return;
        try{
            await fetch(`/api/admin/teams/${id}/reset`, {method: 'POST'});
            await loadAll();
            toast('Команда сброшена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    async function deleteParticipant(id){
        if(!confirm('Удалить участника?')) return;
        try{
            await fetch(`/api/admin/participants/${id}/delete`, {method: 'POST'});
            await loadAll();
            toast('Участник удалён', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    // ====== TASKS ======
    async function loadTasks(){
        try{
            const res = await fetch('/api/admin/tasks');
            state.tasks = await res.json();
            document.getElementById('tasks-count').textContent = state.tasks.length;
            renderTasks();
            await loadTeams();
        } catch(err){
            console.error(err);
        }
    }

    function renderTasks(){
        const body = document.getElementById('tasks-body');
        if(state.tasks.length === 0){
            body.innerHTML = '<tr><td colspan="4" class="empty-state">Задач нет</td></tr>';
            return;
        }
        body.innerHTML = state.tasks.map(t => `
            <tr>
                <td data-label="#" class="mono text-accent">${t.id}</td>
                <td data-label="Название" style="font-weight:600">${escapeHTML(t.title)}</td>
                <td data-label="Баллы"><span class="mono text-amber">${t.points_max}</span></td>
                <td data-label="Действия">
                    <div class="flex gap-8">
                        <button class="btn ghost icon" onclick="editTask(${t.id})" title="Редактировать">✎</button>
                        <button class="btn danger icon" onclick="deleteTask(${t.id})" title="Удалить">🗑</button>
                    </div>
                </td>
            </tr>
        `).join('');
    }

    function openTaskModal(task = null){
        document.getElementById('task-id').value = task?.id || '';
        document.getElementById('task-statement').value = task?.statement || '';
        document.getElementById('task-tests').value = task?.tests_json || '{"tests": []}';
        document.getElementById('task-modal-title').textContent = task ? 'РЕДАКТИРОВАТЬ ЗАДАЧУ' : 'НОВАЯ ЗАДАЧА';
        openModal('task-modal');
    }

    function editTask(id){
        const task = state.tasks.find(t => t.id === id);
        if(task) openTaskModal(task);
    }

    async function saveTask(e){
        e.preventDefault();
        const id = document.getElementById('task-id').value;
        const data = {
            statement: document.getElementById('task-statement').value,
            tests_json: document.getElementById('task-tests').value,
        };

        try{
            const url = id ? `/api/admin/tasks/${id}/edit` : '/api/admin/tasks';
            const res = await fetch(url, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(data)
            });
            if(!res.ok) throw new Error((await res.json()).detail || 'Ошибка');
            closeModal('task-modal');
            await loadTasks();
            toast(id ? 'Задача обновлена' : 'Задача создана', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
        return false;
    }

    async function deleteTask(id){
        if(!confirm('Удалить задачу?')) return;
        try{
            await fetch(`/api/admin/tasks/${id}/delete`, {method: 'POST'});
            await loadTasks();
            await loadPhases();
            toast('Задача удалена', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    // ====== JUDGES ======
    async function loadJudges(){
        try{
            const res = await fetch('/api/admin/judges');
            state.judges = await res.json();
            document.getElementById('judges-count').textContent = state.judges.length;
            renderJudges();
        } catch(err){
            console.error(err);
        }
    }

    async function loadJudgeIPRequests(){
        try{
            const res = await fetch('/api/admin/judge-ip-requests');
            state.judgeIPRequests = await res.json();
            renderJudgeIPRequests();
        } catch(err){
            console.error(err);
        }
    }

    function renderJudgeIPRequests(){
        const body = document.getElementById('judge-ip-requests-body');
        const pending = state.judgeIPRequests.filter(r => r.status === 'pending');
        document.getElementById('judge-ip-pending-count').textContent =
            `${pending.length} ОЖИДАЮТ`;

        if(state.judgeIPRequests.length === 0){
            body.innerHTML = '<tr><td colspan="5" class="empty-state">Заявок нет</td></tr>';
            return;
        }

        body.innerHTML = state.judgeIPRequests.map(r => {
            const date = new Date(r.created_at).toLocaleString('ru-RU');
            let actions = '—';
            if(r.status === 'pending'){
                actions = `
                    <button class="btn primary sm" onclick="approveJudgeIP(${r.id})">ПОДТВЕРДИТЬ</button>
                    <button class="btn danger sm" onclick="rejectJudgeIP(${r.id})">ОТКЛОНИТЬ</button>
                `;
            }
            return `
                <tr>
                    <td>${escapeHTML(r.judge_name)}</td>
                    <td class="mono">${escapeHTML(r.ip_address)}</td>
                    <td class="text-muted mono" style="font-size:11px">${date}</td>
                    <td>${escapeHTML(r.status)}</td>
                    <td>${actions}</td>
                </tr>
            `;
        }).join('');
    }

    async function approveJudgeIP(id){
        await postJudgeIPAction(id, 'approve', 'IP-адрес подтверждён');
    }

    async function rejectJudgeIP(id){
        await postJudgeIPAction(id, 'reject', 'IP-адрес отклонён');
    }

    async function postJudgeIPAction(id, action, message){
        try{
            const res = await fetch(`/api/admin/judge-ip-requests/${id}/${action}`, {
                method: 'POST'
            });
            if(!res.ok){
                const data = await res.json();
                throw new Error(data.detail || 'Ошибка');
            }
            await loadJudgeIPRequests();
            toast(message, 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    function renderJudges(){
        const body = document.getElementById('judges-body');
        if(state.judges.length === 0){
            body.innerHTML = '<tr><td colspan="3" class="empty-state">Судей нет</td></tr>';
            return;
        }
        body.innerHTML = state.judges.map(j => {
            const date = new Date(j.created_at).toLocaleString('ru-RU');
            return `
                <tr>
                    <td data-label="Имя" style="font-weight:600">${escapeHTML(j.name)}</td>
                    <td data-label="Создан" class="text-muted mono" style="font-size:11px">${date}</td>
                    <td data-label="Действия">
                        <button class="btn danger icon" onclick="deleteJudge(${j.id})" title="Удалить">🗑</button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    function openJudgeModal(){
        document.getElementById('judge-name').value = '';
        openModal('judge-modal');
    }

    async function saveJudge(e){
        e.preventDefault();
        const name = document.getElementById('judge-name').value;
        try{
            const res = await fetch('/api/admin/judges', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({name})
            });
            const data = await res.json();
            if(!res.ok) throw new Error(data.detail || 'Ошибка');
            closeModal('judge-modal');
            document.getElementById('judge-pass-value').textContent = data.password;
            openModal('judge-pass-modal');
            await loadJudges();
            toast('Судья создан', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
        return false;
    }

    async function deleteJudge(id){
        if(!confirm('Удалить судью?')) return;
        try{
            await fetch(`/api/admin/judges/${id}/delete`, {method: 'POST'});
            await loadJudges();
            toast('Судья удалён', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    function copyJudgePass(){
        const pass = document.getElementById('judge-pass-value').textContent;
        navigator.clipboard.writeText(pass);
        toast('Пароль скопирован', 'ok');
    }

    // ====== GLOBAL TIMER ======
    async function toggleGlobal(){
        const btn = document.getElementById('btn-toggle-global');
        const isStarted = state.stats?.global_is_started;
        const isPaused = state.stats?.global_is_paused;

        let data = {};
        if(!isStarted){
            data = {is_started: true};
        } else if(isPaused){
            data = {is_paused: false};
        } else {
            data = {is_paused: true};
        }

        try{
            await fetch('/api/admin/timer/global', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(data)
            });
            await loadAll();
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    async function exportCSV(){
        try{
            const res = await fetch('/api/admin/export');
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'results.csv';
            a.click();
            URL.revokeObjectURL(url);
            toast('CSV экспортирован', 'ok');
        } catch(err){
            toast('Ошибка: ' + err.message, 'err');
        }
    }

    // ====== MODALS ======
    function openModal(id){
        document.getElementById(id).classList.add('show');
    }
    function closeModal(id){
        document.getElementById(id).classList.remove('show');
    }
    // Закрытие по клику на overlay
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', e => {
            if(e.target === overlay) overlay.classList.remove('show');
        });
    });

    // ====== TOAST ======
    function toast(msg, type = 'ok'){
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.className = `toast show ${type}`;
        setTimeout(() => el.classList.remove('show'), 3000);
    }

    // ====== WEBSOCKET ======
    function connectWS(){
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${location.host}/ws`);
        ws.onmessage = (e) => {
            if(e.data === 'update_rating' || e.data === 'timer_changed' || e.data === 'tasks_changed' || e.data === 'judge_ip_pending'){
                loadAll();
            }
        };
        ws.onclose = () => setTimeout(connectWS, 3000);
    }

    // ====== UTILS ======
    function escapeHTML(str){
        if(!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    async function parseApiResponse(res){
        const data = await res.json();
        if(!res.ok) throw new Error(data.detail || `Ошибка HTTP ${res.status}`);
        return data;
    }

    // ====== START ======
    init();
