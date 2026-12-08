/**
 * チョコっちゃ‼フェスタ2027 運営ボード用 API（Google Apps Script） v7
 * データ：スプレッドシート「チョコっちゃ‼運営サイト_データ」
 * 閲覧：パスワード不要（URLを知っている人は誰でも見られる）。
 * コメント：誰でも書ける（名前の入力が必須）。管理者はコメントを削除（非表示）できる。
 * 管理：members シートで role が admin の行の pass 列（日髙さんのパスワード）でだけ、
 *       タスクの追加・編集、書き込み、非表示ができる。パスワードはこのコードには書かない。
 *
 * LINE連絡（v7）：実行委員会のLINEグループに、LINE公式アカウント（Messaging API）から連絡文を送る。
 *       送るのは管理モードの「LINEに送る」を押したときだけ。チャネルアクセストークンはシートに置かず、
 *       Apps Script の「プロジェクトの設定」→「スクリプト プロパティ」に LINE_TOKEN として保存する。
 *
 * コードを貼り替えたら：デプロイ → デプロイを管理 → 鉛筆（編集）→ バージョン「新バージョン」→ デプロイ
 * （URL は変わらない）
 */

var TZ = 'Asia/Tokyo';
var MAX_TEXT = 1000;
var MAX_NAME = 20;
// パスワードなしで使える操作（閲覧とコメント）
var PUBLIC = { data: 1, post: 1 };
var TYPES = { done: 1, question: 1, reply: 1, note: 1 };
var KINDS = { d: 1, p: 1, x: 1, m: 1 };
// 優先度 1（最優先）〜4（なし）、状態（空欄＝日付から自動）
var PRIOS = { '1': 1, '2': 1, '3': 1, '4': 1 };
var STATES = { '': 1, todo: 1, doing: 1, hold: 1, done: 1 };
// スプレッドシートの ID（単独のプロジェクトとして作った場合にも使う）
var SS_ID = '1A-ua2SoD1iGm5jk9CcYlWyCvWYn9zivrOC0eu0aTMHQ';

