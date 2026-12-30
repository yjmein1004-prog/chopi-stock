# 초피의 비밀 지갑 (chopi-stock)

국내(코스피·코스닥) + 미국 주식을 한곳에 모아 실시간 공개 시세·원/달러 환율로 보는 독립 설치형 웹앱(PWA).

- 라이브: https://chopi-stock.vercel.app/
- 보유 종목은 사용자가 직접 입력하며, HTML·저장소에는 심지 않는다. (첫 화면 빈 상태 + `샘플로 둘러보기`)
- 데이터는 기기 `localStorage`(`cs_*`)와 가족 Firebase RTDB `chopistock/{roomKey}`(PIN `0486` 해시 파생)에만 저장한다. 기존 `chopidiary` / `chopiledger` 경로는 건드리지 않는다.
- PIN 잠금(4자리, `0486`) · JSON 백업/복원 · 다크 모드 · 4탭(자산·통계·메모·관리). cs-v7부터 하단 3번째 탭이 자유 메모장 `메모`다(제목·본문, 상단 고정, 실시간 검색, 삭제). 옛 `관심` 탭은 화면에서 빠졌지만 `cs_watch` 데이터와 동기화 필드는 그대로 보존한다. cs-v3부터 앱을 새로 열 때마다(새 세션마다) 잠금 화면을 먼저 띄우고, 해제 표시는 `sessionStorage`(`cs_pwa_unlocked`)에만 둔다(같은 탭 새로고침은 해제 유지).
- 테마: cs-v2 — 고급스러운 붉은색(소프트 로즈·버건디) 라이트/다크, 딥 루비 가죽 지갑 + 골드 스파크라인 아이콘.
- cs-v4부터 국내 6자리 단축코드는 숫자+영문 대문자 혼합(예: `0011A0` → `0011A0.KQ`, `0011A0.KS`)도 허용하고 소문자는 대문자로 자동 변환한다. 미국 모드의 순수 영문 6자 티커(예: `QCSTIX`)는 막지 않는다.
- cs-v10부터 관리 탭의 메뉴 카드 6개(`증권사`·`시세·환율`·`백업·복원`·`동기화`·`잠금`·`샘플 데이터`)와 `증권사` 목록을 카드 헤더·행 왼쪽의 `⋮⋮` 드래그 손잡이(Pointer Events, 터치·마우스 모두)로 끌어 순서를 바꿀 수 있다. 바꾼 카드 순서는 `settings.manageOrder`(기본 `['broker','fx','data','sync','lock','sample']`)에 저장되어 기기 저장·Firebase 동기화·JSON 백업/복원에 함께 실리고, 모르는 id는 무시하고 빠진 카드는 뒤에 자동으로 보충한다(`sanitizeManageOrder`). 증권사 순서는 `brokers` 배열 자체의 순서를 바꿔 관리 탭 목록·홈 증권사 필터 칩·종목 추가/수정 시트의 증권사 선택 드롭다운에 바로 반영된다. 드래그 중에는 원래 자리가 점선 테두리로 표시되고 손가락·마우스를 따라 반투명 그림자가 움직인다.
- cs-v9부터 중복 등록은 **종목 코드 + 증권사** 기준이다. 증권사가 다르면 같은 종목(예: 삼성전자 키움증권 / 토스증권)을 수량·평균 매수가를 달리해 카드로 따로 등록할 수 있고, 같은 증권사에 같은 종목을 또 넣으려 할 때만 `같은 증권사에 이미 등록된 종목이에요`로 막는다(수정 시에도 다른 카드와 같은 종목+증권사면 막음). 홈 카드·편집·삭제·필터는 모두 카드 `id` 기준이며, 시세는 종목 코드별로 한 번만 조회한다(`trackedSymbols` 중복 제거). 통계의 종목별 비중·최고/최저 수익률은 같은 종목이 두 증권사에 있으면 이름 뒤에 ` · 증권사명`을 붙여 구분한다(보유 종목 수는 중복 없는 종목 수, 도넛은 카드별 조각).
- cs-v8부터 홈 종목 카드의 `평가금액` 아래에 `매입금액`을 함께 표시한다(원화 환산 `m.costKrw`, 환율을 못 받으면 `—`). 미국 종목도 원화 기준 `매입금액`으로 통일하고 평균 매수가는 기존처럼 통화 그대로 보여 준다.
- cs-v7부터 하단 3번째 탭을 `메모`로 교체: 자유 메모장(`cs_memos`, `{ id, title, body, pinned, createdAt, updatedAt }`) — 제목(선택, 80자)·본문(20,000자), 상단 고정, 제목·본문 실시간 검색, 확인 후 삭제, 줄바꿈 유지·3줄 미리보기. Firebase 동기화 페이로드(`chopistock/{roomKey}`)의 `memos` 필드로 폰·PC가 맞춰지고, `holdings`·`brokers`·`settings`·`meta`와 레거시 `watch`(`cs_watch`)는 지우거나 덮어쓰지 않는다. JSON 백업/복원에도 `cs_memos`가 들어가며 옛 백업 파일(메모 없음)도 그대로 복원된다.
- cs-v6부터 국내 주식·미국 주식/ETF·원/달러 환율·종목 검색 **모두 네이버 금융 공개 데이터 단일 출처**로 통합했다(외부 시세 제공자 의존성 없음).
  - 국내 주식(`.KS`/`.KQ`): `https://m.stock.naver.com/api/stock/{code}/basic` — 정규장 + NXT 프리/애프터마켓 `overMarketPriceInfo` 반영.
  - 미국 주식/ETF: `https://m.stock.naver.com/front-api/search/autoComplete?query={sym}&target=stock`으로 정확한 `reutersCode`를 찾아(메모리 24시간 캐시, 예: `AAPL` → `AAPL.O`, `KO` → `KO`, `SCHD` → `SCHD.K`, `BRK-B` → `BRKb`) `https://api.stock.naver.com/stock/{reutersCode}/basic`(없으면 `/etf/{reutersCode}/basic`)을 조회한다. 매칭이 없으면 `.O` → `.N` → `.K` → `.A` → 무접미사 순서로 조회한다. 프리/애프터마켓 `overMarketPriceInfo`도 국내와 같은 규칙으로 반영한다.
  - 원/달러 환율(`KRW=X`): `https://api.stock.naver.com/marketindex/exchange/FX_USDKRW` (하나은행 고시).
  - 종목 검색: 같은 네이버 자동완성만 사용해 국내(`.KS`/`.KQ`)와 미국(티커 그대로, 참고 필드 `naverCode` = `reutersCode`) 결과를 돌려준다.
  - 모든 시세 객체에 `source: 'naver'`와 `sessionLabel`(`정규장`·`프리마켓`·`애프터마켓`·`프리마켓 마감`·`애프터마켓 마감`·`장 마감`)이 붙는다. 실패한 종목만 `price: null, error: 'NOT_FOUND' | 'FETCH_FAILED', source: 'naver'`로 돌려주고 다른 종목·환율에는 영향이 없다.
  - 화면: 히어로 아래 캡션 `시세 출처 · 네이버 금융`, 카드·관심 보조줄 `네이버 · 애프터마켓 마감` / `네이버 · 장 마감` / `네이버 · 프리마켓` 등 국내·미국 동일 표시.

