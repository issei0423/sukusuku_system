// @vitest-environment jsdom
/*
 * 発達チェック一覧画面の列と表示名（2026-12-10 の受け入れテスト 05-001・05-006・05-009・05-011 の直し。GitHub Issue #454・#270）
 * 典拠：図/画面詳細図「発達チェック一覧画面」(6-1) 項目4（列名：月齢（予定日の時点。目安）・状態・項目の漏れ）・
 *      項目5（状態の「園児の未実施」と別の列の「項目の漏れ n 件」）・項目6（上書きの印「手動上書き」）、
 *      基本設計書「発達チェックの実施」(4-9)。上書きの理由の欄は「モックアップでは実装しないもの」(12-1) の 6-3 項目9 で作らない
 *
 * Go サーバ側は server/api_dev_list_test.go（isManualOverride を返す）。mockDb は同じファイルのテストどうしで使い回す
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { addDays, today } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};

afterEach(cleanup);

/** 園児の予定を指定の1件にし、確定した記録を消す（settingsEffect.test.tsx の resetChild と同じ） */
function resetChild(childId: string, scheduledOn: string, id: number, manual: boolean) {
  const keep = db.developmentSchedules.filter((s) => s.child_id !== childId);
  db.developmentSchedules.splice(0, db.developmentSchedules.length, ...keep,
    { development_schedule_id: id, child_id: childId, scheduled_on: scheduledOn, is_manual_override: manual, created_staff_id: 'S001' });
  const checks = db.developmentChecks.filter((c) => c.child_id !== childId);
  db.developmentChecks.splice(0, db.developmentChecks.length, ...checks);
}

function openList() {
  return render(
    <MemoryRouter initialEntries={['/staff/growth']}>
      <SessionProvider initialUser={teacher}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

const rowOf = (name: string) => Array.from(document.querySelectorAll('tr')).find((r) => r.textContent?.includes(name))!;
/** 列の見出しの順に、行のセルの文字を引く */
function cell(name: string, column: string): string {
  const heads = Array.from(document.querySelectorAll('thead th')).map((h) => h.textContent ?? '');
  const i = heads.findIndex((h) => h.startsWith(column));
  expect(i, `列「${column}」`).toBeGreaterThanOrEqual(0);
  return (rowOf(name).querySelectorAll('td')[i].textContent ?? '').trim();
}

describe('発達チェック一覧の予定の上書きの印（モックの規則）', () => {
  it('手で上書きした予定は isManualOverride で返す。提案のままの予定は false', async () => {
    resetChild('C009', addDays(today(), 3), 990201, true);
    resetChild('C010', addDays(today(), 3), 990202, false);
    const rows = await api.list(teacher, 1);
    expect(rows.find((r) => r.child.child_id === 'C009')?.isManualOverride).toBe(true);
    expect(rows.find((r) => r.child.child_id === 'C010')?.isManualOverride).toBe(false);
  });
});

describe('発達チェック一覧の列と表示名', () => {
  it('列は 園児・月齢（予定日の時点。目安）・前回の実施日・次回の予定日・状態・項目の漏れ・操作', async () => {
    openList();
    await waitFor(() => expect(document.querySelector('table.list')).toBeTruthy(), { timeout: 3000 });
    const heads = Array.from(document.querySelectorAll('thead th')).map((h) => h.textContent ?? '');
    expect(heads).toEqual(['園児', '月齢（予定日の時点。目安）', '前回の実施日', '次回の予定日', '状態', '項目の漏れ', '操作']);
  });

  it('次回の予定日に、手で上書きした園児だけ「手動上書き」を添える', async () => {
    resetChild('C009', addDays(today(), 3), 990201, true);
    resetChild('C010', addDays(today(), 3), 990202, false);
    openList();
    await waitFor(() => expect(document.querySelector('table.list')).toBeTruthy(), { timeout: 3000 });
    expect(cell('加藤 大和', '次回の予定日')).toContain('手動上書き');
    expect(cell('加藤 大和', '状態')).toBe('予定日が近い');
    const other = db.children.find((c) => c.child_id === 'C010')!.child_name;
    expect(cell(other, '次回の予定日')).not.toContain('手動上書き');
  });

  it('予定日を過ぎて確定した記録が無い園児は、状態を「園児の未実施」にする。下書きだけでも同じで、漏れの数は別の列に出す', async () => {
    resetChild('C009', addDays(today(), -1), 990203, false);
    const name = db.children.find((c) => c.child_id === 'C009')!.child_name;
    // 下書きを1項目だけ保存する（確定していないので、実施にならない）
    const items = await api.itemsFor((await api.list(teacher, 1)).find((r) => r.child.child_id === 'C009')!.ageMonths);
    await api.saveCheck(teacher, 'C009', today(),
      items.map((it, i) => ({ development_item_id: it.development_item_id, result: i === 0 ? '1' as const : null })), '', '1');
    openList();
    await waitFor(() => expect(document.querySelector('table.list')).toBeTruthy(), { timeout: 3000 });
    expect(cell(name, '状態')).toBe('園児の未実施');
    expect(cell(name, '項目の漏れ')).toBe(`項目の漏れ ${items.length - 1} 件`);
  });

  it('漏れが無い園児の「項目の漏れ」は「―」', async () => {
    resetChild('C010', addDays(today(), 30), 990204, false);
    const name = db.children.find((c) => c.child_id === 'C010')!.child_name;
    openList();
    await waitFor(() => expect(document.querySelector('table.list')).toBeTruthy(), { timeout: 3000 });
    expect(cell(name, '項目の漏れ')).toBe('―');
  });
});
