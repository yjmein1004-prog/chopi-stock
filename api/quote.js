/* 초피의 비밀 지갑 — 실시간 시세 중계 (Vercel Serverless Function)
 *
 * GET /api/quote?symbols=005930.KS,012860.KQ,0011A0.KQ,AAPL,KRW=X
 *   → 국내 주식(.KS/.KQ)은 네이버 금융 실시간 API(m.stock.naver.com/api/stock/{code}/basic)를
 *     먼저 조회해 정규장 + NXT 프리/애프터마켓 시세를 반영하고, 실패·타임아웃·차단 시 Yahoo Finance v8
 *     chart API로 종목 단위 폴백한다. 미국 주식·지수·환율(KRW=X)은 기존 Yahoo Finance v8 chart API를 쓴다.
 *     증권사 API 키·계좌 연동 없음. 사용자의 보유 종목은 서버에 저장하지 않는다.
 *
 * 응답: { ok, fetchedAt, usdKrw, quotes: { [symbol]: { symbol, name, price, prevClose,
 *         change, changePct, currency, marketState, updatedAt, source, sessionLabel, ... } } }
 *   source: 'naver' | 'yahoo'
 */

'use strict';

var HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
/* 국내 숫자+영문 6자리 단축코드(0011A0.KQ, 0011A0.KS)도 통과한다 */
var SYMBOL_RE = /^[A-Z0-9][A-Z0-9.\-=^]{0,24}$/;
var FX_SYMBOL = 'KRW=X';
var MAX_SYMBOLS = 40;
var TIMEOUT_MS = 4500;

/* 네이버 금융 실시간 시세 — api/search.js 와 같은 도메인·헤더, 실패하면 Yahoo로 폴백 */
var NAVER_BASIC_URL = 'https://m.stock.naver.com/api/stock/';
var NAVER_TIMEOUT_MS = 4500;
var NAVER_COOLDOWN_MS = 60 * 1000;
var naverDownUntil = 0;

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
  if (/=X$/.test(sym)) return 'FX';
  if (sym.charAt(0) === '^') return 'INDEX';
  if (/=F$/.test(sym)) return 'COMMODITY';
  if (/-USD$/.test(sym)) return 'CRYPTO';
  return 'US';
}

