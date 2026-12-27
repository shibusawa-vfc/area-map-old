/**
 * 渋沢エリアマップ 保存用スクリプト(Google Apps Script)
 *
 * スプレッドシートに紐づけて使う。シートは初回の呼び出しで自動的に作られる。
 *   地点      … 現在の地点(1行に1地点)
 *   更新履歴  … 更新される前の状態(誤って上書きしたときに戻せるように)
 *   削除履歴  … 削除した地点
 *   設定      … 設置ごとに変わる値(地図の中心にする器具置場の緯度・経度、境界の出典)
 *   境界      … 管内の境界線(1行に1点)
 *
 * 設置の手順は README.md を参照。
 *
 * GET  -> {"ok": true, "points": [...]}  誰でも読める。登録者名・更新履歴は含めない
 * POST -> JSON {"password": "…", "action": "list" | "add" | "bulk" | "update" | "delete", "name": "入力した人", ...}
 *         パスワードが合ったときだけ受け付け、登録者名・更新履歴を含む全データを返す
 */

// 編集用のパスワードはコードに書かず、スクリプト プロパティ「PASSWORD」に入れる
// (Apps Script の画面で、プロジェクトの設定 → スクリプト プロパティ。変更後のデプロイし直しは不要)
// 設定欄の読み出しには1日の回数の上限があるので、読んだ値を数分間だけ覚えておく
// (でたらめな送信を大量に受けても上限を使い切らないように)。
// そのため、パスワードを変えたあと、反映まで最大 PASSWORD_CACHE_SEC 秒かかる
const PASSWORD_CACHE_SEC = 300;
function password() {
  const cache = CacheService.getScriptCache();
  let pw = cache.get('PASSWORD');
  if (pw === null) {
    pw = PropertiesService.getScriptProperties().getProperty('PASSWORD') || '';
    if (pw) cache.put('PASSWORD', pw, PASSWORD_CACHE_SEC);
  }
  return pw;
}

const TZ = 'Asia/Tokyo';
const MAX_BODY = 1000000; // 受け付ける送信データの大きさ(文字数)。これを超えたら中身を読まずに断る
const MAX_BULK = 2000;
const MAX_POINTS = 20000;
const MAX_HISTORY = 20; // 画面に返す履歴の件数(シートにはすべて残す)

const CONFIG_HOME_LAT = '器具置場の緯度';
const CONFIG_HOME_LON = '器具置場の経度';
const CONFIG_BOUNDARY_SOURCE = '境界の出典';
// 列を足すときは SCHEMA も変える(すでにあるシートに、足りない列を自動で差し込むため。migrate を参照)
const SCHEMA = '2';
const POINT_HEAD = ['ID', '緯度', '経度', 'メリット', '測定日', '測定時刻', 'メモ', '種別', '登録日時', '登録者', '更新日時', '更新者', '容量'];
const SHEETS = {
  points: { name: '地点', head: POINT_HEAD },
  history: { name: '更新履歴', head: ['地点ID', '上書きされた日時', '緯度', '経度', 'メリット', '測定日', '測定時刻', 'メモ', '種別', '入力日時', '入力者', '容量'] },
  deleted: { name: '削除履歴', head: POINT_HEAD.concat(['削除日時', '削除者']) },
  // 設置ごとに変わる値。「値」の列を手で書き換える
  config: {
    name: '設定',
    head: ['項目', '値', '説明'],
    rows: [
      [CONFIG_HOME_LAT, '', '地図の中心にする場所の緯度(例: 35.123456)。空欄なら管内全体を表示'],
      [CONFIG_HOME_LON, '', '同じ場所の経度(例: 139.123456)'],
      [CONFIG_BOUNDARY_SOURCE, '', '「境界」シートのデータの出典。地図の右下に表示する(例: e-Stat 国勢調査(2020))'],
    ],
  },
  // 管内の境界線。1行に1点。同じ区域の点を「順番」の順につないで線にする
  boundary: { name: '境界', head: ['区域', '順番', '緯度', '経度'] },
};
// 地点の種別。「種別」の列には右の名前で入れる。
//   無線通信感度の地図: point(メリットあり)、base
//   消防水利の地図:     hydrant、tank(容量 m³ を持てる)、box
const KIND_LABEL = { point: '測定地点', base: '器具置場', hydrant: '消火栓', tank: '防火水槽', box: '初期消火箱' };
const MAX_CAPACITY = 100000;
// 「種別」の列の文字から種別を決める。空欄や知らない文字は測定地点として扱う
function kindOf(label) {
  const s = String(label).trim();
  for (const k in KIND_LABEL) if (KIND_LABEL[k] === s) return k;
  return 'point';
}
// 「容量」の列の文字を数値にする。防火水槽以外、空欄、読めない値は null
function capacityOf(kind, v) {
  const n = parseFloat(v);
  return kind === 'tank' && isFinite(n) && n > 0 && n <= MAX_CAPACITY ? n : null;
}

