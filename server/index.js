require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const fetch = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));

/* =========================
   App bootstrap
========================= */
const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

/* =========================
   Supabase
========================= */
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
const supabaseAdmin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

/* =========================
   Keys
========================= */
const DART_API_KEY = (process.env.DART_API_KEY || "").replace(/[^\x20-\x7E]/g, "").trim();
const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").replace(/[^\x20-\x7E]/g, "").trim();
const PORTONE_API_KEY = process.env.PORTONE_API_KEY || "";

/* =========================
   Utils
========================= */
function clampStr(s, max = 200) {
    const v = String(s || "").trim();
    return v.length > max ? v.substring(0, max) : v;
}

/**
 * Evidence Pack Builder
 * - DART 원문은 노이즈가 많아서 LLM이 일반론으로 도망침
 * - 핵심 문장/표 주변만 뽑아 '증거팩'으로 만들어 보내면 품질이 확 올라감
 */
function buildEvidencePack(raw, maxChars = 7000) {
    const text = String(raw || "")
        .replace(/\u00a0/g, " ")
        .replace(/[ \t]+/g, " ")
        .replace(/\r/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    const KEYWORDS = [
        // 공시/서식
        "보고서", "신고서", "공시", "제출", "정정", "첨부",
        // 지분/주식
        "최대주주", "특수관계인", "보유", "소유", "지분", "지분율", "주식수", "보유주식",
        "변동", "증감", "취득", "처분", "매수", "매도", "장내", "장외", "특별계정",
        // 자금/재무
        "자금", "조달", "차입", "상환", "발행", "전환사채", "신주인수권", "유상증자", "무상증자",
        "현금", "현금흐름", "매출", "영업이익", "순이익", "자본", "부채",
        // 계약/사업
        "계약", "수주", "해지", "공급", "매출액 대비", "신규", "종료",
        // 리스크
        "소송", "제재", "조사", "중단", "리콜", "규제",
        // 숫자 토큰
        "%", "원", "주", "억원", "백만원"
    ];

    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    const used = new Set();
    const picked = [];

    const hasHit = (s) =>
        KEYWORDS.some(k => s.includes(k)) || /(\d|%|억원|백만원|원|주)/.test(s);

    for (let i = 0; i < lines.length; i++) {
        if (!hasHit(lines[i])) continue;

        // 표 깨짐/문맥 복원 위해 주변 2줄 포함
        for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) {
            if (!used.has(j) && lines[j].length >= 2) {
                used.add(j);
                picked.push(lines[j]);
            }
        }

        if (picked.join("\n").length > maxChars) break;
    }

    let pack = picked.join("\n");

    // 너무 빈약하면 앞부분 일부라도 포함
    if (pack.length < 1200) {
        pack = text.substring(0, maxChars).trim();
    } else {
        pack = pack.substring(0, maxChars);
    }

    return pack;
}

/* =========================
   PortOne 결제 완료 직접 확인 (localhost 환경)
========================= */
app.post('/api/payment/complete', async (req, res) => {
    try {
        const { paymentId, token } = req.body;
        if (!paymentId || !token) return res.status(400).json({ error: '데이터 부족' });

        // 1) 토큰으로 유저 확인
        const { data: { user } } = await supabase.auth.getUser(token);
        if (!user) return res.status(401).json({ error: '인증 실패' });

        // 2) 포트원 토큰
        const authResp = await fetch('https://api.portone.io/login/api-key', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey: PORTONE_API_KEY })
        });
        const { accessToken } = await authResp.json();
        if (!accessToken) throw new Error('PortOne accessToken 획득 실패');

        // 3) 결제 단건 조회
        const payResp = await fetch(`https://api.portone.io/payments/${paymentId}`, {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        const payment = await payResp.json();

        console.log(`[PortOne] Payment Status for ${paymentId}: ${payment.status}`);

        // 4) 상태 확인 후 DB 업데이트
        if (payment.status === 'PAID' || payment.status === 'paid' || payment.status === 'READY') {
            const { data: currentProfile } = await supabaseAdmin
                .from('user_profiles')
                .select('max_usage, tier')
                .eq('id', user.id)
                .single();

            const currentMax = currentProfile?.max_usage || 3;
            const newMax = (String(currentProfile?.tier || '').toUpperCase() === 'PRO') ? currentMax + 100 : 100;

            const { error: updateError } = await supabaseAdmin
                .from('user_profiles')
                .update({ tier: 'PRO', max_usage: newMax })
                .eq('id', user.id);

            if (updateError) throw updateError;

            return res.json({ success: true, message: `충전 완료! 현재 총 한도: ${newMax}회` });
        }

        return res.status(400).json({ error: `결제 상태 미완료: ${payment.status}` });
    } catch (e) {
        console.error('Payment Complete Error:', e);
        res.status(500).json({ error: e.message || '서버 내부 오류' });
    }
});

