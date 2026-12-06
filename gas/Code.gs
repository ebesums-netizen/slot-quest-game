/**
 * SLOT QUEST API (Google Apps Script)
 * スプレッドシートに紐付けた「コンテナバインド」スクリプトとして使います。
 * 初回だけ setup() を実行してシートを作成してください。
 */
var API_VERSION = '0.3.1';
var SCHEMAS = {
  Players:   ['playerId', 'secretHash', 'nickname', 'createdAt', 'lastSeenAt', 'schemaVersion'],
  Saves:     ['playerId', 'revision', 'updatedAt', 'saveB64', 'checksum', 'prevB64'],
  Transfers: ['code', 'playerId', 'expiresAt', 'used'],
  EventLog:  ['createdAt', 'playerId', 'name', 'props'],
  Config:    ['key', 'value']
};
var MAX_B64 = 45000;       // 1セルの文字数上限(5万)に収めるための余裕
var MAX_RAW = 400000;      // 受け付けるセーブJSONの最大長

function setup() {
  Object.keys(SCHEMAS).forEach(function (n) { sheet_(n); });
  var c = sheet_('Config');
  if (c.getLastRow() < 2) {
    c.getRange(2, 1, 2, 2).setValues([['maintenance', 'false'], ['minClientVersion', '0.0.0']]);
  }
  return 'OK';
}

function doGet() { return json_({ ok: true, data: { name: 'SLOT QUEST API', version: API_VERSION, time: new Date().toISOString() } }); }

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    out = route_(req);
  } catch (err) {
    out = fail_('BAD_REQUEST', String(err && err.message || err));
  }
  return json_(out);
}

function route_(req) {
  var a = req.action, p = req.payload || {};
  if (!rate_(req.playerId || 'anon')) return fail_('RATE_LIMITED', 'しばらくしてからお試しください');
  if (a === 'getInit') return ok_({ version: API_VERSION, maintenance: cfg_('maintenance') === 'true', minClientVersion: cfg_('minClientVersion') || '0.0.0', serverTime: new Date().toISOString() });
  if (cfg_('maintenance') === 'true') return fail_('MAINTENANCE', 'メンテナンス中です');
  if (a === 'createPlayer') return createPlayer_();
  if (a === 'redeemTransferCode') return redeem_(p);
  // 以降は認証が必要
  var pl = auth_(req);
  if (!pl) return fail_('UNAUTHORIZED', '認証に失敗しました');
  if (a === 'loadSave') return loadSave_(pl);
  if (a === 'saveProgress') return saveProgress_(pl, req.requestId, p);
  if (a === 'issueTransferCode') return issueCode_(pl);
  if (a === 'logEvents') return logEvents_(pl, p);
  return fail_('UNKNOWN_ACTION', String(a));
}

/* ---------- handlers ---------- */
function createPlayer_() {
  return withLock_(function () {
    var pid = 'p_' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    var secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    var now = new Date().toISOString();
    sheet_('Players').appendRow([pid, hash_(secret), '', now, now, 1]);
    return ok_({ playerId: pid, secret: secret });
  });
}

function loadSave_(pl) {
  var row = findRow_('Saves', 0, pl.id);
  if (!row) return ok_({ revision: 0, save: null });
  var v = row.values;
  return ok_({ revision: Number(v[1]), updatedAt: v[2], save: JSON.parse(ungz_(v[3])) });
}

function saveProgress_(pl, requestId, p) {
  var cached = requestId ? CacheService.getScriptCache().get('rq:' + requestId) : null;
  if (cached) return JSON.parse(cached);                       // 再送でも二重処理しない
  var save = p.save;
  if (!save || typeof save !== 'object' || !Array.isArray(save.mons)) return fail_('INVALID_SAVE', 'セーブ形式が不正です');
  var raw = JSON.stringify(save);
  if (raw.length > MAX_RAW) return fail_('SAVE_TOO_LARGE', 'セーブが大きすぎます');
  var b64 = gz_(raw);
  if (b64.length > MAX_B64) return fail_('SAVE_TOO_LARGE', 'セーブが大きすぎます');
  var res = withLock_(function () {
    var row = findRow_('Saves', 0, pl.id), cur = row ? Number(row.values[1]) : 0;
    if (Number(p.revision) !== cur) return fail_('REVISION_CONFLICT', 'サーバーのデータが更新されています', { serverRevision: cur });
    var now = new Date().toISOString(), next = cur + 1, sh = sheet_('Saves');
    var vals = [pl.id, next, now, b64, checksum_(raw), row ? row.values[3] : ''];
    if (row) sh.getRange(row.index, 1, 1, vals.length).setValues([vals]); else sh.appendRow(vals);
    touch_(pl);
    return ok_({ revision: next });
  });
  if (res.ok && requestId) CacheService.getScriptCache().put('rq:' + requestId, JSON.stringify(res), 21600);
  return res;
}

