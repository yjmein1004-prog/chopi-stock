/* 초피의 비밀 지갑 — 실시간 시세 중계 (Vercel Serverless Function) — cs-v6
 *
 * GET /api/quote?symbols=005930.KS,012860.KQ,0011A0.KQ,AAPL,KRW=X
 *   → 국내 주식 · 미국 주식/ETF · 원/달러 환율 모두 네이버 금융 공개 데이터 단일 출처로 조회한다.
 *     · 국내 주식(.KS/.KQ)  : https://m.stock.naver.com/api/stock/{code}/basic
 *                              (정규장 + NXT 프리/애프터마켓 overMarketPriceInfo 반영)
 *     · 미국 주식/ETF        : autoComplete(https://m.stock.naver.com/front-api/search/autoComplete?query={sym}&target=stock)로
 *                              정확한 reutersCode 확인(메모리 24시간 캐시) →
 *                              https://api.stock.naver.com/stock/{reutersCode}/basic (없으면 /etf/{reutersCode}/basic).
 *                              매칭이 없으면 .O → .N → .K → .A → 무접미사 순서로 조회한다.
 *     · 원/달러 환율(KRW=X)  : https://api.stock.naver.com/marketindex/exchange/FX_USDKRW (하나은행 고시)
 *     증권사 API 키·계좌 연동 없음. 사용자의 보유 종목은 서버에 저장하지 않는다.
 *
 * 응답: { ok, source:'naver', fetchedAt, usdKrw, usdKrwPrevClose, usdKrwChangePct, usdUpdatedAt,
 *         quotes: { [symbol]: { symbol, name, shortName, price, prevClose, change, changePct, currency,
 *         marketState, updatedAt, market, exchange, exchangeCode, source:'naver', sessionLabel, error? } } }
 *   실패한 종목만 price:null, error:'NOT_FOUND' | 'FETCH_FAILED', source:'naver' 로 돌려주고 다른 종목·환율은 영향 없다.
 */

'use strict';

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
/* 국내 숫자+영문 6자리 단축코드(0011A0.KQ, 0011A0.KS)도 통과한다 */
var SYMBOL_RE = /^[A-Z0-9][A-Z0-9.\-=^]{0,24}$/;
var FX_SYMBOL = 'KRW=X';
var MAX_SYMBOLS = 40;
var FETCH_TIMEOUT_MS = 4500;
var AC_TIMEOUT_MS = 2500;
var US_PROBE_TIMEOUT_MS = 3500;
var US_TOTAL_BUDGET_MS = 8000;

/* 네이버 금융 공개 JSON 엔드포인트 */
var NAVER_KR_BASIC_URL = 'https://m.stock.naver.com/api/stock/';
var NAVER_US_BASIC_URL = 'https://api.stock.naver.com/stock/';
var NAVER_US_ETF_URL = 'https://api.stock.naver.com/etf/';
var NAVER_FX_URL = 'https://api.stock.naver.com/marketindex/exchange/FX_USDKRW';
var NAVER_AC_URL = 'https://m.stock.naver.com/front-api/search/autoComplete?query=';

/* 미국 티커 → 네이버 reutersCode 메모리 캐시 (성공 24시간, 미존재 5분) */
var US_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
var US_MISS_TTL_MS = 5 * 60 * 1000;
var usCodeCache = {};
var US_SUFFIXES = ['.O', '.N', '.K', '.A', ''];

function round(v, d) {
  if (typeof v !== 'number' || !isFinite(v)) return null;
  var p = Math.pow(10, d);
  return Math.round(v * p) / p;
}

/* "180,400" · "1,700" · "0.95" 같은 네이버 문자열 숫자를 number 로 */
function parseNumber(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (v === null || v === undefined) return null;
  var s = String(v).replace(/,/g, '').trim();
  if (!s) return null;
  var n = Number(s);
  return isFinite(n) ? n : null;
}

function cleanSymbols(raw) {
  var out = [];
  var seen = {};
  String(raw || '')
    .split(',')
    .forEach(function (part) {
      var s = String(part || '').trim().toUpperCase();
      if (!s) return;
      if (!SYMBOL_RE.test(s)) return;
      if (seen[s]) return;
      seen[s] = true;
      out.push(s);
    });
  return out.slice(0, MAX_SYMBOLS);
}

function classify(sym) {
  if (/\.(KS|KQ)$/.test(sym)) return 'KR';
  if (sym === FX_SYMBOL) return 'FX';
  return 'US';
}