function marketStateOf(meta, nowMs) {
  try {
    var p = meta && meta.currentTradingPeriod;
    if (p) {
      var sec = Math.floor(nowMs / 1000);
      if (p.regular && sec >= p.regular.start && sec < p.regular.end) return 'REGULAR';
      if (p.pre && sec >= p.pre.start && sec < p.pre.end) return 'PRE';
      if (p.post && sec >= p.post.start && sec < p.post.end) return 'POST';
    }
  } catch (e) {}
  return 'CLOSED';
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

/* ── 네이버 금융 basic 응답 → 앱 시세 객체 ──────────────────────────
 * 기본 필드: closePrice(정규장 종가 겸 대표 현재가), compareToPreviousClosePrice(전일 대비),
 *            fluctuationsRatio(등락률 %), compareToPreviousPrice.code
 *              ('1' 상한 · '2' 상승 · '3' 보합 · '4' 하한 · '5' 하락)
 * overMarketPriceInfo: NXT 프리/애프터마켓 시간외 시세 (overPrice·overMarketStatus·tradingSessionType…)
 *   closePrice 가 항상 시간외 가격을 품고 있지는 않다(예: LG화학 정규장 279,000 vs NXT 278,500).
 *   그래서 overMarketPriceInfo.overPrice 가 유효하고 상태가 OPEN/CLOSE 이거나 정규장보다 최신이면
 *   그 시간외 가격·등락을 현재가로 쓴다. 없으면 closePrice 와 그 등락을 쓴다. */
function naverTrendSign(code) {
  var c = String(code == null ? '' : code);
  if (c === '4' || c === '5') return -1; /* 하한 · 하락 */
  if (c === '3') return 0;               /* 보합 */
  return 1;                              /* '1' 상한 · '2' 상승 */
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

function toNaverQuote(reqSym, j) {
  if (!j || typeof j !== 'object') return null;
  var closePrice = parseNumber(j.closePrice);
  if (closePrice === null || closePrice <= 0) return null;

  var price = closePrice;
  var diffAmt = parseNumber(j.compareToPreviousClosePrice);
  var diffPct = parseNumber(j.fluctuationsRatio);
  var trendCode = j.compareToPreviousPrice && j.compareToPreviousPrice.code;
  var tradedAt = j.localTradedAt || null;

  var over = (j.overMarketPriceInfo && typeof j.overMarketPriceInfo === 'object') ? j.overMarketPriceInfo : null;
  var overPrice = over ? parseNumber(over.overPrice) : null;
  var overStatus = over ? String(over.overMarketStatus || '').toUpperCase() : '';
  var overSession = over ? String(over.tradingSessionType || '').toUpperCase() : '';
  var overUse = !!(over && overPrice !== null && overPrice > 0 &&
    (overStatus === 'OPEN' || overStatus === 'CLOSE' || isNewerIso(over.localTradedAt, j.localTradedAt)));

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
  if (over && (overSession === 'PRE_MARKET' || overSession === 'AFTER_MARKET') && overStatus === 'OPEN') {
    marketState = overSession === 'PRE_MARKET' ? 'PRE' : 'POST';
  } else if (String(j.marketStatus || '').toUpperCase() === 'OPEN') {
    marketState = 'REGULAR';
  }

  var sessionLabel = sessionLabelOf(marketState);
  if (marketState === 'CLOSED' && overUse && overStatus === 'CLOSE') {
    sessionLabel = overSession === 'PRE_MARKET' ? '프리마켓 마감' : '애프터마켓 마감';
  }

  var exType = j.stockExchangeType && typeof j.stockExchangeType === 'object' ? j.stockExchangeType : null;
  var exchangeName = j.stockExchangeName || (exType && (exType.name || exType.nameEng)) || null;
  var exchangeCode = exType && exType.code ? exType.code : null;

  return {
    symbol: reqSym,
    name: j.stockName || reqSym,
    shortName: j.stockName || null,
    price: price,
    prevClose: prevClose,
    change: change,
    changePct: changePct,
    currency: 'KRW',
    marketState: marketState,
    updatedAt: isoOrNull(tradedAt),
    market: 'KR',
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

async function fetchNaverQuote(sym, nowMs) {
  if (Date.now() < naverDownUntil) return null;
  var code = String(sym || '').replace(/\.(KS|KQ)$/i, '');
  if (!/^[0-9A-Z]{6}$/.test(code)) return null;
  var url = NAVER_BASIC_URL + code + '/basic';
  try {
    var r = await fetchJson(url, NAVER_TIMEOUT_MS);
    if (r.status !== 200 || !r.json) {
      /* 차단(403)·속도제한(429)·서버오류면 잠시 건너뛰어 폴백이 느려지지 않게 한다 */
      if (r.status === 403 || r.status === 429 || r.status >= 500) naverDownUntil = Date.now() + NAVER_COOLDOWN_MS;
      return null;
    }
    return toNaverQuote(sym, r.json);
  } catch (e) {
    naverDownUntil = Date.now() + NAVER_COOLDOWN_MS;
    return null;
  }
}

function toQuote(reqSym, meta, nowMs) {
  var market = classify(reqSym);
  var price = typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice : null;
  var prevClose = null;
  if (typeof meta.chartPreviousClose === 'number') prevClose = meta.chartPreviousClose;
  else if (typeof meta.previousClose === 'number') prevClose = meta.previousClose;
  var change = null;
  var changePct = null;
  if (price !== null && prevClose !== null && prevClose > 0) {
    change = round(price - prevClose, 4);
    changePct = round(((price - prevClose) / prevClose) * 100, 4);
  } else if (typeof meta.regularMarketChangePercent === 'number') {
    changePct = round(meta.regularMarketChangePercent, 4);
  }
  var updatedAt = null;
  if (typeof meta.regularMarketTime === 'number' && meta.regularMarketTime > 0) {
    updatedAt = new Date(meta.regularMarketTime * 1000).toISOString();
  }
  var currency = meta.currency || (market === 'KR' ? 'KRW' : market === 'US' ? 'USD' : null);
  var state = marketStateOf(meta, nowMs);
  return {
    symbol: reqSym,
    name: meta.longName || meta.shortName || meta.symbol || reqSym,
    shortName: meta.shortName || null,
    price: price,
    prevClose: prevClose,
    change: change,
    changePct: changePct,
    currency: currency,
    marketState: state,
    updatedAt: updatedAt,
    market: market,
    exchange: meta.fullExchangeName || meta.exchangeName || null,
    exchangeCode: meta.exchangeName || null,
    dayHigh: typeof meta.regularMarketDayHigh === 'number' ? meta.regularMarketDayHigh : null,
    dayLow: typeof meta.regularMarketDayLow === 'number' ? meta.regularMarketDayLow : null,
    fiftyTwoWeekHigh: typeof meta.fiftyTwoWeekHigh === 'number' ? meta.fiftyTwoWeekHigh : null,
    fiftyTwoWeekLow: typeof meta.fiftyTwoWeekLow === 'number' ? meta.fiftyTwoWeekLow : null,
    volume: typeof meta.regularMarketVolume === 'number' ? meta.regularMarketVolume : null,
    source: 'yahoo',
    sessionLabel: sessionLabelOf(state)
  };
}

async function fetchQuote(sym, nowMs) {
  var market = classify(sym);

  /* 국내 주식(.KS/.KQ): 네이버 금융 실시간 1순위 → 실패하면 아래 Yahoo 폴백 */
  if (market === 'KR') {
    try {
      var nq = await fetchNaverQuote(sym, nowMs);
      if (nq) return nq;
    } catch (e) {}
  }

  var errors = [];
  for (var i = 0; i < HOSTS.length; i++) {
    var url = 'https://' + HOSTS[i] + '/v8/finance/chart/' + encodeURIComponent(sym) + '?interval=1d&range=1d';
    try {
      var r = await fetchJson(url, TIMEOUT_MS);
      if (r.status === 200 && r.json && r.json.chart && r.json.chart.result && r.json.chart.result[0] && r.json.chart.result[0].meta) {
        return toQuote(sym, r.json.chart.result[0].meta, nowMs);
      }
      if (r.status === 404) {
        /* 종목이 없거나 상장폐지 — 다른 호스트를 다시 부르지 않는다 */
        return {
          symbol: sym, name: null, price: null, prevClose: null, change: null, changePct: null,
          currency: null, marketState: 'CLOSED', updatedAt: null, market: market,
          source: 'yahoo', sessionLabel: '장 마감',
          error: 'NOT_FOUND'
        };
      }
      errors.push('HTTP ' + r.status);
    } catch (e) {
      errors.push(String((e && e.name) || e));
    }
  }
  return {
    symbol: sym, name: null, price: null, prevClose: null, change: null, changePct: null,
    currency: null, marketState: 'CLOSED', updatedAt: null, market: market,
    source: 'yahoo', sessionLabel: '장 마감',
    error: 'UNAVAILABLE'
  };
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
    var list = await Promise.all(symbols.map(function (s) { return fetchQuote(s, nowMs); }));
    var quotes = {};
    list.forEach(function (q) { quotes[q.symbol] = q; });

    var fx = quotes[FX_SYMBOL] || null;
    var usdKrw = fx && typeof fx.price === 'number' ? fx.price : null;
    var out = {
      ok: true,
      fetchedAt: new Date(nowMs).toISOString(),
      usdKrw: usdKrw,
      usdKrwPrevClose: fx ? fx.prevClose : null,
      usdKrwChangePct: fx ? fx.changePct : null,
      usdUpdatedAt: fx ? fx.updatedAt : null,
      quotes: quotes
    };
    res.statusCode = 200;
    res.end(JSON.stringify(out));
  } catch (e) {
    res.statusCode = 502;
    res.end(JSON.stringify({ ok: false, error: 'UPSTREAM_FAILED', message: String((e && e.message) || e) }));
  }
};
