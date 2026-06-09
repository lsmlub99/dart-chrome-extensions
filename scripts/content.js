// ============================
// content.js
// ============================

// frame 공통: 텍스트 수집
function getCleanBodyText(maxLen = 15000) {
    return (document.body?.innerText || "")
        .replace(/\s+/g, " ")
        .trim()
        .substring(0, maxLen);
}

// DART 화면에서 "회사명/보고서 제목" 추출 시도
function extractDartMeta() {
    const safeTrim = (s) => String(s || "").replace(/\s+/g, " ").trim();

    // 0순위: DART 전용 셀렉터 (화면 상단)
    const dartSpecificCorp =
        document.querySelector("#corpName")?.innerText ||
        document.querySelector(".page_tit span")?.innerText ||
        document.querySelector(".reportTitle h2")?.innerText?.split('(')[0];

    const ogTitle = safeTrim(document.querySelector('meta[property="og:title"]')?.content);

    // 1순위: 타이틀 후보들
    const titleCandidates = [
        ogTitle,
        safeTrim(document.querySelector(".page_tit h1")?.innerText),
        safeTrim(document.querySelector("#title")?.innerText),
        safeTrim(document.title),
    ].filter(Boolean);

    const pageTitle = (titleCandidates[0] || "").replace(/\s*-\s*Chrome\s*$/i, "").trim();

    let corpNameGuess = safeTrim(dartSpecificCorp);
    let reportTitleGuess = pageTitle;

    // 2순위: 슬래시 패턴
    if (!corpNameGuess && pageTitle.includes("/")) {
        const p = pageTitle.split("/");
        corpNameGuess = safeTrim(p[0]);
        reportTitleGuess = safeTrim(p.slice(1).join("/"));
    }

    // 3순위: 표(Table) 내부 싹쓸이
    if (!corpNameGuess || corpNameGuess === "전자공시시스템" || corpNameGuess === "DART") {
        const els = Array.from(document.querySelectorAll("td, th, span, div.title"));
        const found = els.find(el => /회\s*사\s*명|법\s*인\s*명/.test(el.innerText || ""));
        if (found) {
            const val = found.nextElementSibling || found.closest("tr")?.querySelector("td:last-child");
            const v = safeTrim(val?.innerText);
            if (v && v.length < 30) corpNameGuess = v;
        }
    }

    if (corpNameGuess === "전자공시시스템" || corpNameGuess === "DART") corpNameGuess = null;

    return {
        reportTitle: (reportTitleGuess || "공시 서류").substring(0, 200),
        corpName: corpNameGuess,
    };
}


// 메시지 핸들러
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "collectText") {
        sendResponse({
            text: getCleanBodyText(18000),
            url: window.location.href,
            frame: window.location.href,
        });
        return;
    }

    if (request.action === "collectMeta") {
        sendResponse(extractDartMeta());
        return;
    }
});

// 페이지 타입 감지 및 버튼 주입
async function handleInjection() {
    const host = window.location.hostname;

    if (host.includes("dart.fss.or.kr")) {
        injectDartButton();
    } else if (host.includes("finance.naver.com")) {
        injectNaverButton();
    }
}

// 1. DART용 기존 버튼
async function injectDartButton() {
    if (window.self !== window.top) return;
    const rcpNo = new URLSearchParams(window.location.search).get("rcpNo");
    if (!rcpNo) return;
    if (document.getElementById("dart-ai-card")) return;

    createFloatingCard("✨ AI 전문 분석", startAnalysis);
}

// 2. 네이버 증권용 새로운 버튼
async function injectNaverButton() {
    // 종목 상세 페이지인지 확인 (code 파라미터 존재 여부)
    const stockCode = new URLSearchParams(window.location.search).get("code");
    if (!stockCode || !window.location.pathname.includes("main")) return;
    if (document.getElementById("dart-ai-card")) return;

    createFloatingCard("✨ 최신 공시 AI 분석", () => startNaverAnalysis(stockCode));
}