function doGet() {
  return json_({ ok: true, service: 'chocotcha-ops', version: 7 });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  // LINE からの通知（Webhook）。パスワードは付かないので、ここで先に受ける
  if (Array.isArray(req.events)) {
    try { lineWebhook_(req.events); } catch (err) {}
    return json_({ ok: true });
  }
  var me = null;
  var pass = String(req.pass || '').trim();
  // 閲覧とコメントはパスワードなしで可。パスワードが付いていれば管理者として確認する。
  if (pass || !PUBLIC[req.action]) {
    me = auth_(pass);
    if (me === 'not_configured') return json_({ ok: false, error: 'not_configured' });
    if (!me) {
      Utilities.sleep(800); // 総当たりを遅くする
      return json_({ ok: false, error: pass ? 'bad_pass' : 'admin_only' });
    }
  }
  try {
    switch (req.action) {
      case 'data':
        return json_(loadAll_(me));
      case 'post':
        return json_(addPost_(req, me));
      case 'hide':
        return json_(setHidden_(req.task, !!req.hidden));
      case 'addTask':
        return json_(addTask_(req.task || {}, me));
      case 'editTask':
        return json_(editTask_(req.task || {}, me));
      case 'deletePost':
        return json_(deletePost_(req.id));
      case 'patchTask':
        return json_(patchTask_(req.task || {}, me));
      case 'lineInfo':
        return json_(lineInfo_());
      case 'lineSetGroup':
        return json_(lineSetGroup_(req.group));
      case 'lineSend':
        return json_(lineSend_(req, me));
      case 'lineCancel':
        return json_(lineCancel_(req.id));
      default:
        return json_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    return json_({ ok: false, error: 'server_error', message: String(err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ss_() {
  return SpreadsheetApp.getActive() || SpreadsheetApp.openById(SS_ID);
}

function sheet_(name) {
  return ss_().getSheetByName(name);
}

function rows_(name) {
  var v = sheet_(name).getDataRange().getDisplayValues();
  var head = v.shift();
  return v.filter(function (r) { return r.join('') !== ''; }).map(function (r) {
    var o = {};
    head.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  });
}

function readConfig_() {
  var o = {};
  if (!sheet_('config')) return o; // config タブがなくても表示は止めない
  rows_('config').forEach(function (r) { o[r.key] = String(r.value || '').trim(); });
  return o;
}

// 管理者（role が admin の行）のパスワードと一致するか確認する。
// 管理者のパスワードが未入力なら not_configured。admin 以外の行の pass は使わない。
function auth_(pass) {
  pass = String(pass || '').trim();
  var any = false, hit = null;
  rows_('members').forEach(function (m) {
    if (String(m.role || '').trim().toLowerCase() !== 'admin') return;
    var p = String(m.pass || '').trim();
    if (p) any = true;
    if (p && pass && p === pass) hit = m;
  });
  if (!any) return 'not_configured';
  if (!hit) return null;
  return { key: hit.key, name: hit.name, admin: true };
}

function loadAll_(me) {
  var cfg = readConfig_();
  return {
    ok: true,
    me: me,
    admin: !!(me && me.admin),
    updated: cfg.updated || '',
    members: rows_('members').map(function (m) {
      return { key: m.key, name: m.name, color: m.color, post: m.post }; // パスワードは返さない
    }),
    lanes: rows_('lanes'),
    tasks: rows_('tasks'),
    posts: rows_('posts').filter(function (p) { return String(p.hidden || '').toUpperCase() !== 'TRUE'; }),
    status: rows_('status')
  };
}

function clean_(s, max) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (s.length > max) s = s.slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // 数式として解釈させない
  return s;
}

function addPost_(req, me) {
  var type = String(req.type || '');
  var who;
  if (me) {
    if (!TYPES[type]) return { ok: false, error: 'bad_type' };
    who = me.key;
  } else {
    // 管理者以外はコメントのみ。名前は必須。
    if (type !== 'note') return { ok: false, error: 'admin_only' };
    who = clean_(req.name, MAX_NAME);
    if (!who) return { ok: false, error: 'need_name' };
    // メンバーの内部ID（hidaka など）は主催の書き込みと区別できなくなるので使わせない
    var keys = rows_('members').map(function (m) { return String(m.key).toLowerCase(); });
    if (keys.indexOf(who.replace(/^'/, '').toLowerCase()) >= 0) return { ok: false, error: 'bad_name' };
    if (tooMany_()) return { ok: false, error: 'busy' };
  }
  var text = clean_(req.text, MAX_TEXT);
  if (!text && type !== 'done') return { ok: false, error: 'empty' };
  var task = clean_(req.task, 20);
  var tasks = rows_('tasks').map(function (t) { return t.id; });
  if (tasks.indexOf(task) < 0) return { ok: false, error: 'bad_task' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var id = 'p' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    var at = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    sheet_('posts').appendRow([id, at, task, who, type, text, me ? clean_(req.parent, 20) : '']);
    return { ok: true, id: id, at: at };
  } finally {
    lock.releaseLock();
  }
}

// いたずら対策：パスワードなしのコメントは10分間に全体で40件まで
function tooMany_() {
  var c = CacheService.getScriptCache();
  var n = parseInt(c.get('pubposts') || '0', 10) + 1;
  c.put('pubposts', String(n), 600);
  return n > 40;
}

// コメントを削除（posts シートの hidden 列を TRUE にする。行は残る）
function deletePost_(id) {
  id = clean_(id, 20);
  var sh = sheet_('posts');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var v = sh.getDataRange().getValues();
    var col = v[0].indexOf('hidden');
    if (col < 0) { col = v[0].length; sh.getRange(1, col + 1).setValue('hidden'); }
    for (var i = 1; i < v.length; i++) {
      if (String(v[i][0]) === id) {
        sh.getRange(i + 1, col + 1).setValue('TRUE');
        return { ok: true };
      }
    }
    return { ok: false, error: 'bad_post' };
  } finally {
    lock.releaseLock();
  }
}

function setHidden_(task, hidden) {
  task = clean_(task, 20);
  var sh = sheet_('status');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var v = sh.getDataRange().getValues();
    var at = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    for (var i = 1; i < v.length; i++) {
      if (String(v[i][0]) === task) {
        sh.getRange(i + 1, 2, 1, 2).setValues([[hidden ? 'TRUE' : 'FALSE', hidden ? at : '']]);
        return { ok: true };
      }
    }
    sh.appendRow([task, hidden ? 'TRUE' : 'FALSE', hidden ? at : '']);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function isDate_(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z').getTime());
}

// 追加・編集で共通の入力チェック。問題があれば { error }、なければ列名→値 を返す。
function checkTask_(t) {
  var title = clean_(t.title, 200);
  if (!title) return { error: 'task_title' };
  var lanes = rows_('lanes').map(function (l) { return l.key; });
  var lane = String(t.lane || '');
  if (lanes.indexOf(lane) < 0) return { error: 'task_lane' };
  var keys = rows_('members').map(function (m) { return m.key; });
  var owners = (Array.isArray(t.owners) ? t.owners : String(t.owners || '').split(','))
    .map(function (k) { return String(k).trim(); })
    .filter(function (k) { return keys.indexOf(k) >= 0; });
  if (!owners.length) return { error: 'task_owner' };
  var start = String(t.start || ''), end = String(t.end || start);
  if (!isDate_(start) || !isDate_(end) || end < start) return { error: 'task_date' };
  var f = { lane: lane, title: title, owners: owners.join(','), start: "'" + start, end: "'" + end,
    ref: clean_(t.ref, 60), note: clean_(t.note, 300),
    priority: PRIOS[String(t.priority)] ? String(t.priority) : '4',
    state: STATES[String(t.state || '')] ? String(t.state || '') : '' };
  if (KINDS[t.kind]) f.kind = t.kind; // 種別は画面からは送らない（既存の値を残す）
  return { f: f };
}

// tasks シートの見出し（列名→列番号）。priority・state の列がなければ足す。
function taskHead_(sh) {
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  ['priority', 'state'].forEach(function (h) {
    if (head.indexOf(h) < 0) { head.push(h); sh.getRange(1, head.length).setValue(h); }
  });
  return head;
}

function addTask_(t, me) {
  var c = checkTask_(t);
  if (c.error) return { ok: false, error: c.error };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('tasks');
    var head = taskHead_(sh);
    var v = sh.getDataRange().getDisplayValues();
    var oc = head.indexOf('order'), maxId = 0, maxOrder = 0;
    for (var i = 1; i < v.length; i++) {
      var n = parseInt(String(v[i][0]).replace(/\D/g, ''), 10);
      if (n > maxId) maxId = n;
      var o = parseInt(v[i][oc], 10);
      if (o > maxOrder) maxOrder = o;
    }
    var id = 't' + ('00' + (maxId + 1)).slice(-3);
    c.f.id = id; c.f.order = maxOrder + 1;
    if (!c.f.kind) c.f.kind = 'd';
    sh.appendRow(head.map(function (h) { return c.f[h] == null ? '' : c.f[h]; }));
    var at = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    setConfig_('updated', at + ' JST｜' + me.name + 'がタスクを追加');
    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}

// 指定した列だけ書き換える（id と並び順は変えない）
function writeTask_(id, f, me, what) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_('tasks');
    var head = taskHead_(sh);
    var v = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues();
    for (var i = 1; i < v.length; i++) {
      if (String(v[i][0]) === id) {
        // 変わる列だけ書く（ほかの列を書き戻すと日付の文字が日付型に変わることがあるため）
        head.forEach(function (h, j) { if (h !== 'id' && h !== 'order' && f.hasOwnProperty(h)) sh.getRange(i + 1, j + 1).setValue(f[h]); });
        var at = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
        setConfig_('updated', at + ' JST｜' + me.name + 'が' + what + '（' + id + '）');
        return { ok: true, id: id };
      }
    }
    return { ok: false, error: 'bad_task' };
  } finally {
    lock.releaseLock();
  }
}

function editTask_(t, me) {
  var c = checkTask_(t);
  if (c.error) return { ok: false, error: c.error };
  return writeTask_(clean_(t.id, 20), c.f, me, 'タスクを編集');
}

// 状態・優先度だけを変える（ボードの移動、丸印で完了など）
function patchTask_(t, me) {
  var f = {};
  if (t.hasOwnProperty('state')) {
    if (!STATES[String(t.state || '')]) return { ok: false, error: 'bad_state' };
    f.state = String(t.state || '');
  }
  if (t.hasOwnProperty('priority')) {
    if (!PRIOS[String(t.priority)]) return { ok: false, error: 'bad_prio' };
    f.priority = String(t.priority);
  }
  if (!Object.keys(f).length) return { ok: false, error: 'bad_request' };
  return writeTask_(clean_(t.id, 20), f, me, f.state != null ? '状態を変更' : '優先度を変更');
}

function setConfig_(key, value) {
  var sh = sheet_('config');
  if (!sh) { sh = ss_().insertSheet('config'); sh.appendRow(['key', 'value', '説明']); }
  var v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][0]) === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value, '']);
}


// ===================== LINE連絡（v7） =====================
// 送信先のグループは、公式アカウントをグループに招待したときの通知（Webhook）で候補に入り、
// 管理モードで日髙さんが選んだものだけを使う。
// line タブ：id・created・by・text・status（draft＝下書き／sent＝送信済み／cancel＝取り消し）・sent_at・note
var LINE_API = 'https://api.line.me/v2/bot';
var LINE_MAX = 4000;
var LINE_HEAD = ['id', 'created', 'by', 'text', 'status', 'sent_at', 'note'];

function lineToken_() {
  return String(PropertiesService.getScriptProperties().getProperty('LINE_TOKEN') || '').trim();
}

function lineFetch_(method, path, body) {
  var token = lineToken_();
  if (!token) return { code: 0, body: { message: 'no_token' } };
  var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var r = UrlFetchApp.fetch(LINE_API + path, opt);
  var j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) {}
  return { code: r.getResponseCode(), body: j };
}

function lineSheet_() {
  var sh = sheet_('line');
  if (!sh) { sh = ss_().insertSheet('line'); sh.appendRow(LINE_HEAD); }
  return sh;
}

function propJson_(key, def) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(key) || ''); } catch (e) { return def; }
}

