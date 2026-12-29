/* 초피의 비밀 지갑 — 실시간 시세 중계 (Vercel Serverless Function)
 *
 * GET /api/quote?symbols=005930.KS,012860.KQ,0011A0.KQ,AAPL,KRW=X
 *   → Yahoo Finance v8 chart API를 병렬로 조회해 공개 시세만 중계한다.
 *     증권사 API 키·계좌 연동 없음. 사용자의 보유 종목은 서버에 저장하지 않는다.
 *
 * 응답: { ok, fetchedAt, usdKrw, quotes: { [symbol]: { symbol, name, price, prevClose,
 *         change, changePct, currency, marketState, updatedAt, ... } } }
 */

'use strict';

var HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
/* 국내 숫자+영문 6자리 단축코드(0011A0.KQ, 0011A0.KS)도 통과한다 */
var SYMBOL_RE = /^[A-Z0-9][A-Z0-9.\-=^]{0,24}$/;
var FX_SYMBOL = 'KRW=X';
var MAX_SYMBOLS = 40;
var TIMEOUT_MS = 4500;

function round(v, d) {
  if (typeof v !== 'number' || !isFinite(v)) return null;
  var p = Math.pow(10, d);
  return Math.round(v * p) / p;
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
  return {
    symbol: reqSym,
    name: meta.longName || meta.shortName || meta.symbol || reqSym,
    shortName: meta.shortName || null,
    price: price,
    prevClose: prevClose,
    change: change,
    changePct: changePct,
    currency: currency,
    marketState: marketStateOf(meta, nowMs),
    updatedAt: updatedAt,
    market: market,
    exchange: meta.fullExchangeName || meta.exchangeName || null,
    exchangeCode: meta.exchangeName || null,
    dayHigh: typeof meta.regularMarketDayHigh === 'number' ? meta.regularMarketDayHigh : null,
    dayLow: typeof meta.regularMarketDayLow === 'number' ? meta.regularMarketDayLow : null,
    fiftyTwoWeekHigh: typeof meta.fiftyTwoWeekHigh === 'number' ? meta.fiftyTwoWeekHigh : null,
    fiftyTwoWeekLow: typeof meta.fiftyTwoWeekLow === 'number' ? meta.fiftyTwoWeekLow : null,
    volume: typeof meta.regularMarketVolume === 'number' ? meta.regularMarketVolume : null
  };
}

async function fetchQuote(sym, nowMs) {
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
          currency: null, marketState: 'CLOSED', updatedAt: null, market: classify(sym),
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
    currency: null, marketState: 'CLOSED', updatedAt: null, market: classify(sym),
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
