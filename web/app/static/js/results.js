    function escapeHTML(str) {
        if (!str) return '';
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    async function loadLeaderboard() {
        const tbody = document.getElementById('leaderboard-body');
        const empty = document.getElementById('lb-empty');
        const table = document.getElementById('lb-table');

        try {
            const res = await fetch('/api/team/leaderboard');
            if (res.status === 401) {
                window.location.href = '/';
                return;
            }
            if (!res.ok) throw new Error('Ошибка загрузки');

            const data = await res.json();

            // ====== БЛОК "ВАШ РЕЗУЛЬТАТ" ======
            if (data.my_place) {
                const box = document.getElementById('my-place-box');
                box.style.display = 'block';

                const myTeam = data.teams.find(t => t.is_me) || {};
                document.getElementById('my-team-name').textContent = myTeam.name || 'ВАШ РЕЗУЛЬТАТ';
                document.getElementById('my-place-number').textContent = data.my_place;
                document.getElementById('my-place-code').textContent = myTeam.code_score ?? '—';
                document.getElementById('my-place-sport').textContent = myTeam.place_sport ?? '—';
                document.getElementById('my-place-total').textContent = myTeam.final_place ?? '—';
                document.getElementById('my-place-count').textContent = data.teams.length;
            }

            // ====== ТАБЛИЦА ======
            if (!data.teams || data.teams.length === 0) {
                empty.style.display = 'block';
                table.style.display = 'none';
                return;
            }

            empty.style.display = 'none';
            table.style.display = 'table';

            tbody.innerHTML = data.teams.map((t, index) => {
                const isMe = t.is_me;
                let medalClass = 'regular';
                let medalContent = t.place;

                if (t.place === 1) { medalClass = 'gold'; medalContent = '🥇'; }
                else if (t.place === 2) { medalClass = 'silver'; medalContent = '🥈'; }
                else if (t.place === 3) { medalClass = 'bronze'; medalContent = '🥉'; }

                // Задержка анимации для эффекта "лесенки"
                const delay = Math.min(index * 50, 500);

                return `
                    <tr class="${isMe ? 'is-me' : ''}" style="animation: fadeInUp 0.5s ease-out ${delay}ms backwards;">
                        <td data-label="Место">
                            <div class="medal ${medalClass}">${medalContent}</div>
                        </td>
                        <td data-label="Участник">
                            <div class="participant-name">
                                ${escapeHTML(t.name)}
                                ${isMe ? '<span class="you-badge">ВЫ</span>' : ''}
                            </div>
                            <div class="participant-team">${escapeHTML(t.team_name)}</div>
                        </td>
                        <td data-label="Код">
                            <div class="score-val code">${t.code_score}</div>
                            <div style="font-size:10px;color:var(--muted);margin-top:2px;">место: ${t.place_python}</div>
                        </td>
                        <td data-label="Спорт">
                            <div class="score-val sport">${t.place_sport}</div>
                            <div style="font-size:10px;color:var(--muted);margin-top:2px;">${t.sport_attempts} поп.</div>
                        </td>
                        <td data-label="Итог" style="text-align: right;">
                            <div class="score-val total">${t.final_place}</div>
                        </td>
                    </tr>
                `;
            }).join('');

        } catch (e) {
            console.error(e);
            empty.innerHTML = `
                <div class="icon">⚠</div>
                <div>Не удалось загрузить таблицу</div>
                <button class="btn-result ghost" style="margin-top:16px;" onclick="loadLeaderboard()">ПОВТОРИТЬ</button>
            `;
            empty.style.display = 'block';
            table.style.display = 'none';
        }
    }

    // Загрузка при открытии
    loadLeaderboard();
