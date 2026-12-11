/*
 * 発達チェック入力画面を開くときの前提と、確定したあとの結果の文を選ぶ手がかり（モック）
 * 典拠：図/画面詳細図「発達チェック入力画面」(6-2) 項目3・14・15・16、
 *      詳細設計書「職員の画面から成長の記録へ届けるもの」(2-12 (2))・「発達チェックの保存」(4-12 (2))
 *
 * Go の同じ観点は server/api_dev_entry_test.go にある。GitHub Issue #306・#270 の 6。
 * mockDb の中身は同じファイルのテストどうしで使い回されるため、この中で足した記録は各テストの終わりに戻す。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { addDays, today } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: SessionUser['role'], extra: Partial<SessionUser>): SessionUser => ({
  account_id, email: `${account_id}@example.jp`, role, display_name: `アカウント${account_id}`,
  staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const otherTeacher = user(5, '2', { staff_id: 'S005', class_id: 2, class_name: 'ひまわり組' });
const guardian = user(6, '3', { guardian_id: 'G001' });

const day = (n: number) => addDays(today(), n);

// このファイルのテストで足した記録（下書き・確定）を、各テストのあとで外す。デモデータの記録は残す
const demoChecks = new Set(db.developmentChecks.map((c) => c.development_check_id));
afterEach(() => {
  const added = new Set(db.developmentChecks.filter((c) => !demoChecks.has(c.development_check_id)).map((c) => c.development_check_id));
  for (let i = db.developmentResults.length - 1; i >= 0; i--) {
    if (added.has(db.developmentResults[i].development_check_id)) db.developmentResults.splice(i, 1);
  }
  for (let i = db.developmentChecks.length - 1; i >= 0; i--) {
    if (added.has(db.developmentChecks[i].development_check_id)) db.developmentChecks.splice(i, 1);
  }
});

const draft = (childId: string, checkedOn: string) => api.saveCheck(teacher, childId, checkedOn, [], '', '1');

describe('入力画面を開くときの前提：下書きの実施日（#306）', () => {
  it('下書きが無ければ null（実施日の初期値は本日）', async () => {
    expect((await api.entryFor(teacher, 'C010')).draftCheckedOn).toBeNull();
  });

  it('下書きがあれば、いちばん新しい下書きの実施日を返す。確定した記録は数えない', async () => {
    await draft('C010', day(-200));
    expect((await api.entryFor(teacher, 'C010')).draftCheckedOn).toBe(day(-200));
    await draft('C010', day(-30));
    expect((await api.entryFor(teacher, 'C010')).draftCheckedOn).toBe(day(-30));
    await api.saveCheck(teacher, 'C010', today(), [], '', '2');
    expect((await api.entryFor(teacher, 'C010')).draftCheckedOn).toBe(day(-30));
    // 開き直した下書きは、その実施日の記録として読める
    const d = await api.draftFor(teacher, 'C010', day(-30));
    expect(d?.check.checked_on).toBe(day(-30));
    expect(d?.check.status).toBe('1');
  });

  it('参照できる人は、当日の下書きを読むのと同じ。保護者と担当外の職員は読めない', async () => {
    await expect(api.entryFor(guardian, 'C001')).rejects.toThrow();
    await expect(api.entryFor(otherTeacher, 'C001')).rejects.toThrow();
    await expect(api.entryFor(teacher, 'C001')).resolves.toBeTruthy();
  });
});

describe('入力画面を開くときの前提：宛先（#270 の 1）', () => {
  it('その園児と、有効な紐づけの保護者の続柄。保護者が未登録なら続柄は空', async () => {
    const a = await api.entryFor(teacher, 'C001');
    expect(a.recipient.child_name).toBe('西田 太郎');
    expect(a.recipient.relationships).toEqual(['父']);
    const b = await api.entryFor(teacher, 'C010');
    expect(b.recipient.child_id).toBe('C010');
    expect(b.recipient.relationships).toEqual([]);
  });
});

describe('確定したときの応答：保護者へ届くか（#270 の 6）', () => {
  // 項目 183 は共有する、182 は園が共有を落とした項目（mockDb.ts の shareSettings）
  const res = (...rows: [number, '1' | '2' | '3'][]) => rows.map(([development_item_id, result]) => ({ development_item_id, result }));
  const confirm = (childId: string, results: ReturnType<typeof res>, message: string | null = null) =>
    api.saveCheck(teacher, childId, today(), results, '所見', '2', message);

  it('下書きには付けない', async () => {
    expect((await api.saveCheck(teacher, 'C010', today(), res([183, '1']), '', '1', 'ひとこと')).delivery).toBeUndefined();
  });

  it('保護者がいない園児：届くものがあれば unregistered', async () => {
    expect((await confirm('C010', res([183, '1']))).delivery).toBe('unregistered');
    expect((await confirm('C010', res([183, '3']), 'ひとこと')).delivery).toBe('unregistered');
  });

  it('届くものが無い：共有を落とした項目の「確認できた」・「一部」「未確認」・何も無い（所見は届かない）', async () => {
    expect((await confirm('C010', res([182, '1']))).delivery).toBe('none');
    expect((await confirm('C010', res([181, '2'], [183, '3']))).delivery).toBe('none');
    expect((await confirm('C010', res())).delivery).toBe('none');
  });

  it('保護者がいる園児：届くものがあれば shared、無ければ none', async () => {
    expect((await confirm('C001', res([183, '1']))).delivery).toBe('shared');
    expect((await confirm('C001', res(), 'ひとこと')).delivery).toBe('shared');
    expect((await confirm('C001', res([182, '3']))).delivery).toBe('none');
  });
});
