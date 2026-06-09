# DART Disclosure AI Analyzer

> **DART 전자공시 AI 분석 크롬 확장 프로그램**  
> 금융감독원 DART 공시 및 네이버 증권 페이지에서 버튼 하나로 CFA급 AI 분석 리포트를 즉시 생성합니다.

---

## 목차

- [프로젝트 개요](#프로젝트-개요)
- [주요 기능](#주요-기능)
- [시스템 아키텍처](#시스템-아키텍처)
- [전체 동작 플로우](#전체-동작-플로우)
- [기술 스택](#기술-스택)
- [설치 및 실행](#설치-및-실행)
- [API 엔드포인트](#api-엔드포인트)
- [비즈니스 모델](#비즈니스-모델)
- [개발 포인트](#개발-포인트)

---

## 프로젝트 개요

개인 투자자는 DART 공시를 직접 읽기 어렵습니다. 문서 구조가 복잡하고, 어떤 수치가 중요한지 파악하려면 상당한 전문 지식이 필요합니다.

이 확장 프로그램은 **DART 공시 원문을 자동으로 수집 → AI가 핵심만 추출 → 투자자가 바로 읽을 수 있는 리포트**로 변환해줍니다. DART 사이트와 네이버 증권 두 곳 모두에서 동작하며, SaaS 방식으로 회원가입/결제/사용량 관리까지 구현했습니다.

---

## 주요 기능

| 기능 | 설명 |
|------|------|
| **DART 공시 AI 분석** | DART 사이트에서 공시 열람 중 버튼 클릭 → 즉시 분석 |
| **네이버 증권 연동** | 종목 상세 페이지에서 최신 공시 자동 탐색 후 분석 |
| **SaaS 회원 시스템** | Supabase Auth 기반 이메일/비밀번호 로그인 |
| **사용량 관리** | FREE(3회) / PRO(100회~) 티어 관리, 배지로 잔여 횟수 표시 |
| **인앱 결제** | PortOne V2 연동, 분석권 4,900원/100회 충전 |
| **개발자 모드** | DART API 키 + Groq API 키 직접 입력으로 서버 없이 동작 가능 |
| **Evidence Pack** | 공시 원문에서 투자 관련 핵심 문장만 추출하여 AI 토큰 절약 |

---

## 시스템 아키텍처

```
┌─────────────────────────────────────────────────────────┐
│                   Chrome Extension (MV3)                │
│                                                         │
│  ┌────────────┐   ┌──────────────┐   ┌──────────────┐  │
│  │ content.js │   │background.js │   │ popup/options│  │
│  │            │   │              │   │    pages     │  │
│  │ • 페이지   │──▶│ • 메시지 라  │   │              │  │
│  │   텍스트   │   │   우팅       │   │ • 로그인     │  │
│  │   수집     │   │ • SaaS/Dev   │   │ • 사용량     │  │
│  │ • 버튼     │   │   모드 분기  │   │   표시       │  │
│  │   주입     │   │ • 배지 업데이│   │ • 결제       │  │
│  └────────────┘   └──────┬───────┘   └──────────────┘  │
└────────────────────────── │ ──────────────────────────── ┘
                            │ HTTP (SaaS 모드)
                            ▼
┌──────────────────────────────────────────┐
│         Node.js / Express Backend        │
│               (localhost:3000)           │
│                                          │
│  POST /api/analyze      — AI 분석 실행   │
│  POST /api/analyze-by-code — 종목코드로  │
│                              최신공시 탐색│
│  GET  /api/profile      — 유저 정보 조회 │
│  POST /api/payment/complete — 결제 검증  │
│  POST /api/webhook/portone  — 결제 웹훅  │
│  GET  /pay              — 결제 페이지    │
└────────────┬─────────────────────────────┘
             │
      ┌──────┴──────────┐
      │                 │
      ▼                 ▼
┌──────────┐    ┌───────────────┐
│ Supabase │    │  External APIs│
│          │    │               │
│ • Auth   │    │ • DART OpenAPI│
│ • user_  │    │ • Groq (LLaMA)│
│  profiles│    │ • PortOne V2  │
│  테이블  │    │ • 네이버 증권 │
└──────────┘    └───────────────┘
```

---

## 전체 동작 플로우

### 1. DART 사이트에서 분석

```
사용자가 dart.fss.or.kr 공시 페이지 열람
         │
         ▼
content.js: URL에서 rcpNo(접수번호) 추출
         │
         ▼
우측 상단에 [✨ AI 전문 분석] 버튼 주입
         │
         ▼ (버튼 클릭)
background.js: 모드 확인 (SaaS / Dev)
         │
    ┌────┴────┐
    │         │
  SaaS      Dev 모드
    │         │
    ▼         ▼
서버 API    Groq API
직접 호출   직접 호출
    │         │
    └────┬────┘
         │
         ▼
content.js: showModal()로 분석 결과 표시
```

### 2. 네이버 증권에서 분석

```
사용자가 finance.naver.com/item/main?code=XXXXXX 접속
         │
         ▼
content.js: 종목 코드 추출 → [✨ 최신 공시 AI 분석] 버튼 주입
         │
         ▼ (버튼 클릭)
서버 POST /api/analyze-by-code { stockCode }
         │
         ▼
서버: 네이버 증권 스크래핑으로 최신 rcpNo 탐색
    → 실패 시 DART OpenAPI fallback (최근 89일)
         │
         ▼
rcpNo 확보 → background.js가 /api/analyze 호출
         │
         ▼
모달로 AI 분석 리포트 표시
```

### 3. Evidence Pack 알고리즘

공시 원문은 노이즈가 많아 LLM이 일반론으로 회피하는 문제가 있습니다.  
서버에서 투자 관련 키워드(지분, 취득, 처분, 억원, % 등) 주변 문장만 골라 **7,000자 이내 증거팩**을 만들어 AI에 전달합니다.

```
원문 (최대 18,000자)
    │
    ▼
키워드 히트 라인 선별 + 전후 2줄 컨텍스트
    │
    ▼
Evidence Pack (≤7,000자) → Groq LLaMA 3.3 70B
    │
    ▼
CFA 포맷 분석 리포트 (핵심 요약 / 수치 / 시사점 / 대응 스탠스)
```

---

## 기술 스택

### 크롬 확장 (프론트엔드)
| 항목 | 내용 |
|------|------|
| **Manifest** | V3 (Service Worker 방식) |
| **Permissions** | `storage`, `activeTab`, `scripting`, `webNavigation` |
| **Content Script** | dart.fss.or.kr, finance.naver.com 양쪽 주입 |
| **Storage** | `chrome.storage.local` (authToken, mode, API 키 보관) |

### 백엔드 서버
| 항목 | 내용 |
|------|------|
| **Runtime** | Node.js + Express |
| **인증** | Supabase Auth (JWT 검증) |
| **DB** | Supabase PostgreSQL (`user_profiles` 테이블) |
| **AI** | Groq API — LLaMA 3.3 70B Versatile |
| **결제** | PortOne V2 (웹훅 + 직접 검증 이중 처리) |
| **공시 데이터** | DART OpenAPI + 네이버 증권 스크래핑 |

### Supabase DB 스키마

```sql
-- user_profiles 테이블
id           uuid  PRIMARY KEY  -- Supabase Auth user.id
email        text
tier         text  DEFAULT 'FREE'   -- 'FREE' | 'PRO'
usage_count  int   DEFAULT 0
max_usage    int   DEFAULT 3        -- FREE=3, PRO=100~
```

---

## 설치 및 실행

### 사전 준비

아래 API 키/계정을 미리 발급받으세요.

| 서비스 | 용도 | 발급처 |
|--------|------|--------|
| Supabase | 인증 + DB | https://supabase.com |
| DART OpenAPI | 공시 목록 조회 | https://opendart.fss.or.kr |
| Groq | LLaMA AI 분석 | https://console.groq.com |
| PortOne | 결제 (선택) | https://portone.io |

### 1. 백엔드 서버 실행

```bash
cd server
cp .env.example .env
# .env 파일에 발급받은 키 입력

npm install
node index.js
# → http://localhost:3000 에서 실행
```

### 2. 크롬 확장 설치

1. Chrome 주소창에 `chrome://extensions` 입력
2. 우측 상단 **개발자 모드** ON
3. **압축해제된 확장 프로그램을 로드합니다** 클릭
4. 이 프로젝트의 루트 폴더(`dart-analyzer/`) 선택

### 3. 확장 프로그램 설정

확장 아이콘 → **설정(options)** 페이지에서 두 가지 모드 중 선택:

#### SaaS 모드 (권장)
- 이메일/비밀번호로 회원가입 → 로그인
- 서버가 실행 중이어야 함 (`node index.js`)
- FREE 3회 무료 제공, PRO 구매 시 100회 충전

#### 개발자 모드
- DART API 키 + Groq API 키 직접 입력
- 서버 없이 브라우저에서 직접 AI API 호출
- 사용량 제한 없음 (본인 API 키 기준 과금)

---

## API 엔드포인트

### `POST /api/analyze`
공시 원문을 받아 AI 분석 결과 반환.

```json
// Request
{
  "rcpNo": "20240101000001",
  "authToken": "supabase_jwt_token",
  "disclosureText": "공시 원문 텍스트...",
  "clientCorpName": "삼성전자",
  "clientReportTitle": "최대주주등소유주식변동신고서"
}

// Response
{
  "success": true,
  "corpName": "삼성전자",
  "reportTitle": "최대주주등소유주식변동신고서",
  "aiResponse": "━━━━━━━━━━━━━━━━━━━\n📑 분석 리포트\n..."
}
```

### `POST /api/analyze-by-code`
종목 코드로 최신 공시 rcpNo 탐색.

```json
// Request
{ "stockCode": "005930", "authToken": "..." }

// Response
{ "success": true, "rcpNo": "20240101000001", "corpName": "삼성전자", "reportTitle": "..." }
```

### `GET /api/profile`
로그인 유저의 사용량 및 티어 조회.

```json
// Response
{
  "profile": {
    "email": "user@example.com",
    "tier": "PRO",
    "usage_count": 12,
    "max_usage": 100
  }
}
```

### `POST /api/payment/complete`
PortOne 결제 검증 후 DB 업데이트.

```json
// Request
{ "paymentId": "pay-1234567890", "token": "supabase_jwt_token" }

// Response
{ "success": true, "message": "충전 완료! 현재 총 한도: 100회" }
```

---

## 비즈니스 모델

```
FREE 사용자
  └─ 회원가입 시 분석권 3회 무료 제공
  └─ 소진 시 PRO 업그레이드 유도

PRO 사용자
  └─ 4,900원 / 100회 충전
  └─ 소진 후 추가 구매 가능 (누적)
  └─ 잔여 횟수 배지로 실시간 표시
```

---

## 개발 포인트

### iframe 다중 프레임 텍스트 수집
DART 공시는 메인 페이지 + 여러 iframe 구조로 되어 있습니다. `chrome.webNavigation.getAllFrames()`로 모든 프레임을 순회하며 텍스트를 수집하고, `viewer.do`, `report.do` 등 실제 공시 본문이 있는 프레임만 필터링합니다.

### Evidence Pack으로 AI 품질 향상
공시 원문을 그대로 보내면 LLM이 구체적 수치 없이 일반론으로 응답하는 문제가 있었습니다. 키워드 기반 중요 문장 추출 알고리즘(`buildEvidencePack`)으로 토큰을 1/3 이하로 줄이면서 분석 품질을 높였습니다.

### SaaS / Dev 모드 분기
개발자가 자신의 API 키로 테스트할 수 있도록 `Dev 모드`를 별도 구현했습니다. `chrome.storage.local`의 `mode` 값으로 background.js에서 라우팅을 분기합니다.

### 결제 이중 검증 (보안)
PortOne 결제 완료 시 프론트엔드 응답만 믿지 않고, 서버에서 PortOne API를 재호출하여 `status === 'PAID'`를 직접 확인한 후 DB를 업데이트합니다. 웹훅 엔드포인트도 별도로 구현하여 실서비스에서 누락 방지.

---

## 주의사항

- `.env` 파일에는 실제 API 키가 포함되므로 절대 커밋하지 마세요.
- `options.js`의 Supabase URL/ANON KEY는 공개 키이므로 커밋해도 무방하지만, `SERVICE_ROLE_KEY`는 서버(.env)에서만 사용해야 합니다.
- 본 AI 분석은 투자 참고 자료이며, 최종 투자 판단은 투자자 본인의 책임입니다.

---

## 라이선스

MIT License