/* =========================
   결제 페이지 서빙
========================= */
app.get('/pay', (req, res) => {
    const { token } = req.query;
    if (!token) return res.send("인증 토큰이 없습니다.");

    res.send(`
<!DOCTYPE html>
<html>
<head>
  <title>DART AI 분석권 구매</title>
  <script src="https://cdn.portone.io/v2/browser-sdk.js"></script>
  <style>
    body { font-family: -apple-system, sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; background: #f1f5f9; margin: 0; }
    .card { background: white; padding: 2.5rem; border-radius: 1.5rem; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.1); text-align: center; width: 320px; }
    .price { font-size: 2.5rem; font-weight: 800; color: #1e3a8a; margin: 1rem 0; }
    .price span { font-size: 1rem; color: #64748b; font-weight: 400; }
    .btn { background: #2563eb; color: white; border: none; padding: 1rem 2rem; border-radius: 0.75rem; font-weight: 600; cursor: pointer; width: 100%; font-size: 1rem; }
  </style>
</head>
<body>
  <div class="card">
    <div style="font-weight: 700; color: #3b82f6;">DART AI 프리미엄 분석권</div>
    <div class="price">4,900<span> / 100회</span></div>
    <p style="color: #64748b; font-size: 0.9rem;">CFA급 전문가 AI와 함께하는<br>성공 투자의 필수 아이템입니다.</p>
    <button class="btn" onclick="startPay()">지금 분석권 구매하기</button>
  </div>
  <script>
    async function startPay() {
      const response = await PortOne.requestPayment({
        storeId: "store-6f5a0808-8258-418a-bd8e-308844798f65",
        channelKey: "channel-key-c7595cfe-7677-4f6a-9e30-9ae2e1ec7f35",
        paymentId: "pay-" + Date.now(),
        orderName: "프리미엄 분석권 100회",
        totalAmount: 4900,
        currency: "CURRENCY_KRW",
        payMethod: "EASY_PAY",
        customer: { email: "user@example.com" }
      });

      if (response.code === undefined) {
        await fetch('/api/payment/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentId: response.paymentId, token: "${token}" })
        });
        alert("🎉 분석권 100회 충전 완료!");
      }
      window.close();
    }
  </script>
</body>
</html>
  `);
});

