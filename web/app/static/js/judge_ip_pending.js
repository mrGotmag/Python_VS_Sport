(function(){
    const status = document.getElementById('pending-status');
    const message = document.getElementById('pending-message');

    async function checkApproval(){
        try{
            const res = await fetch('/api/judge-ip/status', {
                method: 'POST',
                credentials: 'same-origin'
            });

            if(res.status === 200){
                status.innerHTML = '<span class="status-dot"></span> ПОДТВЕРЖДЕНО';
                status.style.color = 'var(--accent)';
                message.textContent = 'IP-адрес подтверждён. Перенаправление в панель судьи...';
                clearInterval(timer);
                setTimeout(()=>{ window.location.href = '/staff'; }, 700);
                return;
            }

            if(res.status === 403){
                let details = '';
                try{
                    const data = await res.json();
                    details = data.detail || '';
                } catch(_){}

                clearInterval(timer);
                status.innerHTML = '<span class="status-dot"></span> ОТКЛОНЕНО';
                status.style.color = 'var(--danger)';
                message.textContent = details || 'Вход с этого IP-адреса отклонён.';
                setTimeout(()=>{ window.location.href = '/register'; }, 1800);
            }
        } catch(err){
            console.error(err);
        }
    }

    const timer = setInterval(checkApproval, 2000);
    checkApproval();
})();
