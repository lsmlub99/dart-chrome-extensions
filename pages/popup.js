document.addEventListener('DOMContentLoaded', async () => {
    const usageCount = document.getElementById('usage-count');
    const usageFill = document.getElementById('usage-fill');
    const loggedInDiv = document.getElementById('logged-in');
    const loggedOutDiv = document.getElementById('logged-out');
    const statusText = document.getElementById('status-text');

    const BACKEND_URL = "http://localhost:3000";

    const res = await chrome.storage.local.get(['authToken']);

    if (res.authToken) {
        loggedInDiv.style.display = 'block';
        loggedOutDiv.style.display = 'none';
        loadMiniProfile(res.authToken);
    } else {
        loggedInDiv.style.display = 'none';
        loggedOutDiv.style.display = 'block';
    }

    async function loadMiniProfile(token) {
        try {
            const resp = await fetch(`${BACKEND_URL}/api/profile`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await resp.json();

            if (data.profile) {
                const p = data.profile;
                const remaining = Math.max(0, p.max_usage - p.usage_count);
                const percent = Math.min((p.usage_count / p.max_usage) * 100, 100);

                usageCount.textContent = `${remaining}회 남음`;
                usageFill.style.width = `${100 - percent}%`;

                if (p.tier === 'PRO') {
                    usageFill.style.background = `linear-gradient(90deg, #3b82f6, #8b5cf6)`;
                }

                // 배지 텍스트 업데이트 (아이콘 위에 숫자 표시)
                chrome.action.setBadgeText({ text: remaining.toString() });
                chrome.action.setBadgeBackgroundColor({ color: remaining > 0 ? '#2563eb' : '#ef4444' });

            }
        } catch (e) {
            statusText.textContent = "서버 연결에 실패했습니다.";
        }
    }

    document.getElementById('btn-options')?.addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
    });

    document.getElementById('btn-login-page')?.addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
    });
});