function sessionLabelOf(state) {
  if (state === 'REGULAR') return '정규장';
  if (state === 'PRE') return '프리마켓';
  if (state === 'POST') return '애프터마켓';
  return '장 마감';
}

async function fetchJson(url, timeoutMs) {
  var ctl = new AbortController();
  var timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, timeoutMs);
  try {
    var res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json,text/plain,*/*',
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8'
      },
      signal: ctl.signal
    });
    var text = await res.text();
    var json = null;
    try { json = JSON.parse(text); } catch (e) {}
    return { status: res.status, json: json, text: text };
  } finally {
    clearTimeout(timer);
  }
}

/* ── 네이버 등락 코드 → 부호 ─────────────────────────────────────────
 * '1' 상한 · '2' 상승 → +, '3' 보합 → 0, '4' 하한 · '5' 하락 → -
 * (환율 fluctuationsType.code 도 같은 체계) */
function naverTrendSign(code) {
  var c = String(code == null ? '' : code);
  if (c === '4' || c === '5') return -1;
  if (c === '3') return 0;
  return 1;
}

function isNewerIso(a, b) {
  var ta = Date.parse(a);
  var tb = Date.parse(b);
  return isFinite(ta) && (!isFinite(tb) || ta > tb);
}

function isoOrNull(v) {
  if (!v) return null;
  var d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/* ── 네이버 basic 응답 → 앱 시세 객체 (국내·미국 공통) ────────────────
 * 기본 필드: closePrice(정규장 종가 겸 대표 현재가), compareToPreviousClosePrice(전일 대비),
 *            fluctuationsRatio(등락률 %), compareToPreviousPrice.code
 *              ('1' 상한 · '2' 상승 · '3' 보합 · '4' 하한 · '5' 하락)
 * overMarketPriceInfo: 시간외 시세 (국내는 NXT 프리/애프터마켓, 미국은 프리/애프터마켓)
 *   overPrice·overMarketStatus·tradingSessionType·compareToPreviousClosePrice·fluctuationsRatio·localTradedAt
 *   closePrice 가 항상 시간외 가격을 품고 있지는 않다(예: LG화학 정규장 279,000 vs NXT 278,500).
 *   그래서 정규장이 열려 있지 않고(!regularOpen) overPrice 가 유효하며 상태가 OPEN/CLOSE 이거나 정규장보다 최신이면
 *   그 시간외 가격·등락을 현재가로 쓴다. 없으면 closePrice 와 그 등락을 쓴다.
 *   정규장이 OPEN 인 동안에는 정규장 가격이 가장 최신이므로 시간외 값으로 덮지 않는다. */
function toNaverQuote(reqSym, j, market, fallbackCurrency) {
  if (!j || typeof j !== 'object') return null;
  var closePrice = parseNumber(j.closePrice);
  if (closePrice === null || closePrice <= 0) return null;

  var regularOpen = String(j.marketStatus || '').toUpperCase() === 'OPEN';
  var price = closePrice;
  var diffAmt = parseNumber(j.compareToPreviousClosePrice);
  var diffPct = parseNumber(j.fluctuationsRatio);
  var trendCode = j.compareToPreviousPrice && j.compareToPreviousPrice.code;
  var tradedAt = j.localTradedAt || null;

  var over = (j.overMarketPriceInfo && typeof j.overMarketPriceInfo === 'object') ? j.overMarketPriceInfo : null;
  var overPrice = over ? parseNumber(over.overPrice) : null;
  var overStatus = over ? String(over.overMarketStatus || '').toUpperCase() : '';
  var overSession = over ? String(over.tradingSessionType || '').toUpperCase() : '';
  var overExtended = overSession === 'PRE_MARKET' || overSession === 'AFTER_MARKET';
  var overNewer = !!(over && isNewerIso(over.localTradedAt, j.localTradedAt));
  var overUse = !!(over && overPrice !== null && overPrice > 0 && !regularOpen &&
    (overStatus === 'OPEN' || (overStatus === 'CLOSE' && overExtended) || overNewer));

  if (overUse) {
    price = overPrice;
    var oAmt = parseNumber(over.compareToPreviousClosePrice);
    var oPct = parseNumber(over.fluctuationsRatio);
    if (oAmt !== null) diffAmt = oAmt;
    if (oPct !== null) diffPct = oPct;
    if (over.compareToPreviousPrice && over.compareToPreviousPrice.code != null) trendCode = over.compareToPreviousPrice.code;
    if (over.localTradedAt) tradedAt = over.localTradedAt;
  }

  var sign = naverTrendSign(trendCode);
  var change = 0;
  var changePct = 0;
  if (sign !== 0) {
    change = round(sign * Math.abs(diffAmt !== null ? diffAmt : 0), 4);
    changePct = round(sign * Math.abs(diffPct !== null ? diffPct : 0), 4);
  }
  var prevClose = round(price - change, 4);

  var marketState = 'CLOSED';
  if (!regularOpen && over && overExtended && overStatus === 'OPEN') {
    marketState = overSession === 'PRE_MARKET' ? 'PRE' : 'POST';
  } else if (regularOpen) {
    marketState = 'REGULAR';
  }

  var sessionLabel = sessionLabelOf(marketState);
  if (marketState === 'CLOSED' && overUse && overStatus === 'CLOSE') {
    sessionLabel = overSession === 'PRE_MARKET' ? '프리마켓 마감' : '애프터마켓 마감';
  }

  var exType = j.stockExchangeType && typeof j.stockExchangeType === 'object' ? j.stockExchangeType : null;
  var exchangeName = j.stockExchangeName || (exType && (exType.name || exType.nameKor || exType.nameEng)) || null;
  var exchangeCode = exType && exType.code ? exType.code : null;
  var currency = (j.currencyType && j.currencyType.code) || fallbackCurrency || (market === 'KR' ? 'KRW' : 'USD');

  return {
    symbol: reqSym,
    name: j.stockName || j.stockNameEng || reqSym,
    shortName: j.stockNameEng || j.stockName || null,
    price: price,
    prevClose: prevClose,
    change: change,
    changePct: changePct,
    currency: currency,
    marketState: marketState,
    updatedAt: isoOrNull(tradedAt),
    market: market,
    exchange: exchangeName,
    exchangeCode: exchangeCode,
    dayHigh: null,
    dayLow: null,
    fiftyTwoWeekHigh: null,
    fiftyTwoWeekLow: null,
    volume: null,
    source: 'naver',
    sessionLabel: sessionLabel
  };
}

/* ── 원/달러 환율(하나은행 고시) exchangeInfo → 앱 시세 객체 ───────────
 * closePrice "1,331.00", fluctuations "-9.00", fluctuationsRatio "-0.67",
 * fluctuationsType.code '5'(하락) · localTradedAt · marketStatus */
function toNaverFxQuote(reqSym, j) {
  var info = j && typeof j === 'object' ? (j.exchangeInfo || j) : null;
  if (!info || typeof info !== 'object') return null;
  var price = parseNumber(info.closePrice);
  if (price === null || price <= 0) return null;

  var fluctAmt = parseNumber(info.fluctuations);
  var fluctPct = parseNumber(info.fluctuationsRatio);
  var trendCode = info.fluctuationsType && info.fluctuationsType.code;
  var sign;
  if (trendCode !== undefined && trendCode !== null && String(trendCode) !== '') sign = naverTrendSign(trendCode);
  else sign = fluctAmt !== null ? (fluctAmt > 0 ? 1 : fluctAmt < 0 ? -1 : 0) : 1;

  var change = 0;
  var changePct = 0;
  if (sign !== 0) {
    change = round(sign * Math.abs(fluctAmt !== null ? fluctAmt : 0), 4);
    changePct = round(sign * Math.abs(fluctPct !== null ? fluctPct : 0), 4);
  }
  var prevClose = round(price - change, 4);

  var open = String(info.marketStatus || '').toUpperCase() === 'OPEN';
  var marketState = open ? 'REGULAR' : 'CLOSED';
  var exType = info.stockExchangeType && typeof info.stockExchangeType === 'object' ? info.stockExchangeType : null;

  return {
    symbol: reqSym,
    name: '원/달러 환율',
    shortName: 'USD/KRW',
    price: price,
    prevClose: prevClose,
    change: change,
    changePct: changePct,
    currency: 'KRW',
    marketState: marketState,
    updatedAt: isoOrNull(info.localTradedAt),
    market: 'FX',
    exchange: (exType && (exType.nameKor || exType.name)) || '하나은행',
    exchangeCode: (exType && exType.code) || null,
    dayHigh: null,
    dayLow: null,
    fiftyTwoWeekHigh: null,
    fiftyTwoWeekLow: null,
    volume: null,
    source: 'naver',
    sessionLabel: sessionLabelOf(marketState)
  };
}

function errorQuote(sym, market, error) {
  return {
    symbol: sym,
    name: null,
    shortName: null,
    price: null,
    prevClose: null,
    change: null,
    changePct: null,
    currency: null,
    marketState: 'CLOSED',
    updatedAt: null,
    market: market,
    exchange: null,
    exchangeCode: null,
    dayHigh: null,
    dayLow: null,
    fiftyTwoWeekHigh: null,
    fiftyTwoWeekLow: null,
    volume: null,
    source: 'naver',
    sessionLabel: '장 마감',
    error: error
  };
}

/* 네이버 basic 호출 결과 분류: { json } 성공 · { missing:true } 미존재(404/409 StockConflict) · { failed:true } 그 외 */
async function fetchNaverBasic(url, timeoutMs) {
  try {
    var r = await fetchJson(url, timeoutMs || FETCH_TIMEOUT_MS);
    if (r.status === 200 && r.json && typeof r.json === 'object' && !r.json.code) return { json: r.json };
    var code = r.json && r.json.code ? String(r.json.code) : '';
    var msg = r.json && r.json.message ? String(r.json.message) : '';
    if (r.status === 404 || r.status === 409 || /StockConflict|Not Exist/i.test(code + ' ' + msg)) return { missing: true };
    return { failed: true, status: r.status };
  } catch (e) {
    return { failed: true, status: 0 };
  }
}

/* 국내 주식(.KS/.KQ) — m.stock.naver.com/api/stock/{code}/basic */
async function fetchKrQuote(sym) {
  var code = String(sym || '').replace(/\.(KS|KQ)$/i, '');
  if (!/^[0-9A-Z]{6}$/.test(code)) return errorQuote(sym, 'KR', 'NOT_FOUND');
  var r = await fetchNaverBasic(NAVER_KR_BASIC_URL + code + '/basic', FETCH_TIMEOUT_MS);
  if (r.json) {
    var q = toNaverQuote(sym, r.json, 'KR', 'KRW');
    return q || errorQuote(sym, 'KR', 'FETCH_FAILED');
  }
  return errorQuote(sym, 'KR', r.missing ? 'NOT_FOUND' : 'FETCH_FAILED');
}

/* 미국 티커 정규화 — BRK-B / BRK B / BRK.B / BRK_B 를 같은 값으로 본다 */
function normUsSymbol(s) {
  return String(s || '').toUpperCase().replace(/[\s._]+/g, '-');
}

/* autoComplete 로 미국 종목의 정확한 reutersCode 찾기 (예: AAPL → AAPL.O, KO → KO, SCHD → SCHD.K, BRK-B → BRKb)
 * 성공 결과는 24시간, 없음은 5분 메모리 캐시. 일시 오류는 캐시하지 않고 null. */
async function resolveNaverUsCode(sym) {
  var now = Date.now();
  var cached = usCodeCache[sym];
  if (cached && cached.exp > now) {
    return cached.hit ? { reutersCode: cached.reutersCode, isEtf: !!cached.isEtf } : null;
  }
  try {
    var r = await fetchJson(NAVER_AC_URL + encodeURIComponent(sym) + '&target=stock', AC_TIMEOUT_MS);
    if (r.status === 200 && r.json && r.json.isSuccess && r.json.result && Array.isArray(r.json.result.items)) {
      var items = r.json.result.items;
      var target = normUsSymbol(sym);
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || String(it.nationCode || '').toUpperCase() !== 'USA') continue;
        var rc = String(it.reutersCode || '').trim();
        if (!rc) continue;
        var codeN = normUsSymbol(it.code);
        if (codeN === target || rc.toUpperCase() === sym || normUsSymbol(rc) === target) {
          var isEtf = !!it.isEtf || it.stockEndType === 'etf';
          usCodeCache[sym] = { hit: true, reutersCode: rc, isEtf: isEtf, exp: now + US_CACHE_TTL_MS };
          return { reutersCode: rc, isEtf: isEtf };
        }
      }
      usCodeCache[sym] = { hit: false, exp: now + US_MISS_TTL_MS };
      return null;
    }
  } catch (e) {}
  return null;
}

