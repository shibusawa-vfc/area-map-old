'use strict';

// 保存先のURL(API)は config.js で指定する

// メリット(デジタル無線向けの定義)。[短い名称, 説明]
const MERIT = {
  5: ['完全・クリア', '途切れもノイズもなく、目の前で話しているようにクリア。'],
  4: ['ほぼ問題なし', 'わずかに音の揺らぎや一瞬の途切れがあるが、会話に支障なし。'],
  3: ['ときどき途切れる', '音声の欠落(パケットロス)やロボット音が出るが、内容は理解できる。'],
  2: ['断片的', '音の途切れが激しく、単語が断片的にしか聞き取れない。'],
  1: ['認識のみ・了解不能', '受信ランプが点く、または短い音は出るが、言葉として聞き取れない。'],
  0: ['無反応・圏外', '電波を全く捉えておらず、受信ランプも無反応(完全な沈黙)。'],
};
const MERITS = [5, 4, 3, 2, 1, 0];
const meritHint = (m) => MERIT[m][0] + ': ' + MERIT[m][1];
const BASE_LABEL = '器具置場';
// 器具置場のアイコン(三角屋根にシャッターの小屋)
const SHED_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">'
  + '<rect x="4" y="10" width="16" height="11.5" fill="#d7191c"/>'
  + '<polygon points="1.5,11.2 12,2.5 22.5,11.2" fill="#7a1114"/>'
  + '<circle cx="12" cy="7.6" r="1.7" fill="#ffd23f"/>'
  + '<rect x="7" y="13" width="10" height="8.5" fill="#fff"/>'
  + '<path d="M7 15.6h10M7 18.2h10" stroke="#9aa3ad" stroke-width="0.9"/>'
  + '</svg>';

// 地図の種類(題名の横のタブ)。kinds は、その地図に出す地点の種別。
// 種類を足すときは、ここに1行足し、種別の名前とアイコン(pinSpec)を用意する
const MAPS = [
  { key: 'radio', label: '無線通信感度', kinds: ['point', 'base'] },
  { key: 'water', label: '消防水利', kinds: ['hydrant', 'tank', 'box'] },
];
const KIND_LABEL = { point: '測定地点', base: BASE_LABEL, hydrant: '消火栓', tank: '防火水槽', box: '初期消火箱' };
// 防火水槽の容量(m³)のうち、ボタンで選べるようにする値
const CAPACITY_PRESETS = [40, 60, 80, 100, 200];
// 消防水利の地図に出す種別(専用の入力フォームを使う)
const WATER_KINDS = MAPS.find((m) => m.key === 'water').kinds;
// いま表示している地図。URLの末尾(#water など)、前回見ていた地図、の順で決める
const MAP_KEY = 'area-map-tab';
let mapKey = MAPS[0].key;
try {
  const want = location.hash.slice(1) || localStorage.getItem(MAP_KEY);
  if (MAPS.some((m) => m.key === want)) mapKey = want;
} catch (e) { /* 覚えていなくても支障なし */ }
const curMap = () => MAPS.find((m) => m.key === mapKey);
// いまの地図に出す地点だけを取り出す
const shown = () => points.filter((p) => curMap().kinds.includes(p.kind));

// 地点の丸いアイコンの中身(器具置場は小屋の絵、測定地点はメリットの数字、消防水利は「栓」「槽」「箱」の字)
function pinSpec(p) {
  if (p.kind === 'base') return { cls: 'base', html: SHED_SVG };
  if (p.kind === 'hydrant') return { cls: 'hyd', html: '栓' };
  if (p.kind === 'tank') return { cls: 'tank', html: '槽' };
  if (p.kind === 'box') return { cls: 'box', html: '箱' };
  return { cls: 'm' + p.merit, html: String(p.merit) };
}
function pinEl(p) {
  const s = pinSpec(p);
  return el('span', { className: 'pin ' + s.cls, innerHTML: s.html });
}
// 地点の見出し(「メリット5」「防火水槽(40m³)」など)
function kindTitle(p) {
  if (p.kind === 'point') return 'メリット' + p.merit;
  if (p.kind === 'tank' && p.capacity) return KIND_LABEL.tank + '(' + p.capacity + 'm³)';
  return KIND_LABEL[p.kind] || '';
}

// 設置ごとに変わる情報: 器具置場(地図の中央にする場所)と、管内の境界線。
// ここには書かず、保存先の「設定」「境界」シートから受け取る。
// 前回受け取った値をこの端末に覚えておき、次に開いたときはすぐその内容で表示する
const SITE_KEY = 'radio-coverage-site';
const isLatLon = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
// 受け取った(または端末に覚えていた)内容を、決まった形にそろえる。おかしな値は捨てる
function cleanSite(s) {
  const h = s && s.home;
  const b = (s && s.boundary) || {};
  const areas = [];
  for (const a of Array.isArray(b.areas) ? b.areas : []) {
    const ring = (a && Array.isArray(a.ring) ? a.ring : [])
      .filter((p) => Array.isArray(p) && isLatLon(p[0], p[1]))
      .map((p) => [p[0], p[1]]);
    if (ring.length >= 2) areas.push({ name: String(a.name || ''), ring });
  }
  return {
    home: h && isLatLon(h.lat, h.lon) ? { lat: h.lat, lon: h.lon } : null,
    boundary: { areas, source: typeof b.source === 'string' ? b.source.slice(0, 100) : '' },
  };
}
let HOME = null; // { lat, lon } または未設定(null)
let BOUNDARY = { areas: [], source: '' }; // areas: [{ name: 区域, ring: [[緯度, 経度], ...] }]
try {
  const saved = cleanSite(JSON.parse(localStorage.getItem(SITE_KEY) || 'null'));
  HOME = saved.home;
  BOUNDARY = saved.boundary;
} catch (e) { /* 覚えていなくても、保存先の応答を待てば表示できる */ }
// 器具置場からの距離の目安(m)
const RINGS = [500, 1000, 1500, 2000];

