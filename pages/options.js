document.addEventListener('DOMContentLoaded', () => {
    // Supabase 및 백엔드 설정
    const SUPABASE_URL = "https://voqqjjexxoglqwqxuhfr.supabase.co";
    const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZvcXFqamV4eG9nbHF3cXh1aGZyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzMDcwNjIsImV4cCI6MjA4NTg4MzA2Mn0.SkX2F0DbSC1DB6XsJvCXXvRlQBvlgocD284fj1V4fck";
    const BACKEND_URL = "http://localhost:3000";

    const saasTab = document.getElementById('tab-saas');
    const devTab = document.getElementById('tab-dev');
    const saasOut = document.getElementById('saas-logged-out');
    const saasIn = document.getElementById('saas-logged-in');
    const devSection = document.getElementById('dev-section');
    const status = document.getElementById('status');

    // 화면 전환 함수: 모든 섹션을 숨기고 원하는 섹션만 보여줌
    function switchView(viewId) {
        saasOut.classList.remove('active-view');
        saasIn.classList.remove('active-view');
        devSection.classList.remove('active-view');

        saasOut.style.display = 'none';
        saasIn.style.display = 'none';
        devSection.style.display = 'none';

        const target = document.getElementById(viewId);
        if (target) {
            target.classList.add('active-view');
            target.style.display = 'block';
        }
    }

    saasTab.addEventListener('click', () => {
        saasTab.classList.add('active');
        devTab.classList.remove('active');
        refreshView();
    });

    devTab.addEventListener('click', () => {
        devTab.classList.add('active');
        saasTab.classList.remove('active');
        switchView('dev-section');
    });

    refreshView();

    async function refreshView() {
        const res = await chrome.storage.local.get(['mode', 'authToken', 'dartKey', 'groqKey']);

        if (res.mode === 'dev') {
            devTab.click();
            document.getElementById('dartKey').value = res.dartKey || '';
            document.getElementById('groqKey').value = res.groqKey || '';
            return;
        }

        if (res.authToken) {
            switchView('saas-logged-in');
            loadProfile(res.authToken);
        } else {
            switchView('saas-logged-out');
        }
    }

    async function loadProfile(token) {
        try {
            const resp = await fetch(`${BACKEND_URL}/api/profile`, {
                headers: { 'Authorization': `Bearer ${token}` }
            }).catch(err => {
                showStatus('❗ 서버(Node.js)가 꺼져있는 것 같습니다. 터미널을 확인해 주세요.');
                throw err;
            });

            const data = await resp.json();

            if (data.profile) {
                const p = data.profile;
                const tier = (p.tier || 'FREE').toUpperCase();

                document.getElementById('display-email').textContent = p.email;

                const usageText = document.getElementById('usage-count');
                const usageFill = document.getElementById('usage-fill');
                const badge = document.getElementById('tier-badge');
                const upgradeSection = document.getElementById('upgrade-section');

                // 잔여 횟수 계산
                const remaining = Math.max(0, p.max_usage - p.usage_count);
                const percent = Math.min((p.usage_count / p.max_usage) * 100, 100);

                if (tier === 'PRO') {
                    // 프리미엄 분석권 보유 유저
                    usageText.textContent = `${remaining}회 남음 / 총 ${p.max_usage}회`;
                    usageFill.style.width = `${100 - percent}%`; // 남은 양을 보여줌
                    usageFill.style.background = `linear-gradient(90deg, #3b82f6, #8b5cf6)`;

                    badge.textContent = `프리미엄 분석권 이용 중`;
                    badge.className = `tier-badge tier-pro`;

                    upgradeSection.style.display = 'block';
                    upgradeSection.querySelector('div').textContent = '분석권 추가 구매';
                    document.getElementById('btn-upgrade').textContent = '100회 추가 구매하기';
                } else {
                    // 무료 분석권 이용 유저
                    usageText.textContent = `${remaining}회 남음 / 총 ${p.max_usage}회`;
                    usageFill.style.width = `${100 - percent}%`;
                    usageFill.style.background = `#2563eb`;

                    badge.textContent = `무료 분석권 (체험)`;
                    badge.className = `tier-badge tier-free`;

                    upgradeSection.style.display = 'block';
                    upgradeSection.querySelector('div').textContent = '프리미엄 분석권 구매';
                    document.getElementById('btn-upgrade').textContent = '프리미엄 분석권 구매';
                }
            }
            else if (data.error) {
                // 토큰 문제일 경우만 로그아웃
                if (data.error.includes('인증')) {
                    showStatus('세션이 만료되었습니다. 다시 로그인해 주세요.');
                    logout();
                } else {
                    showStatus('프로필 로드 에러: ' + data.error);
                }
            }
        } catch (e) {
            console.error('Profile load error:', e);
        }
    }

    // 로그인
    document.getElementById('btn-login').addEventListener('click', async () => {
        const email = document.getElementById('email').value.trim();
        const password = document.getElementById('password').value.trim();

        if (!email || !password) return showStatus('이메일과 비밀번호를 입력해 주세요.');

        showStatus('로그인 시도 중...');
        try {
            const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
                method: 'POST',
                headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            const data = await resp.json();

            if (data.access_token) {
                await chrome.storage.local.set({ mode: 'saas', authToken: data.access_token });
                showStatus('로그인 성공!');
                refreshView();
            } else {
                showStatus('로그인 실패: ' + (data.error_description || "비밀번호를 확인하거나 이메일 인증을 완료해 주세요."));
            }
        } catch (e) {
            showStatus('에러 발생: ' + e.message);
        }
    });

    // 회원가입
    document.getElementById('btn-signup').addEventListener('click', async () => {
        const email = document.getElementById('email').value.trim();
        const password = document.getElementById('password').value.trim();

        if (!email || !password) return showStatus('가입할 이메일과 비밀번호를 입력해 주세요.');

        showStatus('회원가입 요청 중...');
        try {
            const resp = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
                method: 'POST',
                headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            const data = await resp.json();
            if (data.id) showStatus('가입 성공! 이제 로그인을 해주세요.');
            else showStatus('가입 실패: ' + data.msg);
        } catch (e) {
            showStatus('에러 발생: ' + e.message);
        }
    });

    // 로그아웃
    document.getElementById('btn-logout').addEventListener('click', logout);
    async function logout() {
        await chrome.storage.local.remove(['authToken']);
        await chrome.storage.local.set({ mode: 'saas' });
        refreshView();
    }

    // 업그레이드 (Portone)
    document.getElementById('btn-upgrade').addEventListener('click', async () => {
        const res = await chrome.storage.local.get(['authToken']);
        if (!res.authToken) return;

        showStatus('결제창을 불러오는 중...');
        try {
            const token = res.authToken;
            // 2. 서버의 결제 페이지를 새 탭으로 열기 (보안 한계 우회)
            const payUrl = `${BACKEND_URL}/pay?token=${token}`;
            window.open(payUrl, '_blank');

            showStatus("결제 탭이 열렸습니다. 결제 완료 후 이 페이지로 돌아와주세요.");

            // 사용자가 다시 이 페이지를 바라볼 때 정보를 갱신 (결제 완료 확인용)
            window.onfocus = () => {
                refreshView();
            };

        } catch (e) {
            console.error('[Payment Error]', e);
            showStatus('결제 요청 중 에러가 발생했습니다.');
        }
    });

    // 개발자 모드 저장
    document.getElementById('save-dev').addEventListener('click', async () => {
        const dartKey = document.getElementById('dartKey').value.trim();
        const groqKey = document.getElementById('groqKey').value.trim();
        await chrome.storage.local.set({ mode: 'dev', dartKey, groqKey });
        showStatus('개발자 모드 저장 완료!');
    });

    function showStatus(msg) {
        status.textContent = msg;
        setTimeout(() => { if (status.textContent === msg) status.textContent = ''; }, 4000);
    }
});