/* =========================
   포트원 웹훅 (실서비스)
========================= */
app.post('/api/webhook/portone', express.json(), async (req, res) => {
    try {
        const { payment_id, status } = req.body;
        if (status === 'PAID') {
            const svc = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

            const tokenRes = await fetch('https://api.portone.io/login/api-key', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ apiKey: PORTONE_API_KEY })
            });
            const { accessToken } = await tokenRes.json();
            if (!accessToken) throw new Error('PortOne accessToken 획득 실패(webhook)');

            const payRes = await fetch(`https://api.portone.io/payments/${payment_id}`, {
                headers: { 'Authorization': `Bearer ${accessToken}` }
            });
            const payment = await payRes.json();

            const userEmail = payment.customer?.email;
            if (userEmail) {
                const { error } = await svc
                    .from('user_profiles')
                    .update({ tier: 'PRO', max_usage: 100 })
                    .eq('email', userEmail);
                if (!error) console.log(`[PortOne] User ${userEmail} upgraded to PRO (100)`);
            }
        }

        res.json({ success: true });
    } catch (e) {
        console.error('Webhook Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

/* =========================
   [GET] 유저 정보 조회
========================= */
app.get('/api/profile', async (req, res) => {
    try {
        const authToken = req.headers.authorization?.split(' ')[1];
        if (!authToken) return res.status(401).json({ error: '인증 필요' });

        const { data: { user }, error: authError } = await supabase.auth.getUser(authToken);
        if (authError || !user) return res.status(401).json({ error: '인증 실패' });

        let { data: profile } = await supabaseAdmin
            .from('user_profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        if (!profile) {
            const { data: newProfile } = await supabaseAdmin
                .from('user_profiles')
                .insert([{ id: user.id, email: user.email, tier: 'FREE', usage_count: 0, max_usage: 3 }])
                .select()
                .single();
            profile = newProfile;
        }

        const currentTier = (profile.tier || 'FREE').toUpperCase();
        const correctMax = currentTier === 'PRO' ? (profile.max_usage < 100 ? 100 : profile.max_usage) : 3;

        if (profile.max_usage !== correctMax || profile.tier !== currentTier) {
            const { data: updatedProfile } = await supabaseAdmin
                .from('user_profiles')
                .update({ max_usage: correctMax, tier: currentTier })
                .eq('id', user.id)
                .select()
                .single();
            profile = updatedProfile;
        }

        res.json({
            profile: { ...profile, email: profile.email || user.email, tier: currentTier }
        });
    } catch (e) {
        console.error('Profile Load Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

/* =========================
   [POST] 종목 코드로 최신 공시 찾기 (네이버/다트)
========================= */
app.post('/api/analyze-by-code', async (req, res) => {
    try {
        const { stockCode, authToken } = req.body;
        console.log(`[AnalyzeByCode] Code: ${stockCode}`);

        if (!stockCode) return res.status(400).json({ error: '종목 코드 필요' });
        if (!authToken) return res.status(401).json({ error: '인증 필요' });

        // 사용자 체크
        const { data: { user }, error: authError } = await supabase.auth.getUser(authToken);
        if (authError || !user) {
            console.error(`[AnalyzeByCode] Auth Failed:`, authError?.message || "No user found");
            return res.status(401).json({ error: '인증 실패 (로그인을 다시 해주세요)' });
        }

        const { data: profile } = await supabaseAdmin
            .from('user_profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        if ((profile?.usage_count || 0) >= (profile?.max_usage || 3)) {
            return res.status(403).json({ error: '한도 초과' });
        }

        let rcpNo = null;
        let corpName = null;
        let reportTitle = null;

        // 1) 네이버 증권 스크래핑
        try {
            const naverUrl = `https://finance.naver.com/item/news_notice.naver?code=${stockCode}&type=dart`;
            const naverRes = await fetch(naverUrl, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
                }
            });
            const html = await naverRes.text();
            const rcpMatch = html.match(/(?:rcpNo|article_id)=([0-9]{14})/);
            if (rcpMatch) rcpNo = rcpMatch[1];
        } catch (e) {
            console.error("[AnalyzeByCode] Naver Scrape Error:", e.message);
        }

        // 2) DART API fallback (최근 89일)
        if (!rcpNo) {
            const now = new Date();
            const eightyNineDaysAgo = new Date(now);
            eightyNineDaysAgo.setDate(now.getDate() - 89);
            const bgnDe = eightyNineDaysAgo.toISOString().split('T')[0].replace(/-/g, '');

            const dartUrl = `https://opendart.fss.or.kr/api/list.json?crtfc_key=${DART_API_KEY}&stock_code=${stockCode}&bgn_de=${bgnDe}&page_count=1`;
            const dartRes = await fetch(dartUrl);
            const dartData = await dartRes.json();

            if (dartData.list && dartData.list.length > 0) {
                const first = dartData.list[0];
                rcpNo = first.rcept_no || first.rcp_no;
                corpName = first.corp_name;
                reportTitle = first.report_nm;
            }
        }

        if (!rcpNo) return res.status(404).json({ error: '최근 89일 내 공시 내역을 찾을 수 없습니다.' });

        // 부족한 corpName/reportTitle 보완
        if (!corpName || !reportTitle) {
            const infoRes = await fetch(`https://opendart.fss.or.kr/api/list.json?crtfc_key=${DART_API_KEY}&rcept_no=${rcpNo}`);
            const infoData = await infoRes.json();
            const detail = infoData.list?.[0] || {};
            corpName = corpName || detail.corp_name || "확인중";
            reportTitle = reportTitle || detail.report_nm || "최신 공시 리포트";
        }

        res.json({ success: true, rcpNo, corpName, reportTitle });
    } catch (e) {
        console.error('[AnalyzeByCode] Global Failure:', e);
        res.status(500).json({ error: e.message });
    }
});

/* =========================
   AI 분석 엔진 (읽기 쉬운 리포트 + 객관적 시사점)
========================= */
async function callGroqProfessionalAnalyst(apiKey, evidencePack, corpName, title) {
    // 서버 단 강제 분류 (최대주주등소유주식변동신고서는 의무공시로 확정)
    let disclosureType = "unknown";
    let priceSensitivity = "unknown";

    const isOwnerChange =
        title.includes("최대주주등소유주식변동") ||
        evidencePack.includes("최대주주등 소유주식수") ||
        evidencePack.includes("최대주주등 주식소유현황");

    if (isOwnerChange) {
        disclosureType = "단순/의무공시";
        priceSensitivity = "낮음";
    }

    const systemPrompt = `
당신은 대한민국 기업 공시 분석을 전문으로 하는 수석 CFA입니다.

공시 메타:
- 기업명: ${corpName}
- 보고서명: ${title}
- 공시 유형(서버 판별): ${disclosureType}
- 가격 민감도(서버 판별): ${priceSensitivity}

작성 원칙:
1) 숫자 나열이 아니라, "이 공시가 의미하는 것"과 "의미하지 않는 것"을 분리해 설명하십시오.
2) 이 공시 유형이 단순/의무공시라면, 왜 투자 영향이 제한적인지(논리/근거)를 명확히 쓰고 과장하지 마십시오.
3) '근거:' 같은 반복 표기는 쓰지 마십시오. 대신 핵심 수치는 팩트 요약에서만 간결히 인용하십시오.
4) 매수/매도 지시 금지. 대신 투자자가 취할 수 있는 '모니터링 포인트'와 '반응하지 않아도 되는 이유'를 제시하십시오.
5) 보기 쉽게 짧은 문장/불릿 중심으로 작성하십시오.

출력 포맷(아래 그대로):
━━━━━━━━━━━━━━━━━━━
📑 분석 리포트

🎯 핵심 요약
- (이 공시가 무엇이며, 실질적으로 무엇을 시사하는지 2~3줄)

📌 공시 핵심 내용 요약
- 발행주식수:
- 최대주주등 소유주식수/지분율:
- 직전 대비 증감(주/%) :
- 특이사항(있으면):

🧭 해석 및 시사점
- 의미하는 것:
- 의미하지 않는 것:
- 투자자가 정말 봐야 할 추가 트리거(있으면):

🛡 투자자 관점의 대응 스탠스
- 단기: (체크할 것 2~3개)
- 중기: (체크할 것 2~3개)
- 굳이 반응하지 않아도 되는 경우:

마지막 줄:
⚠️ 본 분석은 정보 제공 목적이며, 최종 판단은 투자자 본인의 책임입니다.
`.trim();

    const userPrompt = `
아래는 공시 원문에서 추출한 "증거팩"입니다. 이 텍스트만 근거로 답하십시오.

[증거팩]
${evidencePack}
`.trim();

    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt }
            ],
            temperature: 0.15,
            top_p: 0.7
        })
    });

    const data = await resp.json();
    if (data?.error?.message) throw new Error(data.error.message);

    return data.choices?.[0]?.message?.content || "분석 생성을 실패했습니다.";
}

