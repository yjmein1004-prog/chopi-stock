# 초피의 비밀 지갑 (chopi-stock)

국내(코스피·코스닥) + 미국 주식을 한곳에 모아 실시간 공개 시세·원/달러 환율로 보는 독립 설치형 웹앱(PWA).

- 라이브: https://chopi-stock.vercel.app/
- 보유 종목은 사용자가 직접 입력하며, HTML·저장소에는 심지 않는다. (첫 화면 빈 상태 + `샘플로 둘러보기`)
- 데이터는 기기 `localStorage`(`cs_*`)와 가족 Firebase RTDB `chopistock/{roomKey}`(PIN `0486` 해시 파생)에만 저장한다. 기존 `chopidiary` / `chopiledger` 경로는 건드리지 않는다.
- PIN 잠금(4자리, `0486`) · JSON 백업/복원 · 다크 모드 · 4탭(자산·통계·관심·관리). cs-v3부터 앱을 새로 열 때마다(새 세션마다) 잠금 화면을 먼저 띄우고, 해제 표시는 `sessionStorage`(`cs_pwa_unlocked`)에만 둔다(같은 탭 새로고침은 해제 유지).
- 테마: cs-v2 — 고급스러운 붉은색(소프트 로즈·버건디) 라이트/다크, 딥 루비 가죽 지갑 + 골드 스파크라인 아이콘.
- cs-v4부터 국내 6자리 단축코드는 숫자+영문 대문자 혼합(예: `0011A0` → `0011A0.KQ`, `0011A0.KS`)도 허용하고 소문자는 대문자로 자동 변환한다. 미국 모드의 순수 영문 6자 티커(예: `QCSTIX`)는 막지 않는다.
- cs-v5부터 국내 주식(`.KS`/`.KQ`) 시세는 **네이버 금융 실시간 API**(`https://m.stock.naver.com/api/stock/{code}/basic`)를 1순위로 쓰고(정규장 + NXT 프리/애프터마켓 `overMarketPriceInfo` 반영), 실패·타임아웃·차단 시 Yahoo Finance v8 chart로 종목 단위 폴백한다. 미국 주식·지수·환율(`KRW=X`)은 Yahoo Finance 그대로다. 응답에는 `source`(`'naver'`/`'yahoo'`)와 `sessionLabel`(`정규장`·`프리마켓`·`애프터마켓`·`애프터마켓 마감`·`장 마감`)이 붙는다.

## 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 앱 본체 (단일 파일, 외부 빌드 없음) |
| `sw.js` | 서비스 워커 — `CACHE_VERSION = 'cs-v5'`, `/api/` 는 캐시하지 않고 항상 네트워크(`no-store`) |
| `manifest.webmanifest` | PWA 매니페스트 (`초피의 비밀 지갑`, `standalone`) |
| `icons/` | 앱 아이콘 4종 (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `favicon.png`) |
| `api/quote.js` | `GET /api/quote?symbols=005930.KS,012860.KQ,0011A0.KQ,AAPL,KRW=X` — 국내(.KS/.KQ)는 네이버 금융 실시간 API 1순위 + Yahoo 폴백, 미국·환율은 Yahoo Finance v8 chart API 병렬 중계 (Vercel Serverless) |
| `api/search.js` | `GET /api/search?q=삼성` / `q=AAPL` / `q=액스비스` — 네이버 금융 자동완성(한국어 종목명·영숫자 단축코드 보조)과 Yahoo 자동완성(v6 autocomplete, ko-KR) + 한국어 별칭 |

## API 응답 예시

```
GET /api/quote?symbols=005930.KS,AAPL,KRW=X
{ "ok": true, "fetchedAt": "...", "usdKrw": 1331.06,
  "quotes": { "005930.KS": { "symbol":"005930.KS", "price":180400, "prevClose":178700, "change":1700, "changePct":0.95,
                             "currency":"KRW", "marketState":"CLOSED", "updatedAt":"...",
                             "source":"naver", "sessionLabel":"애프터마켓 마감" }, ... } }
```

증권사 API 키·계좌 연동은 없다. 공개 시세만 중계하며 투자 조언이 아니다.

## Firebase RTDB 규칙

기존 `chopidiary/$room`, `chopiledger/$room` 규칙은 그대로 두고 아래를 추가한다.

```json
"chopistock": { "$room": { ".read": true, ".write": true } }
```

## 검증

`work/chopi-stock-tests/` — Playwright 모바일 390×844 + PC 1280×800 E2E, 가짜 Firebase 동기화 경쟁 상태 테스트, 로컬 API 모사 서버.