// ---------- 入口 ----------
function doGet() {
  try {
    migrate();
    return json({ ok: true, points: readPoints(false).map(toPublic), config: readConfig() });
  } catch (e) {
    return failed(e);
  }
}

// 想定外のエラー。詳細(スプレッドシートのIDなどを含むことがある)は外に返さず、実行ログにだけ残す
function failed(e) {
  console.error(e);
  return json({ ok: false, error: 'サーバー側でエラーが起きました。少し待ってからもう一度お試しください' });
}

function doPost(e) {
  let req;
  try {
    const body = e.postData.contents;
    if (body.length > MAX_BODY) return json({ ok: false, error: '送信データが大きすぎます' });
    req = JSON.parse(body);
    if (!req || typeof req !== 'object') throw new Error();
  } catch (err) {
    return json({ ok: false, error: '送信データを読めませんでした' });
  }
  let pw;
  try {
    pw = password();
  } catch (err) {
    return failed(err);
  }
  if (!pw) {
    return json({ ok: false, error: 'パスワードが設定されていません(スクリプト プロパティ PASSWORD)' });
  }
  if (String(req.password || '') !== pw) {
    return json({ ok: false, auth: true, error: 'パスワードが違います' });
  }
  // 「編集終了」: 覚えているパスワードを捨てる。設定欄を書き換えた直後なら、すぐ新しい値に切り替わる。
  // 正しいパスワードが付いているときだけ受けるので、知らない人が連打して読み出しを増やすことはできない
  if (req.action === 'forget') {
    CacheService.getScriptCache().remove('PASSWORD');
    return json({ ok: true });
  }
  try {
    migrate();
  } catch (err) {
    return failed(err);
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json({ ok: false, error: '混み合っています。少し待ってからもう一度お試しください' });
  }
  try {
    handle(req);
    return json({ ok: true, points: withHistory(readPoints(true)), config: readConfig() });
  } catch (err) {
    return err.bad ? json({ ok: false, error: err.message }) : failed(err);
  } finally {
    lock.releaseLock();
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function bad(msg) {
  const e = new Error(msg);
  e.bad = true;
  return e;
}

// ---------- 操作 ----------
function handle(req) {
  const action = req.action;
  const name = String(req.name || '').trim().slice(0, 40);
  if (action === 'list') return;
  if (action === 'add') {
    if (dataRows('points').length + 1 > MAX_POINTS) throw bad('登録件数の上限(' + MAX_POINTS + '件)を超えます');
    appendRows('points', [toRow(newPoint(req.point, name))]);
  } else if (action === 'bulk') {
    const items = req.points;
    if (!Array.isArray(items) || !items.length) throw bad('取り込むデータがありません');
    if (items.length > MAX_BULK) throw bad('一度に取り込めるのは' + MAX_BULK + '件までです');
    if (dataRows('points').length + items.length > MAX_POINTS) throw bad('登録件数の上限(' + MAX_POINTS + '件)を超えます');
    appendRows('points', items.map(function (it) { return toRow(newPoint(it, name)); }));
  } else if (action === 'update') {
    const found = findPoint(req.id);
    const old = found.point;
    const p = clean(req.point);
    const replaced = now();
    checkRow(found);
    // 更新前の状態を履歴に残す。入力日時・入力者は「その状態を書いた日時と人」
    appendRows('history', [[
      old.id, replaced, old.lat, old.lon, old.merit === null ? '' : old.merit, old.date, old.time, old.memo,
      KIND_LABEL[old.kind],
      old.updated || old.created || '', old.updated ? (old.updater || '') : (old.author || ''),
      old.capacity === null ? '' : old.capacity,
    ]]);
    p.id = old.id;
    p.created = old.created;
    p.author = old.author;
    p.updated = replaced;
    p.updater = name;
    checkRow(found);
    writeRow('points', found.row, toRow(p));
  } else if (action === 'delete') {
    const found = findPoint(req.id);
    checkRow(found);
    appendRows('deleted', [toRow(found.point).concat([now(), name])]);
    checkRow(found);
    sheet('points').deleteRow(found.row);
  } else {
    throw bad('不明な操作です');
  }
}

function newPoint(raw, name) {
  const p = clean(raw);
  p.id = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  p.created = now();
  p.author = name;
  return p;
}

// 入力1件を検証して保存用の形にそろえる
function clean(p) {
  if (!p || typeof p !== 'object') throw bad('データの形式が正しくありません');
  const lat = Number(p.lat);
  const lon = Number(p.lon);
  if (p.lat === null || p.lat === '' || p.lon === null || p.lon === '' || !isFinite(lat) || !isFinite(lon)) {
    throw bad('緯度・経度が数値ではありません');
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw bad('緯度・経度の範囲が正しくありません');
  const kind = Object.prototype.hasOwnProperty.call(KIND_LABEL, p.kind) ? p.kind : 'point';
  let merit = null;
  if (kind === 'point') {
    merit = Number(p.merit);
    if (p.merit === null || p.merit === '' || [0, 1, 2, 3, 4, 5].indexOf(merit) < 0) throw bad('メリットは0〜5で指定してください');
  }
  // 容量(m³)は防火水槽だけが持ち、防火水槽では必須
  let capacity = null;
  if (kind === 'tank') {
    if (p.capacity === null || p.capacity === undefined || p.capacity === '') throw bad('防火水槽は、容量(m³)を指定してください');
    capacity = Number(p.capacity);
    if (!isFinite(capacity) || capacity <= 0 || capacity > MAX_CAPACITY) throw bad('容量は、0より大きい数値(m³)で指定してください');
    capacity = Math.round(capacity * 10) / 10;
  }
  let date = String(p.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = '';
  let time = String(p.time || '');
  if (!date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) time = '';
  return {
    lat: Math.round(lat * 1e6) / 1e6,
    lon: Math.round(lon * 1e6) / 1e6,
    kind: kind,
    merit: merit,
    capacity: capacity,
    memo: String(p.memo || '').trim().slice(0, 200),
    date: date,
    time: time,
  };
}

// ---------- シートの読み書き ----------
function now() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssZ");
}

// シートを返す。なければ見出し付きで作る。
// 日付や時刻が勝手に変換されないよう、全体を「書式なしテキスト」にしておく
function sheet(key) {
  const def = SHEETS[key];
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    sh.getRange(1, 1, sh.getMaxRows(), def.head.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, def.head.length).setValues([def.head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (def.rows) sh.getRange(2, 1, def.rows.length, def.head.length).setValues(def.rows);
  }
  return sh;
}

// すでにあるシートに、あとから増えた列(見出しにない列)を差し込む。
// 列を足した版に入れ替えたあと、最初の呼び出しで一度だけ動く。済んだことは6時間覚えておき、毎回は調べない
function migrate() {
  const cache = CacheService.getScriptCache();
  if (cache.get('SCHEMA') === SCHEMA) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); // 同時に動いて、同じ列を二重に差し込まないように
  try {
    ['points', 'history', 'deleted'].forEach(function (key) {
      const def = SHEETS[key];
      const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(def.name);
      if (!sh) return; // まだないシートは、使うときに新しい見出しで作られる
      const readHead = function () {
        return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0]
          .map(function (v) { return String(v).trim(); });
      };
      let head = readHead();
      def.head.forEach(function (title, i) {
        if (head.indexOf(title) >= 0) return;
        if (i + 1 > sh.getMaxColumns()) sh.insertColumnAfter(sh.getMaxColumns());
        else sh.insertColumnBefore(i + 1);
        sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
        sh.getRange(1, i + 1).setValue(title).setFontWeight('bold');
        head = readHead();
      });
    });
  } finally {
    lock.releaseLock();
  }
  cache.put('SCHEMA', SCHEMA, 21600);
}

function dataRows(key) {
  const sh = sheet(key);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, SHEETS[key].head.length).getDisplayValues();
}

// 「設定」シートの内容。画面に渡してよいものだけを返す
function readConfig() {
  const v = {};
  dataRows('config').forEach(function (r) { v[String(r[0]).trim()] = String(r[1]).trim(); });
  const lat = parseFloat(v[CONFIG_HOME_LAT]);
  const lon = parseFloat(v[CONFIG_HOME_LON]);
  const ok = isFinite(lat) && isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  return {
    home: ok ? { lat: lat, lon: lon } : null,
    boundary: readBoundary(),
    boundarySource: (v[CONFIG_BOUNDARY_SOURCE] || '').slice(0, 100),
  };
}

// 「境界」シートを、区域ごとの線 [{ name: 区域, ring: [[緯度, 経度], ...] }] にする。読めない行は飛ばす
function readBoundary() {
  const by = {};
  const order = [];
  dataRows('boundary').forEach(function (r, i) {
    const name = String(r[0]).trim();
    const lat = parseFloat(r[2]);
    const lon = parseFloat(r[3]);
    if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
    if (!by[name]) {
      by[name] = [];
      order.push(name);
    }
    const seq = parseFloat(r[1]);
    by[name].push({ seq: isFinite(seq) ? seq : i, row: i, pt: [lat, lon] });
  });
  return order.map(function (name) {
    const pts = by[name].sort(function (a, b) { return a.seq - b.seq || a.row - b.row; });
    return { name: name, ring: pts.map(function (p) { return p.pt; }) };
  });
}

// セルに入れる文字列。先頭が = や + だと数式として扱われるので、文字として入るようにする
function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /^[=+]/.test(s) ? "'" + s : s;
}