/* api.stock.naver.com/stock/{reutersCode}/basic → 안 되면 /etf/{reutersCode}/basic */
async function fetchUsBasicOnce(reutersCode) {
  var enc = encodeURIComponent(reutersCode);
  var r1 = await fetchNaverBasic(NAVER_US_BASIC_URL + enc + '/basic', US_PROBE_TIMEOUT_MS);
  if (r1.json) return r1;
  var r2 = await fetchNaverBasic(NAVER_US_ETF_URL + enc + '/basic', US_PROBE_TIMEOUT_MS);
  if (r2.json) return r2;
  if (r1.failed || r2.failed) return { failed: true };
  return { missing: true };
}

/* 미국 주식·ETF — autoComplete 매칭 reutersCode 우선, 없거나 실패하면 .O/.N/.K/.A/무접미사 순서로 조회 */
async function fetchUsQuote(sym) {
  var started = Date.now();
  var matched = await resolveNaverUsCode(sym);
  var sawFailure = false;

  if (matched && matched.reutersCode) {
    var first = await fetchUsBasicOnce(matched.reutersCode);
    if (first.json) {
      var q0 = toNaverQuote(sym, first.json, 'US', 'USD');
      if (q0) return q0;
      sawFailure = true;
    } else if (first.failed) {
      sawFailure = true;
    }
  }

  for (var i = 0; i < US_SUFFIXES.length; i++) {
    if (Date.now() - started > US_TOTAL_BUDGET_MS) {
      sawFailure = true;
      break;
    }
    var rc = sym + US_SUFFIXES[i];
    var r = await fetchUsBasicOnce(rc);
    if (r.json) {
      var q = toNaverQuote(sym, r.json, 'US', 'USD');
      if (q) return q;
      sawFailure = true;
    } else if (r.failed) {
      sawFailure = true;
    }
  }
  return errorQuote(sym, 'US', sawFailure ? 'FETCH_FAILED' : 'NOT_FOUND');
}