let points = [];
// 編集用(登録・更新・削除)のパスワード。空のときは見るだけ(書き込み不可)。
// 一度通ったらこの端末に覚えておき、「編集終了」を押すか、入力から12時間たつと消す
// (置き忘れた端末や共用の端末に残り続けないように)。実際の可否は保存先が毎回判定する
const USER_KEY = 'radio-coverage-pass';
const USER_KEEP_MS = 12 * 60 * 60 * 1000;
let user = '';
let userUntil = 0; // この時刻(ミリ秒)を過ぎたらパスワードを忘れる
function setUser(pass) {
  user = pass || '';
  userUntil = user ? Date.now() + USER_KEEP_MS : 0;
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify({ pass: user, until: userUntil }));
    else localStorage.removeItem(USER_KEY);
  } catch (e) { /* 保存できなくても動作に支障なし */ }
}
// 期限を過ぎていたらパスワードを忘れる。忘れたら true
function forgetIfExpired() {
  if (!user || Date.now() < userUntil) return false;
  setUser('');
  return true;
}
try {
  const saved = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  if (saved && typeof saved.pass === 'string' && saved.until > Date.now()) {
    user = saved.pass;
    userUntil = saved.until;
  } else {
    localStorage.removeItem(USER_KEY);
  }
} catch (e) {
  try { localStorage.removeItem(USER_KEY); } catch (e2) { /* 同上 */ }
}

// ---------- 小道具 ----------
function el(tag, props, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, props || {});
  for (const c of children) e.append(c);
  return e;
}
function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function nowLocal() { // 入力欄用の現在日時 YYYY-MM-DDTHH:MM
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
// 画面上部の帯にお知らせを出す。info=true は経過表示(赤くしない・自動で消さない)
function showStatus(msg, info) {
  const s = document.getElementById('status');
  s.textContent = msg || '';
  s.classList.toggle('info', !!info);
  if (msg && !info) setTimeout(() => { if (s.textContent === msg) s.textContent = ''; }, 8000);
}
// 保存先の応答(2秒ほど)を待つ間、ボタンを押せなくして「登録中…」などと表示する。
// 戻り値の関数を呼ぶと、ボタンを元に戻す
function busy(btn, label) {
  const text = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  return () => { btn.disabled = false; btn.textContent = text; };
}
// 登録者・更新者として記録する名前。一度入力したらこの端末に覚えておく
const NAME_KEY = 'radio-coverage-name';
let myName = '';
try { myName = localStorage.getItem(NAME_KEY) || ''; } catch (e) { /* 覚えられなくても支障なし */ }
function saveName(n) {
  myName = n;
  try {
    if (n) localStorage.setItem(NAME_KEY, n);
    else localStorage.removeItem(NAME_KEY);
  } catch (e) { /* 同上 */ }
}
// 名前が未入力なら聞く。キャンセルされたら null
function askName(label) {
  if (myName) return myName;
  const n = (prompt(label + 'の名前を入力してください') || '').trim().slice(0, 40);
  if (!n) return null;
  saveName(n);
  return n;
}

// 保存先(Apps Script)を呼ぶ。body があれば POST、なければ公開用データの GET。
// Apps Script は事前確認(プリフライト)に応答できないので、POST は text/plain で送る
async function call(body) {
  if (!API) throw new Error('保存先が設定されていません(config.js)');
  let r;
  try {
    r = body
      ? await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      : await fetch(API, { cache: 'no-store' });
  } catch (e) {
    throw new Error('サーバーに接続できませんでした');
  }
  let j;
  try {
    j = await r.json();
  } catch (e) {
    throw new Error('サーバーの応答を読めませんでした (HTTP ' + r.status + ')');
  }
  if (j && j.config) applyConfig(j.config);
  return j;
}

async function api(body) {
  let j;
  if (forgetIfExpired()) {
    // 読み込み済みの登録者名・更新履歴も画面から消す
    points.forEach((p) => { delete p.author; delete p.updater; delete p.history; });
    render();
    if (body) throw new Error('パスワードの入力から12時間たちました。もう一度「編集」を押してください');
  }
  if (body) {
    j = await call(Object.assign({ password: user, name: myName }, body));
  } else {
    // パスワード入力済みなら登録者名・更新履歴を含む全データ、そうでなければ公開用データを読む
    j = user ? await call({ action: 'list', password: user }) : await call();
    if (j.auth) {
      setUser('');
      j = await call();
    }
  }
  if (j.auth) {
    setUser('');
    render();
    throw new Error('パスワードの入力が必要です。「編集」を押してください');
  }
  if (!j.ok) throw new Error(j.error || '登録に失敗しました');
  points = j.points;
  render();
  return j;
}

// ---------- 地図 ----------
const gsiAttr = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>';
const baseLayers = {
  '地理院 淡色': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', { maxZoom: 18, attribution: gsiAttr }),
  '地理院 標準': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', { maxZoom: 18, attribution: gsiAttr }),
  '航空写真': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg', { maxZoom: 18, attribution: gsiAttr }),
  'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }),
};
const overlays = {
  '陰影起伏(地形)': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/hillshademap/{z}/{x}/{y}.png', {
    maxZoom: 18, maxNativeZoom: 16, opacity: 0.4, attribution: gsiAttr,
  }),
};

const map = L.map('map', { layers: [baseLayers['地理院 淡色']] });
const layerControl = L.control.layers(baseLayers, overlays).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

// 管内の境界線。データはここには置かず、保存先の「境界」シートから受け取る
// (器具置場と同じく、前回の値を端末に覚えておいてすぐ表示する)
const kannai = L.layerGroup().addTo(map);
layerControl.addOverlay(kannai, '管内の境界');
let kannaiPts = [];
let boundaryCredit = ''; // 地図の右下に出している出典の表示(HTML)
function drawBoundary() {
  kannai.clearLayers();
  kannaiPts = [];
  for (const area of BOUNDARY.areas) {
    L.polygon(area.ring, { color: '#6f42c1', weight: 2.5, fill: false, interactive: false }).addTo(kannai);
    for (const pt of area.ring) kannaiPts.push(pt);
  }
  if (boundaryCredit) map.attributionControl.removeAttribution(boundaryCredit);
  // 出典は文字として表示する(HTMLとして解釈させない)
  boundaryCredit = BOUNDARY.source && kannaiPts.length ? el('span', {}, '境界: ' + BOUNDARY.source).innerHTML : '';
  if (boundaryCredit) map.attributionControl.addAttribution(boundaryCredit);
}