// 공통 플로팅 카드 생성 함수
function createFloatingCard(btnText, onClick) {
    const card = document.createElement("div");
    card.id = "dart-ai-card";
    card.style.cssText = `
        position: fixed; top: 80px; right: 20px; z-index: 2147483646;
        display: flex; flex-direction: column; align-items: flex-end; gap: 6px;
        pointer-events: none;
    `;

    const btn = document.createElement("button");
    btn.id = "dart-ai-btn";
    btn.innerHTML = btnText;
    btn.style.cssText = `
        pointer-events: auto; padding: 12px 20px;
        background: linear-gradient(135deg, #059669, #10b981); /* 네이버색상 계열 초록색 */
        color: white; border: none; border-radius: 12px; font-weight: 700;
        cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,0.25);
        font-family: 'Pretendard', sans-serif; transition: all 0.2s;
        font-size: 15px; border: 1px solid rgba(255,255,255,0.1);
    `;
    if (window.location.hostname.includes("dart")) {
        btn.style.background = "linear-gradient(135deg, #1e3a8a, #3b82f6)";
    }

    const info = document.createElement("div");
    info.id = "dart-ai-usage-info";
    info.style.cssText = `
        font-size: 11px; color: white; background: rgba(15, 23, 42, 0.7);
        padding: 4px 10px; border-radius: 20px; font-weight: 600;
        backdrop-filter: blur(4px);
    `;
    info.textContent = "분석권 확인 중...";

    card.appendChild(btn);
    card.appendChild(info);
    document.body.appendChild(card);

    btn.addEventListener("click", onClick);
    updateInPageUsage();
}

async function updateInPageUsage() {
    const info = document.getElementById("dart-ai-usage-info");
    if (!info) return;

    try {
        chrome.runtime.sendMessage({ action: "getProfile" }, (data) => {
            if (data?.profile) {
                const p = data.profile;
                const remaining = Math.max(0, p.max_usage - p.usage_count);
                info.textContent = `잔여 분석권: ${remaining}회`;
            } else {
                info.textContent = "로그인 필요";
            }
        });
    } catch (e) {
        info.style.display = 'none';
    }
}

async function startAnalysis() {
    const urlParams = new URLSearchParams(window.location.search);
    const rcpNo = urlParams.get("rcpNo");

    const btn = document.getElementById("dart-ai-btn");
    const originalHTML = btn.innerHTML;
    btn.innerHTML = "🔍 Deep 분석 중...";
    btn.disabled = true;

    try {
        // 이미 background.js에서 모드(SaaS/Local)를 판단하고 
        // 키가 필요한 경우 자체적으로 체크하므로 여기서 중복 체크하지 않음
        const response = await chrome.runtime.sendMessage({
            action: "fetchData",
            rcpNo,
        });

        if (response?.error) {
            // 키가 없는 등의 에러가 발생하면 설정 페이지로 안내
            if (response.error.includes("API 키") || response.error.includes("인증")) {
                alert(response.error);
                chrome.runtime.sendMessage({ action: "openOptions" });
                return;
            }
            throw new Error(response.error);
        }

        // 서버 결과와 브라우저 추출 메타데이터를 병합 (Fallback)
        const localMeta = extractDartMeta();

        const finalTitle =
            (response?.reportTitle && response.reportTitle.trim() !== "공시 서류") ? response.reportTitle : (localMeta.reportTitle || "공시 서류");

        const finalCorp =
            (response?.corpName && response.corpName !== "알수없음") ? response.corpName : (localMeta.corpName || "확인불가");

        showModal(finalTitle, response.aiResponse, finalCorp);

        // 분석 후 잔여 횟수 새로고침
        updateInPageUsage();
    } catch (error) {
        alert("분석 실패: " + error.message);
    } finally {
        btn.innerHTML = originalHTML;
        btn.disabled = false;
    }
}

// 네이버 전용 분석 로직
async function startNaverAnalysis(stockCode) {
    const btn = document.getElementById("dart-ai-btn");
    const originalHTML = btn.innerHTML;
    btn.innerHTML = "🔍 최신 공시 찾는 중...";
    btn.disabled = true;

    try {
        const settings = await chrome.storage.local.get(['authToken']);
        if (!settings.authToken) {
            alert("로그인이 필요합니다. 설정 페이지로 이동합니다.");
            chrome.runtime.sendMessage({ action: "openOptions" });
            return;
        }

        // 1. 서버에 최신 rcpNo 요청
        const resp = await fetch("http://localhost:3000/api/analyze-by-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stockCode, authToken: settings.authToken })
        });
        const data = await resp.json();

        if (data.error) throw new Error(data.error);

        // 2. 찾은 rcpNo로 실제 분석 실행
        btn.innerHTML = "🧠 AI 전문가 분석 중...";
        const analysisResp = await chrome.runtime.sendMessage({
            action: "fetchData",
            rcpNo: data.rcpNo
        });

        if (analysisResp.error) throw new Error(analysisResp.error);

        showModal(data.reportTitle, analysisResp.aiResponse, data.corpName);
        updateInPageUsage();

    } catch (e) {
        alert("분석 실패: " + e.message);
    } finally {
        btn.innerHTML = originalHTML;
        btn.disabled = false;
    }
}