/* 원/달러 환율(KRW=X) — 하나은행 고시 */
async function fetchFxQuote(sym) {
  try {
    var r = await fetchJson(NAVER_FX_URL, FETCH_TIMEOUT_MS);
    if (r.status === 200 && r.json) {
      var q = toNaverFxQuote(sym, r.json);
      if (q) return q;
      return errorQuote(sym, 'FX', 'FETCH_FAILED');
    }
    if (r.status === 404) return errorQuote(sym, 'FX', 'NOT_FOUND');
    return errorQuote(sym, 'FX', 'FETCH_FAILED');
  } catch (e) {
    return errorQuote(sym, 'FX', 'FETCH_FAILED');
  }
}

async function fetchQuote(sym) {
  var market = classify(sym);
  if (market === 'KR') return fetchKrQuote(sym);
  if (market === 'FX') return fetchFxQuote(sym);
  return fetchUsQuote(sym);
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=30');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'METHOD_NOT_ALLOWED' }));
    return;
  }

  var query = req.query || {};
  var raw = Array.isArray(query.symbols) ? query.symbols.join(',') : query.symbols;
  var symbols = cleanSymbols(raw);
  if (!symbols.length) {
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, error: 'symbols 파라미터가 필요해요. 예: /api/quote?symbols=005930.KS,AAPL' }));
    return;
  }
  if (symbols.indexOf(FX_SYMBOL) === -1) symbols.push(FX_SYMBOL);

  var nowMs = Date.now();
  try {
    var list = await Promise.all(symbols.map(function (s) { return fetchQuote(s); }));
    var quotes = {};
    list.forEach(function (q) { quotes[q.symbol] = q; });

    var fx = quotes[FX_SYMBOL] || null;
    var usdKrw = fx && typeof fx.price === 'number' ? fx.price : null;
    var out = {
      ok: true,
      source: 'naver',
      fetchedAt: new Date(nowMs).toISOString(),
      usdKrw: usdKrw,
      usdKrwPrevClose: fx && usdKrw !== null ? fx.prevClose : null,
      usdKrwChangePct: fx && usdKrw !== null ? fx.changePct : null,
      usdUpdatedAt: fx && usdKrw !== null ? fx.updatedAt : null,
      quotes: quotes
    };
    res.statusCode = 200;
    res.end(JSON.stringify(out));
  } catch (e) {
    res.statusCode = 502;
    res.end(JSON.stringify({ ok: false, error: 'UPSTREAM_FAILED', message: String((e && e.message) || e) }));
  }
};