// 器具置場まわり(距離の円とアイコン)。位置が分かったとき・変わったときに描き直す
const rings = L.layerGroup().addTo(map);
layerControl.addOverlay(rings, '器具置場からの距離');
const homeLayer = L.layerGroup().addTo(map);
// 器具置場を中央にしたまま管内全体がおさまる範囲(器具置場からの緯度・経度の幅)
let dLat = 0.006;
let dLon = 0.007;
function drawHome() {
  rings.clearLayers();
  homeLayer.clearLayers();
  dLat = 0.006;
  dLon = 0.007;
  if (!HOME) return;
  for (const [lat, lon] of kannaiPts) {
    dLat = Math.max(dLat, Math.abs(lat - HOME.lat));
    dLon = Math.max(dLon, Math.abs(lon - HOME.lon));
  }
  for (const r of RINGS) {
    L.circle([HOME.lat, HOME.lon], { radius: r, color: '#1f3a5f', weight: 1.5, dashArray: '5 5', fill: false, interactive: false }).addTo(rings);
    // 円の真北の位置に距離を表示
    L.marker([HOME.lat + r / 111320, HOME.lon], {
      interactive: false,
      icon: L.divIcon({ className: 'ring-label', html: r >= 1000 ? r / 1000 + 'km' : r + 'm', iconSize: [44, 16], iconAnchor: [22, 8] }),
    }).addTo(rings);
  }
  L.marker([HOME.lat, HOME.lon], { icon: pinIcon({ kind: 'base' }), zIndexOffset: 3000, title: BASE_LABEL })
    .bindPopup(() => '<b>' + BASE_LABEL + '</b>' + (mapKey === 'radio' ? '<br>無線の基地局側' : ''))
    .addTo(homeLayer);
}
// 最初に表示する範囲。器具置場が分かっていれば、そこを中央に管内全体がおさまる範囲。
// まだ分からなければ管内全体(境界もなければ日本全体)
function homeBounds() {
  if (HOME) return L.latLngBounds([HOME.lat - dLat, HOME.lon - dLon], [HOME.lat + dLat, HOME.lon + dLon]);
  if (kannaiPts.length) return L.latLngBounds(kannaiPts);
  return L.latLngBounds([30, 129], [46, 146]);
}
const goHome = () => {
  // ズームのアニメーション中は Leaflet が移動を無視するので、終わってから移動する
  if (map._animatingZoom) { map.once('zoomend', goHome); return; }
  map.fitBounds(homeBounds(), { animate: false, padding: [10, 10] });
};
drawBoundary();
drawHome();
goHome();

// 保存先から受け取った設定(器具置場の位置と管内の境界)を反映する。前回と同じなら何もしない
function applyConfig(c) {
  const next = cleanSite({
    home: c.home,
    boundary: { areas: c.boundary, source: c.boundarySource },
  });
  const text = JSON.stringify(next);
  if (text === JSON.stringify({ home: HOME, boundary: BOUNDARY })) return;
  HOME = next.home;
  BOUNDARY = next.boundary;
  try { localStorage.setItem(SITE_KEY, text); } catch (e) { /* 覚えられなくても支障なし */ }
  drawBoundary();
  drawHome();
  if (keepHome) goHome(); // 地図を動かしていなければ、新しい範囲に合わせる
}

const markers = L.layerGroup().addTo(map);

function pinIcon(p) {
  const base = p.kind === 'base';
  const s = pinSpec(p);
  return L.divIcon({
    className: '',
    html: '<div class="pin ' + s.cls + '">' + s.html + '</div>',
    iconSize: base ? [38, 38] : [28, 28],
    iconAnchor: base ? [19, 19] : [14, 14],
  });
}

// ---------- 凡例 ----------
const legend = L.control({ position: 'bottomleft' });
legend.onAdd = () => {
  const d = el('details', { className: 'legend', open: window.innerWidth > 600 });
  L.DomEvent.disableClickPropagation(d);
  return d;
};
legend.addTo(map);

// 凡例の行を押すと、全メリットの解説をまとめたポップアップを開く
const meritDlg = document.getElementById('merit-dlg');
{
  const list = document.getElementById('merit-list');
  for (const m of MERITS) {
    list.append(el('div', { className: 'mrow' },
      el('span', { className: 'pin m' + m }, String(m)),
      el('div', {}, el('b', {}, MERIT[m][0]), el('div', {}, MERIT[m][1]))));
  }
  document.getElementById('merit-close').onclick = () => meritDlg.close();
  // 枠の外を押しても閉じる
  meritDlg.onclick = (e) => { if (e.target === meritDlg) meritDlg.close(); };
}
function renderLegend() {
  const box = legend.getContainer();
  if (mapKey !== 'radio') {
    // 消防水利など: 種別ごとの件数
    box.replaceChildren(el('summary', {}, curMap().label + '(全' + shown().length + 'か所)'));
    for (const kind of curMap().kinds) {
      box.append(el('div', { className: 'row' },
        pinEl({ kind }),
        el('span', {}, KIND_LABEL[kind]),
        el('span', { className: 'n' }, String(points.filter(p => p.kind === kind).length))));
    }
    box.append(el('div', { className: 'row' }, pinEl({ kind: 'base' }), el('span', {}, BASE_LABEL)));
    return;
  }
  box.replaceChildren(el('summary', {}, 'メリット(全' + points.filter(p => p.kind === 'point').length + '地点)'));
  for (const m of MERITS) {
    const n = points.filter(p => p.kind === 'point' && p.merit === m).length;
    const row = el('button', { type: 'button', className: 'row', title: '押すと解説を表示' },
      el('span', { className: 'pin m' + m }, String(m)),
      el('span', {}, MERIT[m][0]),
      el('span', { className: 'n' }, String(n)));
    row.onclick = () => meritDlg.showModal();
    box.append(row);
  }
  box.append(el('div', { className: 'row' },
    pinEl({ kind: 'base' }),
    el('span', {}, BASE_LABEL)));
}