// Webhook：グループに参加した・グループで発言があったときに、そのグループを送信先の候補に入れる。
// Apps Script では署名ヘッダーを読めないので、LINE に「本当にそのグループにいるか」を問い合わせて確かめる。
function lineWebhook_(events) {
  var c = CacheService.getScriptCache();
  var props = PropertiesService.getScriptProperties();
  events.slice(0, 5).forEach(function (ev) {
    var src = ev && ev.source;
    if (!src || src.type !== 'group' || !/^C[0-9a-f]{32}$/.test(String(src.groupId || ''))) return;
    var gid = src.groupId;
    if (ev.type === 'leave') {
      var cand0 = propJson_('LINE_CANDIDATES', []).filter(function (g) { return g.id !== gid; });
      props.setProperty('LINE_CANDIDATES', JSON.stringify(cand0));
      if (props.getProperty('LINE_GROUP') === gid) props.deleteProperty('LINE_GROUP');
      return;
    }
    if (c.get('lg_' + gid)) return; // 同じグループの確認は10分に1回まで
    c.put('lg_' + gid, '1', 600);
    var r = lineFetch_('get', '/group/' + gid + '/summary');
    if (r.code !== 200) return;
    var cand = propJson_('LINE_CANDIDATES', []).filter(function (g) { return g.id !== gid; });
    cand.unshift({ id: gid, name: String(r.body.groupName || '').slice(0, 50), at: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') });
    props.setProperty('LINE_CANDIDATES', JSON.stringify(cand.slice(0, 5)));
  });
  return { ok: true };
}

function lineRows_() {
  var v = lineSheet_().getDataRange().getDisplayValues();
  var head = v.shift();
  return v.map(function (r, i) {
    var o = { row: i + 2 };
    head.forEach(function (h, j) { o[h] = r[j]; });
    return o;
  }).filter(function (o) { return o.id; });
}

function lineInfo_() {
  var token = !!lineToken_();
  var gid = String(PropertiesService.getScriptProperties().getProperty('LINE_GROUP') || '');
  var cand = propJson_('LINE_CANDIDATES', []);
  var group = null, quota = null;
  if (token && gid) {
    var s = lineFetch_('get', '/group/' + gid + '/summary');
    var n = lineFetch_('get', '/group/' + gid + '/members/count');
    group = { name: s.code === 200 ? String(s.body.groupName || '') : '', ok: s.code === 200, count: n.code === 200 ? n.body.count : null };
  }
  if (token) {
    var q = lineFetch_('get', '/message/quota');
    var u = lineFetch_('get', '/message/quota/consumption');
    if (q.code === 200) quota = { type: q.body.type, limit: q.body.value, used: u.code === 200 ? u.body.totalUsage : null };
  }
  var rows = lineRows_();
  return {
    ok: true, token: token, group: group,
    candidates: cand.map(function (g) { return { id: g.id, name: g.name, at: g.at, current: g.id === gid }; }),
    quota: quota,
    drafts: rows.filter(function (r) { return r.status === 'draft'; }).map(function (r) { return { id: r.id, created: r.created, by: r.by, text: r.text }; }),
    sent: rows.filter(function (r) { return r.status === 'sent'; }).slice(-3).reverse().map(function (r) { return { id: r.id, sent_at: r.sent_at, text: r.text }; })
  };
}

function lineSetGroup_(id) {
  id = String(id || '');
  var ok = propJson_('LINE_CANDIDATES', []).some(function (g) { return g.id === id; });
  if (!ok) return { ok: false, error: 'line_bad_group' };
  PropertiesService.getScriptProperties().setProperty('LINE_GROUP', id);
  return { ok: true };
}

// 送る：下書き（id）を送るか、新しい文（text）を送る。画面で直した文があれば text を優先する。
function lineSend_(req, me) {
  var gid = String(PropertiesService.getScriptProperties().getProperty('LINE_GROUP') || '');
  if (!lineToken_()) return { ok: false, error: 'line_no_token' };
  if (!gid) return { ok: false, error: 'line_no_group' };
  var text = clean_(req.text, LINE_MAX).replace(/^'/, '');
  if (!text) return { ok: false, error: 'empty' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = lineSheet_();
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    var col = function (h) { return head.indexOf(h) + 1; };
    var row = 0;
    if (req.id) {
      var hit = lineRows_().filter(function (r) { return r.id === String(req.id); })[0];
      if (!hit) return { ok: false, error: 'line_bad_draft' };
      if (hit.status !== 'draft') return { ok: false, error: 'line_already' };
      row = hit.row;
    }
    // 同じ文を続けて送らない（二度押し対策）
    var c = CacheService.getScriptCache(), key = 'ls_' + Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8));
    if (c.get(key)) return { ok: false, error: 'line_already' };
    var r = lineFetch_('post', '/message/push', { to: gid, messages: [{ type: 'text', text: text }] });
    if (r.code !== 200) return { ok: false, error: 'line_send_failed', status: r.code, message: String(r.body.message || '') };
    c.put(key, '1', 600);
    var at = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    if (!row) {
      var id = 'l' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
      sh.appendRow(head.map(function (h) { return { id: id, created: at, by: me.key, text: "'" + text, status: 'sent', sent_at: at }[h] || ''; }));
    } else {
      sh.getRange(row, col('text')).setValue("'" + text);
      sh.getRange(row, col('status')).setValue('sent');
      sh.getRange(row, col('sent_at')).setValue(at);
    }
    return { ok: true, at: at };
  } finally {
    lock.releaseLock();
  }
}

function lineCancel_(id) {
  var hit = lineRows_().filter(function (r) { return r.id === String(id || ''); })[0];
  if (!hit || hit.status !== 'draft') return { ok: false, error: 'line_bad_draft' };
  var sh = lineSheet_();
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  sh.getRange(hit.row, head.indexOf('status') + 1).setValue('cancel');
  return { ok: true };
}
