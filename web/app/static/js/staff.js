    let state = {
        phases: [],
        participants: [],
        results: {}, // { phase_id: { participant_id: attempts } }
        currentPhaseId: null,
        currentDirection: 'more'
    };

    // ====== ИНИЦИАЛИЗАЦИЯ ======
    async function init() {
        await loadData();

        // Автовыбор первой фазы, если есть
        if (state.phases.length > 0 && !state.currentPhaseId) {
            selectPhase(state.phases[0].id);
        }
    }

    // ====== ЗАГРУЗКА ДАННЫХ ======
    async function loadData() {
        const syncIndicator = document.getElementById('sync-indicator');
        const syncText = document.getElementById('sync-text');

        syncIndicator?.classList.remove('synced');
        syncIndicator?.classList.add('syncing');
        if (syncText) syncText.textContent = 'ОБНОВЛЕНИЕ...';

        try {
            const res = await fetch('/api/staff/sport_data', { cache: 'no-store' });
            if (res.status === 401 || res.status === 403) {
                window.location.href = '/';
                return;
            }
            const data = await res.json();

            state.phases = data.phases || [];
            state.participants = data.participants || [];

            state.results = {};
            (data.results || []).forEach(r => {
                if (!state.results[r.phase_id]) state.results[r.phase_id] = {};
                state.results[r.phase_id][r.participant_id] = r.attempts;
            });

            renderPhaseSelect();
            if (state.currentPhaseId) {
                const phase = state.phases.find(p => p.id === state.currentPhaseId);
                if (phase) {
                    state.currentDirection = phase.sport_direction || 'more';
                    updateDirectionUI();
                }
                renderParticipants();
            } else if (state.phases.length > 0) {
                selectPhase(state.phases[0].id);
            }

            syncIndicator?.classList.remove('syncing');
            syncIndicator?.classList.add('synced');
            if (syncText) syncText.textContent = 'АКТУАЛЬНО';
        } catch (err) {
            console.error(err);
            syncIndicator?.classList.remove('syncing');
            if (syncText) syncText.textContent = 'ОШИБКА';
            document.getElementById('participants-grid').innerHTML = `
                <div class="empty-state">
                    <div class="icon">⚠</div>
                    <div>Ошибка загрузки данных</div>
                </div>
            `;
        }
    }

    // ====== ОТРИСОВКА СЕЛЕКТА ФАЗ ======
    function renderPhaseSelect() {
        const select = document.getElementById('phase-select');
        select.innerHTML = state.phases.map(p =>
            `<option value="${p.id}" ${p.id === state.currentPhaseId ? 'selected' : ''}>
                ${p.sport_name}
            </option>`
        ).join('');

        select.onchange = (e) => selectPhase(parseInt(e.target.value));
    }

    // ====== ВЫБОР ФАЗЫ ======
    function selectPhase(phaseId) {
        state.currentPhaseId = Number(phaseId);
        const select = document.getElementById('phase-select');
        if (select) select.value = String(state.currentPhaseId);
        const phase = state.phases.find(p => p.id === phaseId);
        if (phase) {
            state.currentDirection = phase.sport_direction || 'more';
            updateDirectionUI();
        }
        renderParticipants();
    }

    // ====== ОБНОВЛЕНИЕ UI НАПРАВЛЕНИЯ ======
    function updateDirectionUI() {
        document.querySelectorAll('.dir-btn').forEach(btn => {
            btn.classList.remove('active', 'less');
            if (btn.dataset.dir === state.currentDirection) {
                btn.classList.add('active');
                if (state.currentDirection === 'less') btn.classList.add('less');
            }
        });
    }

    // ====== СМЕНА НАПРАВЛЕНИЯ ======
    async function changeDirection(newDir) {
        if (!state.currentPhaseId || newDir === state.currentDirection) return;

        const btn = document.querySelector(`.dir-btn[data-dir="${newDir}"]`);
        const originalText = btn?.textContent;
        if (btn) {
            btn.textContent = '⟳';
            btn.disabled = true;
        }

        try {
            const res = await fetch(`/api/staff/phase/${state.currentPhaseId}/direction`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ direction: newDir })
            });
            if (res.ok) {
                state.currentDirection = newDir;

                // ⭐ КЛЮЧЕВОЕ ИСПРАВЛЕНИЕ: обновляем направление в state.phases
                const phase = state.phases.find(p => p.id === state.currentPhaseId);
                if (phase) phase.sport_direction = newDir;

                updateDirectionUI();
                showToast('Правило оценки обновлено');
            } else {
                throw new Error('Ошибка сервера');
            }
        } catch (err) {
            console.error(err);
            showToast('Ошибка обновления правила', true);
        } finally {
            if (btn) {
                btn.textContent = originalText;
                btn.disabled = false;
            }
        }
    }

    // ====== ОТРИСОВКА УЧАСТНИКОВ ======
    function renderParticipants() {
        const grid = document.getElementById('participants-grid');
        if (state.participants.length === 0) {
            grid.innerHTML = `
                <div class="empty-state">
                    <div class="icon">👥</div>
                    <div>Участники не найдены</div>
                </div>
            `;
            return;
        }

        const phaseResults = state.results[state.currentPhaseId] || {};
        grid.innerHTML = state.participants.map(p => {
            const currentAttempts = phaseResults[p.id] ?? '';
            const hasScore = currentAttempts !== '';

            return `
                <div class="participant-card" id="card-${p.id}" data-phase-id="${state.currentPhaseId}">
                    <div class="p-header">
                        <div>
                            <div class="p-name">${escapeHTML(p.name)}</div>
                            <div class="p-team">${escapeHTML(p.team_name)}</div>
                        </div>
                        <div class="p-current-score ${hasScore ? '' : 'empty'}">
                            ${hasScore ? currentAttempts : '—'}
                        </div>
                    </div>
                    <div class="result-input-wrap">
                        <input
                            type="text"
                            inputmode="decimal"
                            class="result-input"
                            id="input-${p.id}"
                            data-phase-id="${state.currentPhaseId}"
                            value="${currentAttempts}"
                            data-saved-value="${currentAttempts}"
                            placeholder="Итоговый результат"
                            onkeydown="if(event.key==='Enter') saveResult(${p.id})"
                            onchange="saveResult(${p.id})"
                            onblur="saveResult(${p.id})"
                        >
                        <button class="save-btn" id="btn-${p.id}" onclick="saveResult(${p.id})" title="Сохранить">
                            💾
                        </button>
                    </div>
                </div>
            `;
        }).join('');
    }

    // ====== СОХРАНЕНИЕ РЕЗУЛЬТАТА ======
    async function saveResult(participantId) {
        const input = document.getElementById(`input-${participantId}`);
        const btn = document.getElementById(`btn-${participantId}`);
        const card = document.getElementById(`card-${participantId}`);
        const savedPhaseId = Number(state.currentPhaseId);
        const attemptsStr = input.value.trim();
        if (attemptsStr === String(input.dataset.savedValue ?? '').trim()) {
            return;
        }

        if (attemptsStr === '') {
            input.focus();
            return;
        }

        const normalizedAttempts = attemptsStr.replace(',', '.');
        const attempts = Number(normalizedAttempts);
        if (!Number.isFinite(attempts)) {
            showToast('Введите корректное число', true);
            return;
        }

        // UI состояние загрузки
        btn.classList.add('saving');
        btn.innerHTML = '<span class="loading"></span>'; // Можно добавить CSS спиннер

        try {
            const res = await fetch('/api/staff/sport_result', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    participant_id: participantId,
                    phase_id: savedPhaseId,
                    attempts: attempts
                })
            });

            if (res.ok) {
                // Успех
                input.dataset.savedValue = attemptsStr;
                if (!state.results[savedPhaseId]) {
                    state.results[savedPhaseId] = {};
                }
                state.results[savedPhaseId][participantId] = attempts;

                // Обновляем отображение текущего результата в карточке
                if (Number(state.currentPhaseId) === savedPhaseId) {
                    const scoreDisplay = card?.querySelector('.p-current-score');
                    if (scoreDisplay) {
                        scoreDisplay.textContent = attempts;
                        scoreDisplay.classList.remove('empty');
                    }
                    card?.classList.add('saved');
                    setTimeout(() => card?.classList.remove('saved'), 1500);
                }

                showToast(`Результат ${pName(participantId)} сохранён`);
            } else {
                throw new Error('Ошибка сервера');
            }
        } catch (err) {
            console.error(err);
            showToast('Ошибка сохранения', true);
        } finally {
            btn.classList.remove('saving');
            btn.innerHTML = '💾';
        }
    }

    // ====== УТИЛИТЫ ======
    function pName(id) {
        const p = state.participants.find(x => x.id === id);
        return p ? p.name : 'Участник';
    }

    function escapeHTML(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    let toastTimeout;
    function showToast(msg, isError = false) {
        const toast = document.getElementById('judge-toast');
        const msgEl = document.getElementById('toast-message');

        msgEl.textContent = msg;
        toast.style.borderColor = isError ? 'var(--danger)' : 'var(--accent)';
        toast.style.color = isError ? 'var(--danger)' : 'var(--accent)';
        toast.style.boxShadow = isError
            ? '0 10px 40px rgba(0,0,0,.6), 0 0 20px rgba(255,59,107,.3)'
            : '0 10px 40px rgba(0,0,0,.6), 0 0 20px rgba(0,255,156,.3)';

        toast.classList.add('show');

        clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            toast.classList.remove('show');
        }, 3000);
    }

    // Запуск
    init();

    // ====== WEBSOCKET ДЛЯ LIVE-ОБНОВЛЕНИЙ ======
    function connectWS() {
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${location.host}/ws`);

        ws.onmessage = async (event) => {
            const msg = event.data;
            // При изменении рейтинга или направления — перечитываем данные
            if (msg === 'update_rating' || msg === 'sport_direction_changed') {
                await loadData();
                // Восстанавливаем выбранную фазу
                if (state.currentPhaseId) {
                    const phase = state.phases.find(p => p.id === state.currentPhaseId);
                    if (phase) {
                        state.currentDirection = phase.sport_direction || 'more';
                        updateDirectionUI();
                    }
                }
                showToast('Данные обновлены');
            }
        };

        ws.onclose = () => setTimeout(connectWS, 3000);
        ws.onerror = (err) => console.error('WS error:', err);
    }
    connectWS();

    // Автообновление каждые 30 секунд (fallback)
    setInterval(loadData, 30000);