// ---------- 表示 ----------
// 地点にマウスを合わせたときに出す小さな表示(メリットと日時)
function hoverTip(p) {
  const d = el('div', {}, el('b', {}, kindTitle(p)));
  if (p.memo && p.kind !== 'point') d.append(el('div', {}, p.memo));
  if (p.date) d.append(el('div', {}, '測定 ' + p.date + (p.time ? ' ' + p.time : '')));
  if (p.created) d.append(el('div', {}, '登録 ' + p.created.slice(0, 16).replace('T', ' ')));
  return d;
}
function render() {
  markers.clearLayers();
  // 器具置場を上に、メリットの低い地点を上に重ねる(届かない場所を見落とさないため)
  for (const p of shown()) {
    L.marker([p.lat, p.lon], {
      icon: pinIcon(p),
      zIndexOffset: p.kind === 'base' ? 2000 : p.kind === 'point' ? (6 - p.merit) * 100 : 0,
      alt: kindTitle(p),
    }).bindTooltip(hoverTip(p), { direction: 'top', offset: [0, -14], className: 'tip' })
      .on('click', () => showInfo(p)).addTo(markers);
  }
  renderLegend();
  document.getElementById('btn-login').hidden = !!user;
  document.getElementById('btn-here').hidden = !user;
  document.getElementById('btn-logout').hidden = !user;
  document.getElementById('imp-box').hidden = !user;
  document.getElementById('count').textContent = curMap().label + ': ' + shown().length + '件';
  renderTabs();
}

// ---------- 地図の種類の切り替え(タブ) ----------
function renderTabs() {
  const box = document.getElementById('tabs');
  box.replaceChildren();
  for (const m of MAPS) {
    const b = el('button', { type: 'button', className: m.key === mapKey ? 'on' : '' }, m.label);
    b.setAttribute('aria-pressed', String(m.key === mapKey));
    b.onclick = () => setMap(m.key);
    box.append(b);
  }
}
function setMap(key) {
  if (key === mapKey || !MAPS.some((m) => m.key === key)) return;
  mapKey = key;
  try { localStorage.setItem(MAP_KEY, key); } catch (e) { /* 覚えられなくても支障なし */ }
  // URLの末尾にも出す(そのURLを開くと、同じ地図が開く)。最初の地図のときは何も付けない
  history.replaceState(null, '', key === MAPS[0].key ? location.pathname + location.search : '#' + key);
  map.closePopup();
  render();
}
window.addEventListener('hashchange', () => setMap(location.hash.slice(1) || MAPS[0].key));

function showInfo(p) {
  const d = el('div', { className: 'info' });
  d.append(el('h3', {}, pinEl(p), kindTitle(p)));
  if (p.memo) d.append(el('p', {}, p.memo));
  if (p.date) d.append(el('p', {}, '測定: ' + p.date + (p.time ? ' ' + p.time : '')));
  const stamp = (label, at, who) => at ? label + ': ' + fmtAt(at) + (who ? ' / ' + who : '') : '';
  for (const line of [
    stamp('登録', p.created, p.author),
    stamp('更新', p.updated, p.updater),
    p.lat.toFixed(6) + ', ' + p.lon.toFixed(6),
  ]) if (line) d.append(el('p', { className: 'sub' }, line));

  const edit = el('button', { type: 'button' }, '編集');
  edit.onclick = () => openForm(L.latLng(p.lat, p.lon), p);
  const del = el('button', { type: 'button', className: 'danger sp' }, '削除');
  del.onclick = async () => {
    if (!confirm('この地点を削除しますか?')) return;
    if (askName('削除する人') === null) return;
    const done = busy(del, '削除中…');
    try {
      await api({ action: 'delete', id: p.id });
      map.closePopup();
    } catch (e) {
      showStatus(e.message);
      done();
    }
  };
  if (user) {
    d.append(el('div', { className: 'btns' }, edit, del));
    if (p.history && p.history.length) {
      const hist = el('button', { type: 'button' }, '更新前の状態(' + p.history.length + '件)');
      hist.onclick = () => showHistory(p);
      d.append(el('div', { className: 'btns' }, hist));
    }
  }
  L.popup({ offset: [0, -10] }).setLatLng([p.lat, p.lon]).setContent(d).openOn(map);
}

function fmtAt(at) { return (at || '').slice(0, 16).replace('T', ' '); }

// 更新前の状態の一覧。新しい順に並べ、選んだ状態に戻せる
function showHistory(p) {
  const d = el('div', { className: 'info hist' }, el('h3', {}, '更新前の状態'));
  [...p.history].reverse().forEach((h) => {
    const item = el('div', { className: 'item' });
    item.append(el('p', {}, pinEl(h), ' ' + kindTitle(h)));
    if (h.memo) item.append(el('p', {}, h.memo));
    if (h.date) item.append(el('p', {}, '測定: ' + h.date + (h.time ? ' ' + h.time : '')));
    item.append(el('p', { className: 'sub' }, '入力: ' + fmtAt(h.at) + (h.name ? ' / ' + h.name : '')));
    item.append(el('p', { className: 'sub' }, '上書きされた日時: ' + fmtAt(h.replaced)));
    if (h.lat !== p.lat || h.lon !== p.lon) item.append(el('p', { className: 'sub' }, '位置: ' + h.lat.toFixed(6) + ', ' + h.lon.toFixed(6)));
    const back = el('button', { type: 'button' }, 'この状態に戻す');
    back.onclick = async () => {
      if (askName('戻す人') === null) return;
      const done = busy(back, '戻しています…');
      try {
        const point = { lat: h.lat, lon: h.lon, kind: h.kind, merit: h.merit, capacity: h.capacity, memo: h.memo, date: h.date, time: h.time };
        await api({ action: 'update', id: p.id, point });
        map.closePopup();
      } catch (e) {
        showStatus(e.message);
        done();
      }
    };
    item.append(el('div', { className: 'btns' }, back));
    d.append(item);
  });
  const ret = el('button', { type: 'button', className: 'sp' }, '戻る');
  ret.onclick = () => showInfo(p);
  d.append(el('div', { className: 'btns' }, ret));
  L.popup({ offset: [0, -10], minWidth: 250 }).setLatLng([p.lat, p.lon]).setContent(d).openOn(map);
}