/* =========================
   [POST] AI 분석 실행
   - 익스텐션이 이 엔드포인트를 호출
========================= */
app.post('/api/analyze', async (req, res) => {
    try {
        const { rcpNo, authToken, disclosureText, clientCorpName, clientReportTitle } = req.body;
        if (!authToken) return res.status(401).json({ error: '인증 필요' });

        // 사용자 확인 + 한도 체크
        const { data: { user }, error: authError } = await supabase.auth.getUser(authToken);
        if (authError || !user) return res.status(401).json({ error: '인증 실패' });

        const { data: profile } = await supabaseAdmin
            .from('user_profiles')
            .select('*')
            .eq('id', user.id)
            .single();

        const usageLimit = profile?.max_usage || 3;
        const currentUsage = profile?.usage_count || 0;

        if (currentUsage >= usageLimit) {
            return res.status(403).json({ error: `한도 초과 (${currentUsage}/${usageLimit})` });
        }

        const corpName = clampStr(clientCorpName || "알수없음", 120);
        const reportTitle = clampStr(clientReportTitle || "공시 서류", 180);

        const raw = String(disclosureText || "").trim();
        if (raw.length < 400) {
            return res.status(400).json({ error: "공시 본문 텍스트가 너무 짧습니다. iframe 포함 수집 확인 필요" });
        }

        // ✅ 증거팩 생성
        const evidencePack = buildEvidencePack(raw, 7000);
        console.log("[EVIDENCE_PACK_LEN]", evidencePack.length);
        console.log("[EVIDENCE_PACK_HEAD]", evidencePack.slice(0, 300));

        // ✅ AI 분석
        const aiResponse = await callGroqProfessionalAnalyst(
            GROQ_API_KEY,
            evidencePack,
            corpName,
            reportTitle
        );

        // 사용량 업데이트
        await supabaseAdmin
            .from('user_profiles')
            .update({ usage_count: currentUsage + 1 })
            .eq('id', user.id);

        res.json({ success: true, corpName, reportTitle, aiResponse });
    } catch (e) {
        console.error('Analyze Error:', e);
        res.status(500).json({ error: e.message });
    }
});

/* =========================
   Health check (연결 확인용)
========================= */
app.get('/health', (req, res) => {
    res.json({ ok: true, ts: Date.now() });
});

/* =========================
   Run
========================= */
app.listen(3000, () => console.log('SaaS Backend (Portone Full Pack) Running on port 3000'));