## 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 앱 본체 (단일 파일, 외부 빌드 없음) |
| `sw.js` | 서비스 워커 — `CACHE_VERSION = 'cs-v10'`, `/api/` 는 캐시하지 않고 항상 네트워크(`no-store`) |
| `manifest.webmanifest` | PWA 매니페스트 (`초피의 비밀 지갑`, `standalone`) |
| `icons/` | 앱 아이콘 4종 (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `favicon.png`) |
| `api/quote.js` | `GET /api/quote?symbols=005930.KS,012860.KQ,0011A0.KQ,AAPL,KRW=X` — 국내·미국 주식/ETF·원/달러 환율을 네이버 금융 공개 API로 병렬 중계 (Vercel Serverless) |
| `api/search.js` | `GET /api/search?q=삼성` / `q=AAPL` / `q=액스비스` / `q=애플` — 네이버 금융 자동완성 단일 출처 (국내 `.KS`/`.KQ` + 미국 티커) |

## API 응답 예시

```
GET /api/quote?symbols=005930.KS,AAPL,KRW=X
{ "ok": true, "source": "naver", "fetchedAt": "...", "usdKrw": 1331,
  "usdKrwPrevClose": 1340, "usdKrwChangePct": -0.67, "usdUpdatedAt": "...",
  "quotes": {
    "005930.KS": { "symbol":"005930.KS", "name":"삼성전자", "price":180400, "prevClose":178700, "change":1700, "changePct":0.95,
                   "currency":"KRW", "marketState":"CLOSED", "updatedAt":"...",
                   "source":"naver", "sessionLabel":"애프터마켓 마감" },
    "AAPL": { "symbol":"AAPL", "name":"애플", "shortName":"Apple Inc.", "price":343.6, "prevClose":343.76, "change":-0.16, "changePct":-0.05,
              "currency":"USD", "marketState":"PRE", "updatedAt":"...", "exchange":"NASDAQ", "exchangeCode":"NSQ",
              "source":"naver", "sessionLabel":"프리마켓" },
    "KRW=X": { "symbol":"KRW=X", "name":"원/달러 환율", "price":1331, "prevClose":1340, "change":-9, "changePct":-0.67,
               "currency":"KRW", "marketState":"REGULAR", "market":"FX", "exchange":"하나은행",
               "source":"naver", "sessionLabel":"정규장" }, ... } }
```

증권사 API 키·계좌 연동은 없다. 공개 시세만 중계하며 투자 조언이 아니다.

## Firebase RTDB 규칙

기존 `chopidiary/$room`, `chopiledger/$room` 규칙은 그대로 두고 아래를 추가한다.

```json
"chopistock": { "$room": { ".read": true, ".write": true } }
```

## 검증

`work/chopi-stock-tests/` — Playwright 모바일 390×844 + PC 1280×800 E2E, 가짜 Firebase 동기화 경쟁 상태 테스트, 로컬 API 모사 서버.
