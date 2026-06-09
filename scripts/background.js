// ============================
// background.js (MV3 SaaS Supported)
// ============================

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "openOptions") {
        chrome.runtime.openOptionsPage();
        sendResponse({ ok: true });
        return;
    }

    if (request.action === "fetchData") {
        handleMainRequest(request, sender)
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e?.message || String(e) }));
        return true;
    }

    if (request.action === "getProfile") {
        (async () => {
            try {
                const settings = await chrome.storage.local.get(['authToken', 'serverUrl']);
                const serverUrl = settings.serverUrl || 'http://localhost:3000';
                if (!settings.authToken) return sendResponse({ error: "로그인 필요" });

                const resp = await fetch(`${serverUrl}/api/profile`, {
                    headers: { 'Authorization': `Bearer ${settings.authToken}` }
                });
                const data = await resp.json();
                sendResponse(data);
            } catch (e) {
                sendResponse({ error: e.message });
            }
        })();
        return true;
    }
});

async function handleMainRequest(request, sender) {
    const settings = await chrome.storage.local.get(['mode', 'serverUrl', 'authToken', 'dartKey', 'groqKey', 'geminiKey']);

    // 기본 서버 URL 설정 (저장된 게 없으면 localhost 사용)
    const serverUrl = settings.serverUrl || 'http://localhost:3000';
    const mode = settings.mode || (settings.authToken ? 'saas' : 'dev');

    // SaaS 모드인 경우 (토큰이 있고 모드가 saas이거나 기본인 경우)
    if (mode === 'saas' && settings.authToken) {
        return handleSaaSFetch(request, sender, { ...settings, serverUrl });
    }

    // 기본값 또는 개발자 모드: 기존 로컬 로직 사용
    return handleLocalFetch(request, sender, settings);
}

// SaaS 전용 통신 로직
async function handleSaaSFetch(request, sender, settings) {
    const { rcpNo } = request;
    const { serverUrl, authToken } = settings;

    // 1. 공시 메타정보 먼저 확보 (기존과 동일)
    const meta = await getMetaFromTopFrame(sender.tab.id);
    const disclosureText = await collectDisclosureText(sender.tab.id);

    // 2. 서버에 분석 요청
    const response = await fetch(`${serverUrl.replace(/\/$/, '')}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            rcpNo,
            authToken,
            disclosureText,
            clientCorpName: meta.corpName,
            clientReportTitle: meta.reportTitle
        })
    });

    if (!response.ok) {
        const err = await response.json();
        throw new Error(`[SaaS] 호출 실패: ${err.error || response.statusText}`);
    }

    const data = await response.json();

    // 분석 성공 후 잔여 횟수 배지 업데이트
    try {
        const profResp = await fetch(`${serverUrl.replace(/\/$/, '')}/api/profile`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
        });
        const profData = await profResp.json();
        if (profData.profile) {
            const remaining = Math.max(0, profData.profile.max_usage - profData.profile.usage_count);
            chrome.action.setBadgeText({ text: remaining.toString() });
            chrome.action.setBadgeBackgroundColor({ color: remaining > 0 ? '#2563eb' : '#ef4444' });
        }
    } catch (e) { console.error("Badge update fail", e); }

    return {
        success: true,
        corpName: data.corpName,
        reportTitle: data.reportTitle,
        aiResponse: data.aiResponse
    };
}

// 기존 로컬 분석 로직 (Direct API Call)
async function handleLocalFetch(request, sender, settings) {
    const { rcpNo } = request;
    const dartKey = settings.dartKey;
    const groqKey = settings.groqKey || settings.geminiKey;

    if (!dartKey || !groqKey) {
        throw new Error("설정에서 API 키를 먼저 입력해주세요.");
    }

    const meta = await getMetaFromTopFrame(sender.tab.id);
    const corpName = meta.corpName || "기업명 확인불가";
    const reportTitle = meta.reportTitle || "공시 서류";

    const disclosureText = await collectDisclosureText(sender.tab.id);

    const finalInput = `
### [분석 가이드라인]
대상 기업: ${corpName}
보고서 제목: ${reportTitle}
접수번호(rcpNo): ${rcpNo}

[공시 원문 내용]
${disclosureText || "본문 수집 실패"}
`.trim();

    const aiResponse = await callGroqDirect(groqKey, finalInput, corpName);

    return {
        success: true,
        corpName,
        reportTitle,
        aiResponse
    };
}

// --- Helper Functions (Scraping & Direct API) ---

async function getMetaFromTopFrame(tabId) {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    const results = await Promise.all((frames || []).map(async (frame) => {
        return chrome.tabs.sendMessage(tabId, { action: "collectMeta" }, { frameId: frame.frameId }).catch(() => null);
    }));

    // 유효한 메타 정보 찾기 (회사명이 있는 것 우선)
    const validMeta = results.filter(m => m && m.corpName);
    if (validMeta.length > 0) {
        return {
            corpName: validMeta[0].corpName,
            reportTitle: validMeta[0].reportTitle
        };
    }

    // 못 찾았으면 아무 메타나, 그마저도 없으면 기본값
    const anyMeta = results.find(m => m && (m.reportTitle || m.pageTitle));
    return {
        corpName: anyMeta?.corpName || null,
        reportTitle: anyMeta?.reportTitle || anyMeta?.pageTitle || "공시 서류"
    };
}

async function collectDisclosureText(tabId) {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    const allow = ["viewer.do", "main.do", "report.do", "opendart", "dart.fss.or.kr"];

    const allowedFrames = (frames || []).filter(f => allow.some(k => f.url.toLowerCase().includes(k)));

    const results = await Promise.all((allowedFrames.length ? allowedFrames : [{ frameId: 0 }]).map(async (frame) => {
        const res = await chrome.tabs.sendMessage(tabId, { action: "collectText" }, { frameId: frame.frameId }).catch(() => null);
        return res?.text || "";
    }));

    let text = results.filter(t => t.length > 500).join("\n\n");
    return text.replace(/\s+/g, " ").trim().substring(0, 18000);
}

async function callGroqDirect(apiKey, content, targetCorp) {
    const url = "https://api.groq.com/openai/v1/chat/completions";
    const systemPrompt = `당신은 대한민국 주식 투자 전문가입니다. 분석 대상은 오직 [${targetCorp}]입니다.

**중요 언어 규칙:**
- 반드시 순수 한국어(한글)만 사용하세요
- 한자, 중국어, 베트남어, 영어 단어를 절대 섞지 마세요
- "신중하게", "결정", "검토" 같은 일상적인 한국어 표현을 사용하세요
- 전문 용어도 한글로 풀어서 설명하세요
- 일반 개인 투자자가 쉽게 이해할 수 있는 말투를 사용하세요`;

    const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: content },
            ],
            temperature: 0.1,
            max_tokens: 3000,
        }),
    });

    if (!resp.ok) {
        const j = await resp.json();
        throw new Error(`AI 호출 실패: ${j?.error?.message || resp.statusText}`);
    }

    const data = await resp.json();
    return data?.choices?.[0]?.message?.content || "(응답 없음)";
}