function appendRows(key, rows) {
  const sh = sheet(key);
  const width = SHEETS[key].head.length;
  const start = sh.getLastRow() + 1;
  const lack = start + rows.length - 1 - sh.getMaxRows();
  if (lack > 0) sh.insertRowsAfter(sh.getMaxRows(), lack);
  sh.getRange(start, 1, rows.length, width).setNumberFormat('@')
    .setValues(rows.map(function (r) { return r.map(cell); }));
}

function writeRow(key, row, values) {
  sheet(key).getRange(row, 1, 1, values.length).setNumberFormat('@').setValues([values.map(cell)]);
}

function toRow(p) {
  return [
    p.id, p.lat, p.lon, p.merit === null ? '' : p.merit, p.date, p.time, p.memo,
    KIND_LABEL[p.kind],
    p.created || '', p.author || '', p.updated || '', p.updater || '',
    p.capacity === null || p.capacity === undefined ? '' : p.capacity,
  ];
}

// シートの1行を地点にする。緯度・経度・メリットが読めない行は null(画面には出さない)
function toPoint(r) {
  const lat = parseFloat(r[1]);
  const lon = parseFloat(r[2]);
  if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const kind = kindOf(r[7]);
  let merit = null;
  if (kind === 'point') {
    if (!/^[0-5]$/.test(String(r[3]).trim())) return null;
    merit = Number(r[3]);
  }
  const p = {
    id: String(r[0]).trim(), lat: lat, lon: lon, kind: kind, merit: merit, capacity: capacityOf(kind, r[12]),
    memo: String(r[6]), date: String(r[4]).trim(), time: String(r[5]).trim(),
    created: String(r[8]).trim(), author: String(r[9]).trim(),
  };
  if (String(r[10]).trim()) {
    p.updated = String(r[10]).trim();
    p.updater = String(r[11]).trim();
  }
  return p;
}

