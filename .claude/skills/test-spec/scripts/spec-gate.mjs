#!/usr/bin/env node
/*
 * テスト仕様書の関所（skill test-spec）。仕様書の表と、受け入れテストの一覧を機械で突き合わせる。
 *
 * 使い方：
 *   node spec-gate.mjs --spec <テスト仕様書.md> --web <worktree>/web          # playwright --list を自分で回す
 *   node spec-gate.mjs --spec <テスト仕様書.md> --list <list.json>             # 先に取った一覧を使う
 *   オプション：--sheet 02（そのシートだけ）・--json（結果を JSON で出す）
 *
 * 一覧は playwright test --list で取る。spec のファイルを grep で数えない
 * （表で回すテスト `test(\`${id} …\`)` を数え落とす。2026-12-03 に 33 件を「足りない」と数え違えた）。
 *
 * 見ること（1つでも外れたら終了コード 1）：
 *   形      列が14ある・ケースNo が重ならない
 *   中身    期待する結果・正常/異常（区分）・典拠が空でない。典拠に「」がある（名前で書く）
 *   結果    OK・NG・未実施のどれか。OK/NG は確認日と実施者がある。未実施・NG は備考がある
 *   方法    「自動テスト（<ファイル> <ケースNo> …）」か「画面」。ファイルのシート番号とケースNo が合う
 *   1対1    方法が自動テストのケースは一覧にある。一覧のテストは仕様書にあり、方法が自動テスト
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const specPath = opt('--spec');
const webDir = opt('--web');
const listPath = opt('--list');
const onlySheet = opt('--sheet');
const asJson = args.includes('--json');
if (!specPath || (!webDir && !listPath)) {
  console.error('使い方: node spec-gate.mjs --spec <テスト仕様書.md> (--web <web のフォルダ> | --list <list.json>) [--sheet 02] [--json]');
  process.exit(2);
}

const CASE = /^(\d{2})-(I?)(\d{3})$/;
const findings = [];
const add = (no, kind, msg) => findings.push({ no, kind, msg });

// ---- 仕様書の表 ----
const rows = new Map();
const lines = readFileSync(specPath, 'utf8').split(/\r?\n/);
lines.forEach((line, i) => {
  const m = line.match(/^\| (\d{2}-I?\d{3}) \|/);
  if (!m) return;
  const no = m[1];
  if (onlySheet && !no.startsWith(onlySheet + '-')) return;
  const c = line.split('|').slice(1, -1).map((s) => s.trim());
  const at = `仕様書 ${i + 1} 行`;
  if (c.length !== 14) {
    add(no, '形', `${at}：列が ${c.length}（14 のはず。セルの中の | を疑う）`);
    return;
  }
  if (rows.has(no)) add(no, '形', `${at}：ケースNo が重なる（前は ${rows.get(no).at}）`);
  const isInput = CASE.exec(no)[2] === 'I';
  const row = {
    at,
    expected: isInput ? c[6] : c[5],
    klass: isInput ? c[5] : c[6],
    source: c[7],
    method: c[8],
    result: c[9],
    date: c[10],
    who: c[11],
    note: c[13],
  };
  rows.set(no, row);

  if (!row.expected) add(no, '中身', `${at}：期待する結果が空`);
  if (!row.klass) add(no, '中身', `${at}：${isInput ? '区分' : '正常/異常'}が空`);
  if (!row.source) add(no, '中身', `${at}：典拠が空`);
  else if (row.source.startsWith('同上')) add(no, '中身', `${at}：典拠が「同上」（行だけを渡すと典拠が消える。前の行の典拠を書き写す）`);
  // 「授業の雛形 1.5」は 3.0 表の読み方が認めた形
  else if (!row.source.includes('「') && !row.source.startsWith('授業の雛形')) add(no, '中身', `${at}：典拠が名前の形（「…」）でない：${row.source}`);

  if (!['OK', 'NG', '未実施'].includes(row.result)) add(no, '結果', `${at}：結果が OK・NG・未実施のどれでもない：「${row.result}」`);
  if ((row.result === 'OK' || row.result === 'NG') && (!row.date || !row.who)) add(no, '結果', `${at}：${row.result} なのに確認日か実施者が空`);
  if ((row.result === '未実施' || row.result === 'NG') && !row.note) add(no, '結果', `${at}：${row.result} なのに備考（理由）が空`);

  const auto = row.method.match(/^自動テスト（(\S+?\.spec\.ts) (\d{2}-I?\d{3})/);
  if (auto) {
    row.auto = true;
    const fileSheet = auto[1].match(/(\d{2})-[^/]*\.spec\.ts$/)?.[1];
    if (auto[2] !== no) add(no, '方法', `${at}：方法のケースNo が ${auto[2]}（行は ${no}）`);
    if (fileSheet !== no.slice(0, 2)) add(no, '方法', `${at}：方法のファイル ${auto[1]} のシートが ${no.slice(0, 2)} と違う`);
  } else if (row.method !== '画面') {
    add(no, '方法', `${at}：方法が「自動テスト（<ファイル> <ケースNo> …）」でも「画面」でもない：${row.method}`);
  }
});

// ---- 受け入れテストの一覧 ----
let raw;
if (listPath) raw = readFileSync(listPath, 'utf8');
else {
  try {
    raw = execSync('npx playwright test -c playwright.acceptance.config.ts --list --reporter=json', {
      cwd: webDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    raw = e.stdout ?? '';
  }
}
const list = JSON.parse(raw.slice(raw.indexOf('{')));
const tests = new Map();
const walk = (s) => {
  for (const sp of s.specs ?? []) {
    const no = sp.title.split(/\s/)[0];
    if (onlySheet && !no.startsWith(onlySheet + '-')) continue;
    if (!CASE.test(no)) {
      add(sp.title, '1対1', `一覧：テスト名がケースNo で始まらない（${sp.file}:${sp.line}）`);
      continue;
    }
    if (tests.has(no)) add(no, '1対1', `一覧：同じケースNo のテストが2つ（${sp.file}:${sp.line}）`);
    tests.set(no, `${sp.file}:${sp.line}`);
  }
  for (const c of s.suites ?? []) walk(c);
};
for (const s of list.suites ?? []) walk(s);
if (!tests.size) add('-', '1対1', '一覧が空（playwright --list が回っていない。--web のフォルダと npm ci を確かめる）');

for (const [no, row] of rows) {
  if (row.auto && !tests.has(no)) add(no, '1対1', `${row.at}：方法は自動テストだが、一覧にテストが無い`);
}
for (const [no, where] of tests) {
  const row = rows.get(no);
  if (!row) add(no, '1対1', `一覧（${where}）：仕様書にこのケースNo が無い`);
  else if (!row.auto) add(no, '1対1', `一覧（${where}）：テストがあるのに、仕様書の方法が「${row.method}」`);
}

// ---- 出力 ----
const blank = () => ({ cases: 0, auto: 0, screen: 0, OK: 0, NG: 0, 未実施: 0, tests: 0 });
const bySheet = {};
for (const [no, r] of rows) {
  const v = (bySheet[no.slice(0, 2)] ??= blank());
  v.cases++;
  v[r.auto ? 'auto' : 'screen']++;
  if (r.result in v) v[r.result]++;
}
for (const no of tests.keys()) (bySheet[no.slice(0, 2)] ??= blank()).tests++;

if (asJson) {
  console.log(JSON.stringify({ sheets: bySheet, findings }, null, 2));
} else {
  console.log('シート | ケース | 自動 | 画面 | 一覧のテスト | OK | NG | 未実施');
  for (const [s, v] of Object.entries(bySheet).sort()) {
    console.log(`${s} | ${v.cases} | ${v.auto} | ${v.screen} | ${v.tests} | ${v.OK} | ${v.NG} | ${v.未実施}`);
  }
  console.log(`\n外れ：${findings.length} 件`);
  for (const f of findings) console.log(`[${f.kind}] ${f.no} ${f.msg}`);
}
process.exit(findings.length ? 1 : 0);