// ✅ 모달을 documentElement에 고정 루트로 마운트(레이아웃 충돌 방지)
function showModal(title, content, corpName) {
    // 기존 모달 제거
    const existing = document.getElementById("dart-ai-root");
    if (existing) existing.remove();

    // 루트 생성
    const root = document.createElement("div");
    root.id = "dart-ai-root";
    root.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.25s ease;
  `;

    const safe = (s) =>
        String(s || "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;");

    // 간단 마크다운 느낌
    const formattedContent = safe(content)
        .replace(/### (.*)/g, '<h4 style="color:#1e40af;margin-top:20px;margin-bottom:8px;border-left:4px solid #3b82f6;padding-left:10px;">$1</h4>')
        .replace(/\*\*(.*)\*\*/g, '<strong style="color:#1d4ed8;">$1</strong>')
        .replace(/\n\n/g, "</p><p>")
        .replace(/\n/g, "<br>");

    // 스크롤 잠금
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    root.innerHTML = `
    <div class="modal-overlay" style="
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.45);
      backdrop-filter: blur(4px);
      pointer-events: auto;
    "></div>

    <div class="modal-content" style="
      position: relative;
      width: min(860px, 92vw);
      max-height: 82vh;
      overflow: hidden;
      background: #fff;
      border-radius: 16px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.35);
      font-family: Pretendard, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      pointer-events: auto;
      display: flex;
      flex-direction: column;
    ">
      <div class="modal-header" style="
        display:flex; align-items:flex-start; justify-content:space-between;
        padding: 18px 22px; border-bottom: 1px solid #e5e7eb;
        background: linear-gradient(180deg, #f8fafc, #ffffff);
      ">
        <div style="min-width:0;">
          <span style="font-size:0.72rem;opacity:0.8;display:block;letter-spacing:1px;font-weight:600;">
            DART AI INSIGHT ENGINE
          </span>
          <h2 style="margin:6px 0 0;font-size:1.15rem;font-weight:900;line-height:1.3; word-break:keep-all;">
            📊 ${safe(title)}
          </h2>
          <div style="margin-top:6px; font-size:0.92rem; color:#475569;">
            대상 기업: <strong>${safe(corpName || "확인불가")}</strong>
          </div>
        </div>
        <button class="modal-close" style="
          border:none; background:transparent; font-size:28px; line-height:1;
          cursor:pointer; color:#334155; padding: 2px 8px;
        ">&times;</button>
      </div>

      <div class="modal-body" style="
        padding: 18px 22px;
        overflow: auto;
        max-height: calc(82vh - 160px);
        background: #ffffff;
        line-height: 1.7;
        font-size: 0.95rem;
        word-break: keep-all;
        color: #0f172a;
      ">
        <p style="margin:0;">${formattedContent}</p>
      </div>

      <div class="modal-footer" style="
        padding: 14px 22px; border-top: 1px solid #e5e7eb;
        display:flex; align-items:center; justify-content:space-between; gap:12px;
        background:#f8fafc;
      ">
        <div style="font-size:0.92rem;color:#64748b;line-height:1.35;">
          ⚠️ 본 분석은 인공지능이 생성한 참고 자료입니다.<br>
          <strong style="color:#475569;">최종 투자의 결정과 책임은 투자자 본인에게 있습니다.</strong>
        </div>
        <button class="modal-close-btn" style="
          padding: 10px 14px; border-radius: 12px;
          border: 1px solid #cbd5e1; background:#fff; cursor:pointer;
          font-weight:800; color:#0f172a;
        ">확인 후 닫기</button>
      </div>
    </div>
  `;

    document.documentElement.appendChild(root);
    setTimeout(() => (root.style.opacity = "1"), 10);

    const close = () => {
        root.style.opacity = "0";
        setTimeout(() => {
            document.documentElement.style.overflow = prevOverflow || "";
            root.remove();
        }, 250);
    };

    root.querySelector(".modal-close").onclick = close;
    root.querySelector(".modal-close-btn").onclick = close;
    root.querySelector(".modal-overlay").onclick = close;
}

setInterval(handleInjection, 2000);
handleInjection();