// 地点の一覧。fillIds=true のときは、シートに手で足された行(IDが空)にIDを振る
function readPoints(fillIds) {
  const out = [];
  dataRows('points').forEach(function (r, i) {
    const p = toPoint(r);
    if (!p) return;
    if (!p.id && fillIds) {
      p.id = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
      if (!p.created) p.created = now();
      sheet('points').getRange(i + 2, 1).setNumberFormat('@').setValue(p.id);
      sheet('points').getRange(i + 2, 9).setNumberFormat('@').setValue(p.created);
    }
    out.push(p);
  });
  return out;
}

function findPoint(id) {
  const rows = dataRows('points');
  for (let i = 0; i < rows.length; i++) {
    if (id && String(rows[i][0]).trim() === String(id)) {
      const p = toPoint(rows[i]);
      if (p) return { row: i + 2, point: p };
    }
  }
  throw bad('対象の地点が見つかりません(すでに削除されたかもしれません)');
}

// 書き込む直前に、その行がまだ同じ地点かを確かめる。
// 探してから書くまでの間に、シートが手で並べ替えられたり行が消されたりすると、別の地点を書き換えてしまうため
function checkRow(found) {
  const id = String(sheet('points').getRange(found.row, 1, 1, 1).getDisplayValues()[0][0]).trim();
  if (id !== found.point.id) throw bad('シートが変更されたため、処理を中止しました。もう一度お試しください');
}

// 認証なしの読み取りでは個人名と履歴を返さない
function toPublic(p) {
  const q = {};
  Object.keys(p).forEach(function (k) {
    if (k !== 'author' && k !== 'updater') q[k] = p[k];
  });
  return q;
}

// 地点ごとに、更新前の状態(新しいほうから MAX_HISTORY 件)を付ける
function withHistory(points) {
  const by = {};
  dataRows('history').forEach(function (r) {
    const id = String(r[0]).trim();
    const kind = kindOf(r[8]);
    const lat = parseFloat(r[2]);
    const lon = parseFloat(r[3]);
    // 手で直されて読めなくなった行は飛ばす(そのまま返すと、画面で履歴が開けなくなる)
    if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
    if (kind === 'point' && !/^[0-5]$/.test(String(r[4]).trim())) return;
    (by[id] = by[id] || []).push({
      lat: lat, lon: lon, kind: kind,
      merit: kind === 'point' ? Number(r[4]) : null,
      capacity: capacityOf(kind, r[11]),
      memo: String(r[7]), date: String(r[5]).trim(), time: String(r[6]).trim(),
      at: String(r[9]).trim(), name: String(r[10]).trim(), replaced: String(r[1]).trim(),
    });
  });
  points.forEach(function (p) {
    if (by[p.id]) p.history = by[p.id].slice(-MAX_HISTORY);
  });
  return points;
}