function issueCode_(pl) {
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code = '';
  for (var i = 0; i < 8; i++) code += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  var exp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  sheet_('Transfers').appendRow([code, pl.id, exp, 'false']);
  return ok_({ code: code, expiresAt: exp });
}

function redeem_(p) {
  var cache = CacheService.getScriptCache(), n = Number(cache.get('redeem:n') || 0);
  if (n > 30) return fail_('RATE_LIMITED', 'しばらくしてからお試しください');
  cache.put('redeem:n', String(n + 1), 60);
  var code = String(p.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 6) return fail_('INVALID_CODE', 'コードが正しくありません');
  return withLock_(function () {
    var row = findRow_('Transfers', 0, code);
    if (!row || String(row.values[3]) === 'true' || new Date(row.values[2]).getTime() < Date.now()) return fail_('INVALID_CODE', 'コードが無効か、期限切れです');
    sheet_('Transfers').getRange(row.index, 4).setValue('true');
    var pid = row.values[1], secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    var prow = findRow_('Players', 0, pid);
    if (!prow) return fail_('INVALID_CODE', 'プレイヤーが見つかりません');
    sheet_('Players').getRange(prow.index, 2).setValue(hash_(secret));   // 新しい秘密に更新(古い端末は無効)
    var srow = findRow_('Saves', 0, pid);
    return ok_({ playerId: pid, secret: secret, revision: srow ? Number(srow.values[1]) : 0, save: srow ? JSON.parse(ungz_(srow.values[3])) : null });
  });
}

function logEvents_(pl, p) {
  var evs = (p.events || []).slice(0, 50);
  if (!evs.length) return ok_({ n: 0 });
  var now = new Date().toISOString(), rows = evs.map(function (e) {
    return [now, pl.id, String(e.n || '').slice(0, 40), JSON.stringify(e.p || {}).slice(0, 500)];
  });
  var sh = sheet_('EventLog');
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 4).setValues(rows);
  return ok_({ n: rows.length });
}

/* ---------- helpers ---------- */
function ok_(data) { return { ok: true, data: data }; }
function fail_(code, message, extra) { var o = { ok: false, error: { code: code, message: message } }; if (extra) o.error.extra = extra; return o; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function sheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, SCHEMAS[name].length).setValues([SCHEMAS[name]]); }
  return sh;
}
function findRow_(name, col, value) {
  var sh = sheet_(name), last = sh.getLastRow();
  if (last < 2) return null;
  var width = SCHEMAS[name].length, all = sh.getRange(2, 1, last - 1, width).getValues();
  for (var i = 0; i < all.length; i++) if (String(all[i][col]) === String(value)) return { index: i + 2, values: all[i] };
  return null;
}
function cfg_(key) { var r = findRow_('Config', 0, key); return r ? String(r.values[1]) : ''; }
function withLock_(fn) { var l = LockService.getScriptLock(); l.waitLock(15000); try { return fn(); } finally { l.releaseLock(); } }
function hash_(s) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s)); }
function checksum_(s) { return hash_(s).slice(0, 16); }
function gz_(s) { return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(s, 'text/plain')).getBytes()); }
function ungz_(b64) { return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip')).getDataAsString(); }
function auth_(req) {
  if (!req.playerId || !req.auth) return null;
  var r = findRow_('Players', 0, req.playerId);
  if (!r) return null;
  var a = hash_(String(req.auth)), b = String(r.values[1]);
  if (a.length !== b.length) return null;
  var d = 0; for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0 ? { id: req.playerId, row: r.index } : null;
}
function touch_(pl) { sheet_('Players').getRange(pl.row, 5).setValue(new Date().toISOString()); }
function rate_(id) {
  var c = CacheService.getScriptCache(), k = 'rl:' + id, n = Number(c.get(k) || 0);
  if (n >= 120) return false;                                   // 1分あたり120回まで
  c.put(k, String(n + 1), 60);
  return true;
}