// ---------- 入力フォーム ----------
let draft = null; // 入力中の位置を示す仮マーカー

// フォームを吹き出しで開く。新しく登録するときは、その位置に仮の印を出す
function showForm(latlng, f, isNew) {
  const popup = L.popup({ minWidth: 250, offset: [0, -4] }).setLatLng(latlng).setContent(f).openOn(map);
  if (isNew) {
    draft = L.circleMarker(latlng, { radius: 6, color: '#1c2430', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(map);
    const mine = draft;
    popup.once('remove', () => { mine.remove(); if (draft === mine) draft = null; });
  }
}

// 消防水利(消火栓・防火水槽・初期消火箱)の入力フォーム。種類を選び、防火水槽なら容量も入れられる
function openWaterForm(latlng, p) {
  const f = el('form', { className: 'form' });
  const kinds = el('div', { className: 'merits kinds' });
  for (const k of WATER_KINDS) {
    const input = el('input', { type: 'radio', name: 'kind', value: k, checked: p ? p.kind === k : k === 'hydrant' });
    input.onchange = () => syncKind();
    kinds.append(el('label', {}, input, el('span', { className: pinSpec({ kind: k }).cls }, KIND_LABEL[k])));
  }
  const capacity = el('input', {
    type: 'number', min: '0', step: 'any', inputMode: 'decimal', placeholder: '例: 40',
    value: p && p.capacity ? String(p.capacity) : '',
  });
  capacity.setAttribute('aria-label', '容量(m³)');
  // よくある容量はボタンで選べる。押すと数字の欄にも入り、欄の数字がその値のときだけボタンの色が変わる
  const capBtns = CAPACITY_PRESETS.map((v) => {
    const b = el('button', { type: 'button' }, String(v));
    b.onclick = () => { capacity.value = String(v); syncCap(); };
    return b;
  });
  const syncCap = () => {
    const now = capacity.value.trim() === '' ? null : Number(capacity.value);
    capBtns.forEach((b, i) => {
      const on = now === CAPACITY_PRESETS[i];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  };
  capacity.oninput = syncCap;
  syncCap();
  const capFld = el('div', { className: 'fld' }, el('span', {}, '容量(m³)'),
    el('div', { className: 'caps' }, ...capBtns, capacity));
  const memo = el('input', { type: 'text', maxLength: 200, value: p ? p.memo : '', placeholder: '例: ○○公園の入口、歩道上' });
  const who = el('input', { type: 'text', maxLength: 40, value: myName, placeholder: '名前' });
  const err = el('div', { className: 'err' });
  const saveBtn = el('button', { type: 'submit', className: 'primary' }, p ? '更新' : '登録');
  const cancel = el('button', { type: 'button', className: 'sp' }, 'キャンセル');
  cancel.onclick = () => map.closePopup();
  const kindNow = () => kinds.querySelector('input:checked').value;
  const syncKind = () => { capFld.hidden = kindNow() !== 'tank'; };

  f.append(
    kinds, capFld,
    el('label', { className: 'fld' }, el('span', {}, 'メモ(任意)'), memo),
    el('label', { className: 'fld' }, el('span', {}, p ? '更新者' : '登録者'), who),
    err,
    el('div', { className: 'btns' }, saveBtn, cancel));
  syncKind();

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const kind = kindNow();
    // 防火水槽は容量が必須
    const cap = kind === 'tank' && capacity.value.trim() !== '' ? Number(capacity.value) : null;
    if (kind === 'tank' && cap === null) { err.textContent = '容量を選ぶか、数字で入力してください'; capacity.focus(); return; }
    if (cap !== null && !(cap > 0)) { err.textContent = '容量は、0より大きい数字で入力してください'; capacity.focus(); return; }
    if (!who.value.trim()) { err.textContent = (p ? '更新者' : '登録者') + 'の名前を入力してください'; who.focus(); return; }
    saveName(who.value.trim());
    const point = { lat: latlng.lat, lon: latlng.lng, kind, merit: null, capacity: cap, memo: memo.value, date: '', time: '' };
    err.textContent = '';
    const done = busy(saveBtn, p ? '更新中…' : '登録中…');
    try {
      await api(p ? { action: 'update', id: p.id, point } : { action: 'add', point });
      map.closePopup();
    } catch (e) {
      err.textContent = e.message;
      done();
    }
  };
  showForm(latlng, f, !p);
}

function openForm(latlng, p) {
  // 消防水利の地点(または、消防水利の地図での新規登録)は専用のフォームで
  if (p ? WATER_KINDS.includes(p.kind) : mapKey === 'water') { openWaterForm(latlng, p); return; }
  const f = el('form', { className: 'form' });
  const hint = el('div', { className: 'hint' }, 'メリットを選んでください');
  const merits = el('div', { className: 'merits' });
  for (const m of MERITS) {
    const input = el('input', { type: 'radio', name: 'merit', value: String(m) });
    if (p && p.merit === m) { input.checked = true; hint.textContent = meritHint(m); }
    input.onchange = () => { hint.textContent = meritHint(m); };
    merits.append(el('label', {}, input, el('span', { className: 'm' + m }, String(m))));
  }
  const isBase = el('input', { type: 'checkbox', checked: !!p && p.kind === 'base' });
  const date = el('input', {
    type: 'datetime-local',
    value: p ? (p.date ? p.date + 'T' + (p.time || '00:00') : '') : nowLocal(),
  });
  const memo = el('input', { type: 'text', maxLength: 200, value: p ? p.memo : '', placeholder: '例: ○○交差点、車載機' });
  const who = el('input', { type: 'text', maxLength: 40, value: myName, placeholder: '名前' });
  const err = el('div', { className: 'err' });
  const saveBtn = el('button', { type: 'submit', className: 'primary' }, p ? '更新' : '登録');
  const cancel = el('button', { type: 'button', className: 'sp' }, 'キャンセル');
  cancel.onclick = () => map.closePopup();

  const syncBase = () => {
    merits.classList.toggle('off', isBase.checked);
    for (const i of merits.querySelectorAll('input')) i.disabled = isBase.checked;
    if (isBase.checked) hint.textContent = '器具置場(基地局側)として登録します';
    else {
      const c = merits.querySelector('input:checked');
      hint.textContent = c ? meritHint(c.value) : 'メリットを選んでください';
    }
  };
  isBase.onchange = syncBase;

  f.append(
    merits, hint,
    el('label', { className: 'fld' }, el('span', {}, '測定日時'), date),
    el('label', { className: 'fld' }, el('span', {}, 'メモ(任意)'), memo),
    el('label', { className: 'fld' }, el('span', {}, p ? '更新者' : '登録者'), who),
    err,
    el('div', { className: 'btns' }, saveBtn, cancel));
  syncBase();

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const c = merits.querySelector('input:checked');
    if (!isBase.checked && !c) { err.textContent = 'メリットを選んでください'; return; }
    if (!who.value.trim()) { err.textContent = (p ? '更新者' : '登録者') + 'の名前を入力してください'; who.focus(); return; }
    saveName(who.value.trim());
    const point = {
      lat: latlng.lat, lon: latlng.lng,
      kind: isBase.checked ? 'base' : 'point',
      merit: isBase.checked ? null : Number(c.value),
      date: date.value.slice(0, 10), time: date.value.slice(11, 16), memo: memo.value,
    };
    err.textContent = '';
    const done = busy(saveBtn, p ? '更新中…' : '登録中…');
    try {
      await api(p ? { action: 'update', id: p.id, point } : { action: 'add', point });
      map.closePopup();
    } catch (e) {
      err.textContent = e.message;
      done();
    }
  };

  showForm(latlng, f, !p);
}

// ポップアップを閉じるためのタップで新しいフォームが開かないようにする
let popupOpen = false;
let wasOpen = false;
// 吹き出しを開いている間は、上に重なる地図のボタン類(拡大縮小・レイヤー・凡例)を隠す
map.on('popupopen', () => { popupOpen = true; map.getContainer().classList.add('popup-open'); });
map.on('popupclose', () => { popupOpen = false; map.getContainer().classList.remove('popup-open'); });
map.on('preclick', () => { wasOpen = popupOpen; });
map.on('click', (e) => {
  if (wasOpen || !user) return;
  openForm(e.latlng, null);
});

// ---------- 現在地の表示 ----------
// ボタンを押すたびに 表示 ⇔ 終了 と切り替わる(ボタンの文字は「次に押すと起きること」)。
// 表示中は、現在地のアイコンが移動に合わせて動く。地図の中央は器具置場のまま
// (現在地が画面外に出たら、中央を保って縮小する)
const locBtn = document.getElementById('btn-locate');
let watchId = null;
let lastFix = null;
let hereWait = null; // 「現在地で登録」が位置を待っている間の受け取り口
let locDot = null;
let locAcc = null;
let wakeLock = null;
// 表示中、現在地が画面外に出たら器具置場を中央のまま縮小する。地図を指で動かしたらやめる
let keepHome = true;

function updateLocBtn() {
  locBtn.textContent = watchId === null ? '現在地を表示' : '現在地を消す';
  locBtn.classList.toggle('on', watchId !== null);
}
// 器具置場を中央にしたまま、指定の位置が画面に入るように(必要なときだけ)縮小する
function showKeepingHome(ll) {
  if (map.getBounds().pad(-0.08).contains(ll)) return;
  if (!HOME) { // 器具置場が未設定なら、今の範囲を広げるだけ
    map.fitBounds(map.getBounds().extend(ll), { animate: false, padding: [30, 30] });
    return;
  }
  const a = Math.max(dLat, Math.abs(ll.lat - HOME.lat));
  const o = Math.max(dLon, Math.abs(ll.lng - HOME.lon));
  map.fitBounds([[HOME.lat - a, HOME.lon - o], [HOME.lat + a, HOME.lon + o]], { animate: false, padding: [30, 30] });
}
// 現在地の表示中は画面が消えないようにする(対応している端末のみ)
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
    }
  } catch (e) { /* 使えなくても支障なし */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && watchId !== null) keepAwake(true);
  // 画面を消している間は位置が更新されない。その間に移動しているかもしれないので、
  // 覚えている位置は「現在地で登録」には使わない(次に位置が届くまで待たせる)
  if (document.visibilityState === 'hidden') lastFix = null;
});
function stopLocate() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  lastFix = null;
  if (locDot) { locDot.remove(); locAcc.remove(); locDot = locAcc = null; }
  keepAwake(false);
  updateLocBtn();
}
function onFix(pos) {
  const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
  lastFix = { ll, time: Date.now(), accuracy: pos.coords.accuracy };
  if (hereWait) hereWait(ll, pos.coords.accuracy); // 「現在地で登録」が位置を待っていれば渡す
  if (!locDot) {
    locAcc = L.circle(ll, { radius: pos.coords.accuracy, color: '#1a73e8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    // 現在地は積載車のアイコンで表す
    locDot = L.marker(ll, {
      interactive: false,
      zIndexOffset: 4000,
      icon: L.divIcon({ className: '', html: '<div class="pin here">🚒</div>', iconSize: [38, 38], iconAnchor: [19, 19] }),
    }).addTo(map);
  } else {
    locAcc.setLatLng(ll).setRadius(pos.coords.accuracy);
    locDot.setLatLng(ll);
  }
  // 入力フォームなどを開いている間は地図を動かさない
  if (popupOpen) return;
  if (keepHome) showKeepingHome(ll);
}
locBtn.onclick = () => {
  if (!navigator.geolocation) { showStatus('この端末では現在地を取得できません'); return; }
  if (watchId === null) {
    keepHome = true;
    watchId = navigator.geolocation.watchPosition(onFix, (e) => {
      showStatus(e.code === 1
        ? '位置情報が許可されていません。端末の設定で、このページの位置情報を許可してください。'
        : '現在地をまだ取得できていません。測位を続けていますので、そのままお待ちください。');
      if (e.code === 1) stopLocate(); // 許可されなかった
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    keepAwake(true);
  } else {
    stopLocate();
  }
  updateLocBtn();
};
map.on('dragstart', () => { keepHome = false; });

// ---------- 編集の開始と終了 ----------
// 編集: パスワードを入力して、登録・更新・削除ができる状態にする
const loginDlg = document.getElementById('login-dlg');
const loginPass = document.getElementById('login-pass');
const loginMsg = document.getElementById('login-msg');
const loginOk = document.getElementById('login-ok');
document.getElementById('btn-login').onclick = () => {
  loginPass.value = '';
  loginMsg.textContent = '';
  loginDlg.showModal();
  loginPass.focus();
};
document.getElementById('login-cancel').onclick = () => loginDlg.close();
document.getElementById('login-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const pass = loginPass.value;
  if (!pass) return;
  loginOk.disabled = true;
  loginMsg.textContent = '確認中…';
  try {
    const j = await call({ action: 'list', password: pass });
    if (j.auth) {
      loginMsg.textContent = 'パスワードが違います。';
      loginPass.select();
    } else if (!j.ok) {
      loginMsg.textContent = j.error || '確認できませんでした。';
    } else {
      setUser(pass);
      points = j.points;
      render();
      loginDlg.close();
    }
  } catch (e) {
    loginMsg.textContent = e.message;
  }
  loginOk.disabled = false;
};

// 編集終了: 見るだけの状態に戻し、覚えていたパスワードと登録者名を消す
document.getElementById('btn-logout').onclick = async () => {
  map.closePopup();
  const pass = user;
  setUser('');
  saveName(''); // 共用端末に名前を残さない
  render();
  // 保存先が覚えているパスワードも捨てさせる(パスワードを変えた直後に、すぐ切り替わるように)。
  // 失敗しても、保存先は5分以内に自分で読み直すので、何もしない
  if (pass) await call({ password: pass, action: 'forget' }).catch(() => {});
  try {
    await api(); // 登録者名などを含まない公開用データに読み直す
  } catch (e) {
    showStatus(e.message);
  }
};

// ---------- 現在地で登録 ----------
// 現在地が確かに取れたときだけ登録フォームを開く。
// 位置情報が許可されていない・測位できない・誤差が大きすぎる場合は登録させない
const MAX_ACCURACY = 100; // これより誤差(m)が大きい位置では登録しない
const hereBtn = document.getElementById('btn-here');
const TAP_HINT = '地図をタップして登録することもできます。';

const HERE_WAIT_MS = 10000; // 誤差が収まるのを待つ上限

function registerAt(ll) {
  showStatus('');
  showKeepingHome(ll);
  openForm(ll, null);
}

hereBtn.onclick = () => {
  if (!navigator.geolocation) {
    showStatus('この端末は位置情報に対応していません。' + TAP_HINT);
    return;
  }
  // 現在地を表示中なら、その位置を使う。
  // 端末は「位置が変わったとき」にしか知らせてこないことがあり、止まっていると何十秒も更新が来ない。
  // 表示中は動けば必ず更新されるので、最後の位置が古くても現在地として扱ってよい。
  // 表示していないときは、直近(10秒以内)の位置だけを使う
  if (lastFix && lastFix.accuracy <= MAX_ACCURACY && (watchId !== null || Date.now() - lastFix.time < 10000)) {
    registerAt(lastFix.ll);
    return;
  }
  // 測位を続け、誤差が MAX_ACCURACY 以内に収まったら登録フォームを開く。
  // (測位の直後は誤差が大きく、屋外なら数秒〜数十秒で絞り込まれる)
  hereBtn.disabled = true;
  const until = Date.now() + HERE_WAIT_MS;
  let best = null; // これまでで最も小さい誤差(m)
  let last = null; // 直近の誤差(m)
  let id = null;
  // 待てば絞り込まれることが伝わるよう、いまの誤差と残り時間を1秒ごとに出す
  const progress = () => {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    showStatus(last === null
      ? '現在地を測位中です。そのままお待ちください。(あと' + left + '秒)'
      : '位置を絞り込み中です(誤差 約' + Math.round(last) + 'm)。そのままお待ちください。(あと' + left + '秒)', true);
  };
  progress();
  const tick = setInterval(progress, 1000);
  const finish = (msg) => {
    hereWait = null;
    navigator.geolocation.clearWatch(id);
    clearInterval(tick);
    clearTimeout(timer);
    hereBtn.disabled = false;
    showStatus(msg || '');
  };
  const timer = setTimeout(() => finish(best === null
    ? '現在地を取得できませんでした。少し待ってから、もう一度「現在地で登録」を押してください。' + TAP_HINT
    : '位置を絞り込めませんでした(誤差 約' + Math.round(best) + 'm)。少し待ってから、もう一度「現在地で登録」を押してください。' + TAP_HINT),
  HERE_WAIT_MS);
  // 位置が届いたときの処理。この場で始めた測位と、「現在地を表示」の測位のどちらから届いても受ける
  const got = (ll, accuracy) => {
    last = accuracy;
    if (last <= MAX_ACCURACY) {
      finish();
      registerAt(ll);
      return;
    }
    if (best === null || last < best) best = last;
    progress();
  };
  hereWait = got;
  if (lastFix && watchId !== null) got(lastFix.ll, lastFix.accuracy); // 表示中の位置(誤差が大きい)を経過表示に出す
  id = navigator.geolocation.watchPosition(
    (pos) => { if (hereWait === got) got(L.latLng(pos.coords.latitude, pos.coords.longitude), pos.coords.accuracy); },
    (e) => {
      // 許可がない場合はすぐ終了。それ以外(一時的に測位できない)は上限まで待つ
      if (e.code === 1) finish('位置情報が許可されていません。端末の設定で、このページの位置情報を許可してください。' + TAP_HINT);
    },
    { enableHighAccuracy: true, timeout: HERE_WAIT_MS, maximumAge: 0 });
};

// ---------- データ(CSV) ----------
const dlg = document.getElementById('dlg');
// 「まとめて登録」の説明と記入例。地図の種類ごとに貼り付ける項目が違う
const IMPORT_HELP = {
  radio: ['1行に1地点、「緯度,経度,メリット,メモ」の順で貼り付けてください(メモは省略可、タブ区切りも可)。',
    '35.1234,139.5678,5,○○交差点\n35.1250,139.5700,3'],
  water: ['1行に1か所、「緯度,経度,種類,容量,メモ」の順で貼り付けてください。種類は「消火栓」「防火水槽」「初期消火箱」のどれか(省略すると消火栓)。'
    + '容量(m³)は防火水槽だけで、防火水槽では必須。メモは省略可、タブ区切りも可。',
    '35.1234,139.5678,消火栓,,○○公園の入口\n35.1250,139.5700,防火水槽,40'],
};
document.getElementById('btn-data').onclick = () => {
  document.getElementById('data-title').textContent = 'データ(' + curMap().label + ')';
  document.getElementById('imp-help').textContent = IMPORT_HELP[mapKey][0];
  document.getElementById('imp').placeholder = IMPORT_HELP[mapKey][1];
  document.getElementById('imp-date-row').hidden = mapKey !== 'radio';
  document.getElementById('imp-date').value = today();
  document.getElementById('imp-name').value = myName;
  document.getElementById('imp-msg').textContent = '';
  dlg.showModal();
};
document.getElementById('btn-close').onclick = () => dlg.close();

function csvCell(v) {
  let s = v == null ? '' : String(v);
  // 文字の項目(メモ・名前など)が = + - @ などで始まると、表計算ソフトが数式として実行してしまう。
  // 先頭に ' を付けて文字として扱わせる。緯度・経度などの数値はそのまま
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
document.getElementById('btn-export').onclick = () => {
  // いま表示している地図の地点だけを書き出す
  let rows;
  if (mapKey === 'radio') {
    rows = [['緯度', '経度', 'メリット', '測定日', '測定時刻', 'メモ', '種別', '登録者', '登録日時', '更新者', '更新日時']];
    for (const p of shown()) {
      rows.push([p.lat, p.lon, p.merit, p.date, p.time, p.memo, KIND_LABEL[p.kind], p.author, p.created, p.updater, p.updated]);
    }
  } else {
    rows = [['緯度', '経度', '種類', '容量(m3)', 'メモ', '登録者', '登録日時', '更新者', '更新日時']];
    for (const p of shown()) {
      rows.push([p.lat, p.lon, KIND_LABEL[p.kind], p.capacity, p.memo, p.author, p.created, p.updater, p.updated]);
    }
  }
  const csv = '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'area-map-' + mapKey + '-' + today() + '.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function parseImport(text, date) {
  const ok = [];
  const bad = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const c = line.split(/[,\t]/).map(s => s.trim());
    let lat = Number(c[0]);
    let lon = Number(c[1]);
    if (c[0] === '' || c[1] === '' || !isFinite(lat) || !isFinite(lon)) {
      if (i > 0 || /\d/.test(c[0])) bad.push(i + 1); // 1行目の見出しは黙って飛ばす
      return;
    }
    // 経度,緯度の順で貼られた場合は入れ替える(日本国内を想定)
    if (lat > 90 && Math.abs(lon) <= 90) [lat, lon] = [lon, lat];
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) { bad.push(i + 1); return; }
    if (mapKey === 'radio') {
      const merit = /^[0-5]$/.test(c[2] || '') ? Number(c[2]) : NaN; // 空欄を0と読まない
      if (!MERITS.includes(merit)) { bad.push(i + 1); return; }
      ok.push({ lat, lon, kind: 'point', merit, memo: c.slice(3).join(','), date });
      return;
    }
    // 消防水利: 緯度,経度,種類,容量,メモ。種類は省略すると消火栓
    const label = c[2] || KIND_LABEL.hydrant;
    const kind = WATER_KINDS.find((k) => KIND_LABEL[k] === label);
    const capText = c[3] || '';
    const cap = capText === '' ? null : Number(capText);
    if (!kind || (cap !== null && !(cap > 0)) || (kind === 'tank' && cap === null)) { bad.push(i + 1); return; }
    ok.push({ lat, lon, kind, merit: null, capacity: kind === 'tank' ? cap : null, memo: c.slice(4).join(',') });
  });
  return { ok, bad };
}
document.getElementById('btn-import').onclick = async () => {
  const msg = document.getElementById('imp-msg');
  const { ok, bad } = parseImport(document.getElementById('imp').value, document.getElementById('imp-date').value);
  const badNote = bad.length ? ' 読めなかった行: ' + bad.join(', ') + '行目' : '';
  if (!ok.length) { msg.textContent = '登録できる行がありませんでした。' + badNote; return; }
  const impName = document.getElementById('imp-name').value.trim();
  if (!impName) { msg.textContent = '登録者の名前を入力してください。'; return; }
  saveName(impName);
  msg.textContent = '';
  const done = busy(document.getElementById('btn-import'), '登録中…');
  try {
    await api({ action: 'bulk', points: ok });
    msg.textContent = ok.length + '件を登録しました。' + badNote;
    document.getElementById('imp').value = '';
    map.fitBounds(L.latLngBounds(ok.map(p => [p.lat, p.lon])).pad(0.2), { maxZoom: 16 });
  } catch (e) {
    msg.textContent = e.message;
  }
  done();
};

// ---------- 起動 ----------
document.getElementById('btn-home').onclick = () => {
  keepHome = true;
  goHome();
};

renderTabs(); // 保存先の応答を待たずに、タブだけ先に出す
api().catch((e) => {
  render();
  showStatus(e.message);
});
