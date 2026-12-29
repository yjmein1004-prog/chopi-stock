/* 초피의 비밀 지갑 — 종목 검색 (Vercel Serverless Function) — cs-v6
 *
 * GET /api/search?q=삼성   /  q=AAPL  /  q=012860  /  q=액스비스  /  q=애플
 *   → 네이버 금융 자동완성(m.stock.naver.com/front-api/search/autoComplete?query={q}&target=stock) 단일 출처.
 *     응답의 국내(KOSPI·KOSDAQ)와 미국(NASDAQ·NYSE·AMEX) 종목만 골라 돌려준다.
 *     미국 티커는 그대로 쓰고, 네이버 내부 코드(reutersCode)는 참고 필드 naverCode 로 함께 담는다.
 *
 * 응답: { ok, query, count, results: [{ symbol, name, exchange, exchangeCode, market, currency, type, naverCode? }] }
 */

'use strict';

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var TIMEOUT_MS = 4000;

/* 네이버 금융 자동완성(공개 JSON) */
var NAVER_AC_URL = 'https://m.stock.naver.com/front-api/search/autoComplete?query=';
var NAVER_KR_EXCH = { KOSPI: 'KOSPI', KOSDAQ: 'KOSDAQ', KONEX: 'KONEX', KRX: 'KOSPI' };
var NAVER_US_EXCH = { NASDAQ: 'NASDAQ', NYSE: 'NYSE', AMEX: 'AMEX' };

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
    return { status: res.status, json: json };
  } finally {
    clearTimeout(timer);
  }
}

/* 네이버 자동완성 — 실패(HTTP 오류·파싱 불가·예외)면 null */
async function naverAutocomplete(q) {
  try {
    var r = await fetchJson(NAVER_AC_URL + encodeURIComponent(q) + '&target=stock', TIMEOUT_MS);
    if (r.status !== 200 || !r.json || !r.json.isSuccess || !r.json.result || !Array.isArray(r.json.result.items)) return null;
    return r.json.result.items;
  } catch (e) {
    return null;
  }
}

/* 네이버 자동완성 항목 → 앱 검색 결과 (국내 .KS/.KQ · 미국 티커) */
function mapNaver(x) {
  if (!x || !x.code || !x.name) return null;
  var nation = String(x.nationCode || '').toUpperCase();
  var typeCode = String(x.typeCode || '').toUpperCase();
  var code = String(x.code).trim().toUpperCase();
  var isEtf = !!x.isEtf || x.stockEndType === 'etf';
  if (nation === 'KOR') {
    if (!/^[0-9A-Z]{6}$/.test(code)) return null;
    var exKr = NAVER_KR_EXCH[typeCode];
    if (!exKr) return null;
    return {
      symbol: code + (exKr === 'KOSPI' ? '.KS' : '.KQ'),
      name: x.name,
      exchange: exKr,
      exchangeCode: typeCode,
      market: 'KR',
      currency: 'KRW',
      type: isEtf ? 'etf' : 'stock'
    };
  }
  if (nation === 'USA') {
    /* 네이버는 BRK-B 를 'BRK B' 로 줄 때가 있어 공백을 하이픈으로 바꾼다. 순수 영문 티커는 그대로 */
    var sym = code.replace(/\s+/g, '-');
    if (!/^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/.test(sym)) return null;
    var item = {
      symbol: sym,
      name: x.name,
      exchange: NAVER_US_EXCH[typeCode] || x.typeName || typeCode || null,
      exchangeCode: typeCode || null,
      market: 'US',
      currency: 'USD',
      type: isEtf ? 'etf' : 'stock',
      naverCode: x.reutersCode || null
    };
    return item;
  }
  return null;
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, results: [], error: 'METHOD_NOT_ALLOWED' }));
    return;
  }

  var query = req.query || {};
  var raw = Array.isArray(query.q) ? query.q[0] : query.q;
  var q = String(raw || '').trim().slice(0, 60);
  if (!q) {
    res.statusCode = 400;
    res.end(JSON.stringify({ ok: false, results: [], error: 'q 파라미터가 필요해요. 예: /api/search?q=삼성' }));
    return;
  }

  try {
    var items = await naverAutocomplete(q);
    if (items === null) {
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: false, query: q, count: 0, results: [], error: 'SEARCH_UNAVAILABLE' }));
      return;
    }
    var out = [];
    var seen = {};
    items.forEach(function (x) {
      var item = mapNaver(x);
      if (!item || seen[item.symbol]) return;
      seen[item.symbol] = true;
      out.push(item);
    });
    var results = out.slice(0, 8);
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, query: q, count: results.length, results: results }));
  } catch (e) {
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: false, query: q, count: 0, results: [], error: 'SEARCH_UNAVAILABLE' }));
  }
};
