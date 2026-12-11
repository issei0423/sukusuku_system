#!/usr/bin/env node
/*
 * 受け入れテストの結果から、人間が目で見る「怪しい箇所」だけを並べたページを作る（skill test-spec）。
 * 2026-12-03 に決めた方式：テスト結果をまとめた資料の怪しい箇所を人間が目で見る。
 *
 * 使い方：
 *   node review-page.mjs --results <web/acceptance-report/results.json> --spec <テスト仕様書.md> [--out <html>] [--fast-ms 1000]
 *   --out を省くと、results.json と同じフォルダの review.html（証跡 shots/ を相対で引ける）
 *
 * 怪しい箇所（どれも機械で決める。判断はしない）：
 *   変化     前回（仕様書の「結果」の列）と今回の結果が違う
 *   NG       今回 NG
 *   未実施   今回 未実施（理由つき）
 *   証跡なし 今回 OK なのに、証跡のスクショが無い
 *   速すぎ   今回 OK なのに、かかった時間が --fast-ms 未満【仮置き】既定 1000ms
 * 1件に複数の印が付くことがある。ページでは、期待する結果（仕様書）とスクショを並べて出し、
 * 見た人が「問題なし／問題あり＋メモ」を付ける。印はブラウザに残り、「書き出す」で Markdown にできる。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const resPath = opt('--results');
const specPath = opt('--spec');
if (!resPath || !specPath) {
  console.error('使い方: node review-page.mjs --results <results.json> --spec <テスト仕様書.md> [--out <html>] [--fast-ms 1000]');
  process.exit(2);
}
const outPath = opt('--out', path.join(path.dirname(resPath), 'review.html'));
const fastMs = Number(opt('--fast-ms', '1000'));

const res = JSON.parse(readFileSync(resPath, 'utf8'));
const spec = new Map();
for (const line of readFileSync(specPath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\| (\d{2}-I?\d{3}) \|/);
  if (!m) continue;
  const c = line.split('|').slice(1, -1).map((s) => s.trim());
  const input = m[1].includes('-I');
  spec.set(m[1], {
    screen: c[1],
    item: c[2],
    action: input ? `制約：${c[3]}／入力値：${c[4]}` : `操作：${c[3]}／前提：${c[4]}`,
    expected: input ? c[6] : c[5],
    klass: input ? c[5] : c[6],
    source: c[7],
    prevResult: c[9],
    prevNote: c[13],
  });
}

const items = [];
const counts = { 変化: 0, NG: 0, 未実施: 0, 証跡なし: 0, 速すぎ: 0 };
for (const c of res.cases) {
  const s = spec.get(c.caseNo);
  const flags = [];
  if (!s || s.prevResult !== c.result) flags.push('変化');
  if (c.result === 'NG') flags.push('NG');
  if (c.result === '未実施') flags.push('未実施');
  if (c.result === 'OK' && !c.evidence) flags.push('証跡なし');
  if (c.result === 'OK' && c.durationMs != null && c.durationMs < fastMs) flags.push('速すぎ');
  if (!flags.length) continue;
  for (const f of flags) counts[f]++;
  items.push({
    no: c.caseNo,
    sheet: c.caseNo.slice(0, 2),
    flags,
    title: c.title,
    result: c.result,
    prev: s?.prevResult ?? '（仕様書に無い）',
    error: c.error,
    reason: c.reason,
    ms: c.durationMs,
    shot: c.evidence ? `shots/${c.evidence}` : null,
    shotNote: c.evidenceNote,
    file: c.file,
    ...(s ?? {}),
  });
}

const bySheet = {};
for (const c of res.cases) {
  const v = (bySheet[c.caseNo.slice(0, 2)] ??= { OK: 0, NG: 0, 未実施: 0, flagged: 0 });
  v[c.result]++;
}
for (const it of items) bySheet[it.sheet].flagged++;

const data = {
  generatedAt: res.generatedAt,
  commits: res.commits,
  counts: res.counts,
  total: res.cases.length,
  flagCounts: counts,
  fastMs,
  bySheet,
  warnings: res.warnings ?? [],
  runErrors: (res.runErrors ?? []).map((e) => (typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 400)),
  items,
};
const json = JSON.stringify(data).replace(/</g, '\\u003c');

const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>受け入れテスト 目で見る確認 ${data.generatedAt ?? ''}</title>
<style>
  :root { --bg:#f7f7f5; --card:#fff; --ink:#1d1d1b; --mute:#6b6b66; --line:#e2e1dc; --ng:#c0392b; --chg:#b9770e; --skip:#5d6d7e; --ok:#1e8449; --warn:#8e44ad; }
  * { box-sizing: border-box; }
  body { margin:0; font: 15px/1.6 system-ui, "Hiragino Sans", "Yu Gothic UI", sans-serif; background:var(--bg); color:var(--ink); }
  header { position:sticky; top:0; z-index:5; background:var(--card); border-bottom:1px solid var(--line); padding:12px 20px; }
  h1 { font-size:18px; margin:0 0 4px; }
  .meta { color:var(--mute); font-size:13px; }
  main { max-width:1200px; margin:0 auto; padding:16px 20px 80px; }
  table.sum { border-collapse:collapse; background:var(--card); margin:8px 0 16px; font-size:14px; }
  table.sum th, table.sum td { border:1px solid var(--line); padding:4px 10px; text-align:right; }
  table.sum th:first-child, table.sum td:first-child { text-align:left; }
  .bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:8px 0; }
  .bar label { display:inline-flex; gap:4px; align-items:center; background:var(--card); border:1px solid var(--line); border-radius:999px; padding:2px 10px; cursor:pointer; font-size:13px; }
  .bar select, .bar button { font:inherit; font-size:13px; padding:3px 10px; border:1px solid var(--line); border-radius:6px; background:var(--card); cursor:pointer; }
  .tag { display:inline-block; font-size:12px; font-weight:600; color:#fff; border-radius:4px; padding:0 6px; margin-right:4px; }
  .t-NG{background:var(--ng)} .t-変化{background:var(--chg)} .t-未実施{background:var(--skip)} .t-証跡なし{background:var(--warn)} .t-速すぎ{background:var(--warn)}
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; margin:12px 0; display:grid; grid-template-columns: minmax(0,1fr) 380px; overflow:hidden; }
  .card.done { opacity:.55; }
  .card .body { padding:12px 16px; }
  .card .shot { background:#eceae4; display:flex; align-items:flex-start; justify-content:center; padding:8px; }
  .card .shot img { max-width:100%; max-height:420px; border:1px solid var(--line); cursor:zoom-in; background:#fff; }
  .card .shot .none { color:var(--mute); font-size:13px; padding:40px 8px; text-align:center; }
  .no { font-weight:700; font-size:16px; margin-right:6px; }
  dl { display:grid; grid-template-columns: 7em 1fr; gap:2px 10px; margin:8px 0; font-size:14px; }
  dt { color:var(--mute); }
  dd { margin:0; white-space:pre-wrap; word-break:break-word; }
  .exp { background:#f3f8f1; border-left:3px solid var(--ok); padding:2px 8px; }
  .err { background:#fbeeec; border-left:3px solid var(--ng); padding:2px 8px; font-family: ui-monospace, Consolas, monospace; font-size:13px; }
  .judge { display:flex; gap:8px; align-items:center; flex-wrap:wrap; border-top:1px dashed var(--line); padding-top:8px; margin-top:6px; }
  .judge button { font:inherit; font-size:13px; padding:3px 12px; border-radius:6px; border:1px solid var(--line); background:#fff; cursor:pointer; }
  .judge button.on-ok { background:var(--ok); color:#fff; border-color:var(--ok); }
  .judge button.on-ng { background:var(--ng); color:#fff; border-color:var(--ng); }
  .judge input { flex:1; min-width:200px; font:inherit; font-size:13px; padding:3px 8px; border:1px solid var(--line); border-radius:6px; }
  #zoom { position:fixed; inset:0; background:rgba(0,0,0,.8); display:none; align-items:center; justify-content:center; z-index:10; cursor:zoom-out; }
  #zoom img { max-width:96vw; max-height:96vh; background:#fff; }
  details { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:6px 12px; margin:8px 0; font-size:13px; }
  @media (max-width: 860px) { .card { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<header>
  <h1>受け入れテスト：目で見る確認</h1>
  <div class="meta" id="meta"></div>
  <div class="bar" id="bar"></div>
</header>
<main>
  <section id="summary"></section>
  <section id="list"></section>
</main>
<div id="zoom"><img alt=""></div>
<script>
const D = ${json};
const KEY = 'acceptance-review:' + (D.generatedAt || '');
const store = JSON.parse(localStorage.getItem(KEY) || '{}');
const save = () => localStorage.setItem(KEY, JSON.stringify(store));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const FLAGS = ['NG','変化','未実施','証跡なし','速すぎ'];
const FLAG_HELP = { NG:'今回 NG', 変化:'前回（成績書）と結果が違う', 未実施:'今回 未実施', 証跡なし:'OK なのにスクショが無い', 速すぎ:'OK なのに ' + D.fastMs + 'ms 未満で終わった【仮置き】' };

document.getElementById('meta').textContent =
  '実行 ' + (D.generatedAt || '?') + '　本線 ' + ((D.commits && D.commits.main) || '?') +
  '　全 ' + D.total + ' 件（OK ' + D.counts.OK + '・NG ' + D.counts.NG + '・未実施 ' + D.counts['未実施'] + '）　目で見る対象 ' + D.items.length + ' 件';

const state = { flags: new Set(FLAGS), sheet: '', hideDone: false };
const bar = document.getElementById('bar');
bar.innerHTML = FLAGS.map((f) => '<label title="' + esc(FLAG_HELP[f]) + '"><input type="checkbox" data-flag="' + f + '" checked><span class="tag t-' + f + '">' + f + '</span>' + D.flagCounts[f] + '</label>').join('') +
  '<select id="sheet"><option value="">全シート</option>' + Object.keys(D.bySheet).sort().map((s) => '<option>' + s + '</option>').join('') + '</select>' +
  '<label><input type="checkbox" id="hideDone">見終えたものを隠す</label>' +
  '<span id="progress" class="meta"></span>' +
  '<button id="export">見た結果を書き出す（Markdown をコピー）</button>';
bar.querySelectorAll('[data-flag]').forEach((el) => el.addEventListener('change', () => { el.checked ? state.flags.add(el.dataset.flag) : state.flags.delete(el.dataset.flag); render(); }));
document.getElementById('sheet').addEventListener('change', (e) => { state.sheet = e.target.value; render(); });
document.getElementById('hideDone').addEventListener('change', (e) => { state.hideDone = e.target.checked; render(); });

const sum = document.getElementById('summary');
sum.innerHTML = '<table class="sum"><tr><th>シート</th><th>OK</th><th>NG</th><th>未実施</th><th>目で見る</th></tr>' +
  Object.entries(D.bySheet).sort().map(([s, v]) => '<tr><td>' + s + '</td><td>' + v.OK + '</td><td>' + v.NG + '</td><td>' + v['未実施'] + '</td><td>' + v.flagged + '</td></tr>').join('') + '</table>' +
  (D.warnings.length ? '<details><summary>ハーネスの注意 ' + D.warnings.length + ' 件</summary><ul>' + D.warnings.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul></details>' : '') +
  (D.runErrors.length ? '<details open><summary>実行のエラー ' + D.runErrors.length + ' 件（テストの外で起きたもの）</summary><ul>' + D.runErrors.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul></details>' : '');

const list = document.getElementById('list');
function render() {
  const shown = D.items.filter((it) => it.flags.some((f) => state.flags.has(f)) && (!state.sheet || it.sheet === state.sheet) && !(state.hideDone && store[it.no] && store[it.no].v));
  list.innerHTML = shown.map((it) => {
    const j = store[it.no] || {};
    return '<article class="card' + (j.v ? ' done' : '') + '" id="c-' + it.no + '">' +
      '<div class="body">' +
        '<div><span class="no">' + esc(it.no) + '</span>' + it.flags.map((f) => '<span class="tag t-' + f + '">' + f + '</span>').join('') + '</div>' +
        '<div>' + esc(it.screen || '') + (it.item ? '　' + esc(it.item) : '') + '</div>' +
        '<dl>' +
          '<dt>テスト名</dt><dd>' + esc(it.title) + '</dd>' +
          (it.action ? '<dt>操作・入力</dt><dd>' + esc(it.action) + '</dd>' : '') +
          '<dt>期待する結果</dt><dd class="exp">' + esc(it.expected || '（仕様書に無い）') + '</dd>' +
          '<dt>結果</dt><dd>前回 <b>' + esc(it.prev) + '</b> → 今回 <b>' + esc(it.result) + '</b>' + (it.ms != null ? '（' + (it.ms / 1000).toFixed(1) + '秒）' : '') + '</dd>' +
          (it.error ? '<dt>誤り</dt><dd class="err">' + esc(it.error) + '</dd>' : '') +
          (it.reason ? '<dt>未実施の理由</dt><dd>' + esc(it.reason) + '</dd>' : '') +
          (it.prevNote ? '<dt>成績書の備考</dt><dd>' + esc(it.prevNote) + '</dd>' : '') +
          (it.source ? '<dt>典拠</dt><dd>' + esc(it.source) + '</dd>' : '') +
        '</dl>' +
        '<div class="judge" data-no="' + it.no + '">' +
          '<button data-v="ok" class="' + (j.v === 'ok' ? 'on-ok' : '') + '">問題なし</button>' +
          '<button data-v="ng" class="' + (j.v === 'ng' ? 'on-ng' : '') + '">問題あり</button>' +
          '<input placeholder="メモ（何が違うか）" value="' + esc(j.m || '') + '">' +
        '</div>' +
      '</div>' +
      '<div class="shot">' + (it.shot ? '<img loading="lazy" src="' + esc(it.shot) + '" alt="' + esc(it.no) + ' の画面' + (it.shotNote ? '（' + esc(it.shotNote) + '）' : '') + '">' : '<div class="none">スクショなし</div>') + '</div>' +
    '</article>';
  }).join('') || '<p class="meta">この条件で見るものはありません。</p>';
  const done = D.items.filter((it) => store[it.no] && store[it.no].v).length;
  document.getElementById('progress').textContent = '見た ' + done + ' / ' + D.items.length;
}
list.addEventListener('click', (e) => {
  const b = e.target.closest('.judge button');
  if (b) {
    const no = b.parentElement.dataset.no;
    store[no] = { ...(store[no] || {}), v: store[no] && store[no].v === b.dataset.v ? '' : b.dataset.v };
    save(); render(); return;
  }
  const img = e.target.closest('.shot img');
  if (img) { const z = document.getElementById('zoom'); z.querySelector('img').src = img.src; z.style.display = 'flex'; }
});
list.addEventListener('change', (e) => {
  const inp = e.target.closest('.judge input');
  if (!inp) return;
  const no = inp.parentElement.dataset.no;
  store[no] = { ...(store[no] || {}), m: inp.value };
  save();
});
document.getElementById('zoom').addEventListener('click', (e) => { e.currentTarget.style.display = 'none'; });
document.getElementById('export').addEventListener('click', async () => {
  const rows = D.items.filter((it) => store[it.no] && (store[it.no].v || store[it.no].m));
  const md = '# 目で見た結果（' + (D.generatedAt || '') + '）\\n\\n| ケースNo | 印 | 今回 | 見た結果 | メモ |\\n| :-- | :-- | :-- | :-- | :-- |\\n' +
    rows.map((it) => '| ' + it.no + ' | ' + it.flags.join('・') + ' | ' + it.result + ' | ' + ({ ok:'問題なし', ng:'問題あり' }[store[it.no].v] || '未判定') + ' | ' + String(store[it.no].m || '').replace(/\\|/g, '\\\\|') + ' |').join('\\n') + '\\n';
  try { await navigator.clipboard.writeText(md); flash('コピーしました（' + rows.length + ' 件）'); }
  catch { const w = window.open('', '_blank'); w.document.write('<pre>' + esc(md) + '</pre>'); }
});
function flash(msg) { const p = document.getElementById('progress'); p.textContent = msg; setTimeout(render, 1800); }
render();
</script>
</body>
</html>
`;
writeFileSync(outPath, html);
console.log(`review.html を書いた：${outPath}`);
console.log(`目で見る ${items.length} 件／全 ${res.cases.length} 件　印：${JSON.stringify(counts)}`);
