/* 초피의 비밀 지갑 — 종목 검색 (Vercel Serverless Function)
 *
 * GET /api/search?q=삼성   /  q=AAPL  /  q=012860
 *   → Yahoo Finance 자동완성 API(v6/finance/autocomplete, lang=ko&region=KR)로
 *     한국어 종목명·영문·종목코드를 찾아 준다. 실패해도 앱은 수동 입력으로 동작한다.
 *
 * 응답: { ok, query, results: [{ symbol, name, exchange, exchangeCode, market, currency, type }] }
 */

'use strict';

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
var TIMEOUT_MS = 5000;

/* 한국어 별칭 — 야후 자동완성이 한국어로 찾지 못하는 미국 종목·지수·환율 보조 */
var ALIASES = [
  { keys: ['테슬라'], symbol: 'TSLA', name: '테슬라 (Tesla, Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['애플'], symbol: 'AAPL', name: '애플 (Apple Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['엔비디아'], symbol: 'NVDA', name: '엔비디아 (NVIDIA Corp.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['마이크로소프트', '마소'], symbol: 'MSFT', name: '마이크로소프트 (Microsoft Corp.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['구글', '알파벳'], symbol: 'GOOGL', name: '알파벳 (Alphabet Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['아마존'], symbol: 'AMZN', name: '아마존 (Amazon.com Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['메타', '페이스북'], symbol: 'META', name: '메타 (Meta Platforms Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['넷플릭스'], symbol: 'NFLX', name: '넷플릭스 (Netflix Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['팔란티어'], symbol: 'PLTR', name: '팔란티어 (Palantir Technologies)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['브로드컴'], symbol: 'AVGO', name: '브로드컴 (Broadcom Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['인텔'], symbol: 'INTC', name: '인텔 (Intel Corp.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['퀄컴'], symbol: 'QCOM', name: '퀄컴 (Qualcomm Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['오라클'], symbol: 'ORCL', name: '오라클 (Oracle Corp.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['마이크론'], symbol: 'MU', name: '마이크론 (Micron Technology)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['에이엠디', 'amd'], symbol: 'AMD', name: 'AMD (Advanced Micro Devices)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['티에스엠시', 'tsmc', '대만반도체'], symbol: 'TSM', name: 'TSMC (Taiwan Semiconductor)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['코카콜라'], symbol: 'KO', name: '코카콜라 (Coca-Cola Co.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['펩시', '펩시코'], symbol: 'PEP', name: '펩시코 (PepsiCo Inc.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['디즈니'], symbol: 'DIS', name: '디즈니 (Walt Disney Co.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['월마트'], symbol: 'WMT', name: '월마트 (Walmart Inc.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['코스트코'], symbol: 'COST', name: '코스트코 (Costco Wholesale)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['맥도날드'], symbol: 'MCD', name: '맥도날드 (McDonald\'s Corp.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['스타벅스'], symbol: 'SBUX', name: '스타벅스 (Starbucks Corp.)', market: 'US', currency: 'USD', exchange: 'NASDAQ' },
  { keys: ['나이키'], symbol: 'NKE', name: '나이키 (Nike Inc.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['보잉'], symbol: 'BA', name: '보잉 (Boeing Co.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['제이피모건', 'jp모건'], symbol: 'JPM', name: 'JPMorgan Chase & Co.', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['버크셔'], symbol: 'BRK-B', name: '버크셔 해서웨이 (Berkshire Hathaway B)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['비자'], symbol: 'V', name: '비자 (Visa Inc.)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['일라이릴리', '릴리'], symbol: 'LLY', name: '일라이 릴리 (Eli Lilly)', market: 'US', currency: 'USD', exchange: 'NYSE' },
  { keys: ['에스앤피500', 's&p500', '에스앤피 500'], symbol: '^GSPC', name: 'S&P 500 지수', market: 'US', currency: 'USD', exchange: 'INDEX' },
  { keys: ['나스닥지수', '나스닥 종합'], symbol: '^IXIC', name: '나스닥 종합지수', market: 'US', currency: 'USD', exchange: 'INDEX' },
  { keys: ['다우지수', '다우존스'], symbol: '^DJI', name: '다우존스 산업평균', market: 'US', currency: 'USD', exchange: 'INDEX' },
  { keys: ['비트코인'], symbol: 'BTC-USD', name: '비트코인 (BTC/USD)', market: 'US', currency: 'USD', exchange: 'CRYPTO' },
  { keys: ['이더리움'], symbol: 'ETH-USD', name: '이더리움 (ETH/USD)', market: 'US', currency: 'USD', exchange: 'CRYPTO' }
];

var KR_EXCH = { KSC: 'KOSPI', KOE: 'KOSDAQ', KRX: 'KOSPI' };
var US_EXCH = {
  NMS: 'NASDAQ', NGM: 'NASDAQ', NCM: 'NASDAQ', NYQ: 'NYSE', NYS: 'NYSE',
  ASE: 'AMEX', PCX: 'NYSE Arca', BTS: 'BATS'
};
var TYPE_LABEL = { S: 'stock', E: 'etf', I: 'index', C: 'currency' };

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

async function autocomplete(q) {
  var url = 'https://query1.finance.yahoo.com/v6/finance/autocomplete?query=' + encodeURIComponent(q) + '&lang=ko&region=KR';
  try {
    var r = await fetchJson(url, TIMEOUT_MS);
    if (r.status !== 200 || !r.json) return [];
    var rs = r.json.ResultSet && r.json.ResultSet.Result;
    return Array.isArray(rs) ? rs : [];
  } catch (e) {
    return [];
  }
}

function mapResult(x) {
  if (!x || !x.symbol) return null;
  var type = String(x.type || '');
  var sym = String(x.symbol);
  if (type !== 'S' && type !== 'E' && type !== 'I' && type !== 'C') return null;
  var code = String(x.exch || '');
  var market = null;
  var exchange = x.exchDisp || null;
  var currency = null;
  if (KR_EXCH[code]) { market = 'KR'; currency = 'KRW'; exchange = KR_EXCH[code]; }
  else if (US_EXCH[code]) { market = 'US'; currency = 'USD'; exchange = US_EXCH[code]; }
  else if (sym.indexOf('.KS') > 0) { market = 'KR'; currency = 'KRW'; exchange = 'KOSPI'; }
  else if (sym.indexOf('.KQ') > 0) { market = 'KR'; currency = 'KRW'; exchange = 'KOSDAQ'; }
  else if (sym === 'KRW=X' || sym === 'USDKRW=X') { market = 'FX'; currency = 'KRW'; exchange = '환율'; }
  else if (sym.charAt(0) === '^') { market = 'US'; currency = 'USD'; exchange = 'INDEX'; }
  else return null;
  return {
    symbol: sym,
    name: x.name || sym,
    exchange: exchange,
    exchangeCode: code || null,
    market: market,
    currency: currency,
    type: TYPE_LABEL[type] || 'stock'
  };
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
    var lower = q.toLowerCase();
    var aliasHits = ALIASES.filter(function (a) {
      return a.keys.some(function (k) { return lower.indexOf(k.toLowerCase()) !== -1; });
    });

    var tasks = [autocomplete(q)];
    if (aliasHits.length) {
      aliasHits.slice(0, 2).forEach(function (a) { tasks.push(autocomplete(a.symbol.replace('^', ''))); });
    }
    var batches = await Promise.all(tasks);

    var out = [];
    var seen = {};
    function push(item) {
      if (!item || seen[item.symbol]) return;
      seen[item.symbol] = true;
      out.push(item);
    }
    aliasHits.forEach(function (a) {
      push({ symbol: a.symbol, name: a.name, exchange: a.exchange, exchangeCode: null, market: a.market, currency: a.currency, type: a.symbol.charAt(0) === '^' ? 'index' : 'stock' });
    });
    batches.forEach(function (batch) {
      batch.forEach(function (x) { push(mapResult(x)); });
    });

    /* 한국·미국 종목이 하나도 없으면 해외 목록에서라도 보여 준다 */
    var results = out.slice(0, 8);
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, query: q, count: results.length, results: results }));
  } catch (e) {
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: false, query: q, count: 0, results: [], error: 'SEARCH_UNAVAILABLE' }));
  }
};
