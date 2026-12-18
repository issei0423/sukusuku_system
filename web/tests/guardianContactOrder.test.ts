/*
 * 連絡順を管理者が変える（モック。POST /api/admin/guardian-links/contact-order にあたる api.setGuardianContactOrder）と、
 * 保護者アカウントの一覧の連絡順
 * 典拠：詳細設計書「保護者と連絡順（職員）」(4-16) (1)、図/画面詳細図「保護者アカウント管理画面（管理者）」(7-8) 項目11、
 *      ナレッジ/決定事項.md 2026-12-11（1〜99 は【仮置き】）
 *
 * Go の同じ観点は server/api_guardian_contact_order_test.go にある。mockDb は同じファイルのテストどうしで使い回されるため、
 * 書き換えたものは afterEach で戻す。
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { MSG } from '../src/messages';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: SessionUser['role'], extra: Partial<SessionUser>): SessionUser => ({
  account_id, email: `${account_id}@example.jp`, role, display_name: `アカウント${account_id}`,
  staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', { staff_id: 'S001' });
const teacher = user(3, '2', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const taro = user(6, '3', { guardian_id: 'G001' });

const orderOf = (g: string, c: string) => db.guardianChildren.find((x) => x.guardian_id === g && x.child_id === c)?.contact_order;
const orderLogs = (childId: string) =>
  db.operationLogs.filter((l) => l.target_table === 't_guardian_child' && (l.before_value ?? '').includes('連絡順') && l.target_child_id === childId);

let savedLinks: typeof db.guardianChildren;
let savedLogs: typeof db.operationLogs;
beforeEach(() => {
  savedLinks = structuredClone(db.guardianChildren);
  savedLogs = structuredClone(db.operationLogs);
});
afterEach(() => {
  db.guardianChildren.splice(0, db.guardianChildren.length, ...savedLinks);
  db.operationLogs.splice(0, db.operationLogs.length, ...savedLogs);
});

describe('連絡順を変える：管理者だけ（4-16 (1)）', () => {
  it.each([['職員（担任）', teacher], ['保護者', taro]])('%s は断られ、何も書き換わらない', async (_name, who) => {
    await expect(api.setGuardianContactOrder(who, 'G001', 'C001', 5)).rejects.toThrow('この操作は管理者のみが行えます');
    expect(orderOf('G001', 'C001') ?? 1).toBe(1);
    expect(orderLogs('C001')).toHaveLength(0);
  });
});

describe('連絡順を変える：検査と記録', () => {
  /** server/api_guardian_contact_order_test.go の TestGuardianContactOrderValidation と同じ行 */
  it.each([[0], [100], [-1], [1.5], ['3'], [null], ['あ'], [true], [undefined]])('範囲の外・整数でない値（%s）は 400 と同じ文で断る', async (v) => {
    await expect(api.setGuardianContactOrder(admin, 'G001', 'C001', v as number)).rejects.toThrow(MSG.contactOrderRange);
    expect(orderOf('G001', 'C001') ?? 1).toBe(1);
    expect(orderLogs('C001')).toHaveLength(0);
  });

  it('紐づけが無ければ「紐づけが見つかりません」', async () => {
    await expect(api.setGuardianContactOrder(admin, 'G001', 'C013', 2)).rejects.toThrow('紐づけが見つかりません');
    expect(orderLogs('C013')).toHaveLength(0);
  });

  it('変えると操作ログ 7・2（{"連絡順": n} の前後）に残り、変わらなければ残さない。端の 1・99 は通る', async () => {
    await api.setGuardianContactOrder(admin, 'G001', 'C001', 3);
    expect(orderOf('G001', 'C001')).toBe(3);
    const logs = orderLogs('C001');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ function_type: '7', operation_type: '2', before_value: '{"連絡順":1}', after_value: '{"連絡順":3}' });
    await api.setGuardianContactOrder(admin, 'G001', 'C001', 3);
    expect(orderLogs('C001')).toHaveLength(1);
    await api.setGuardianContactOrder(admin, 'G001', 'C001', 99);
    await api.setGuardianContactOrder(admin, 'G001', 'C001', 1);
    expect(orderOf('G001', 'C001')).toBe(1);
  });

  it('終了の紐づけも変えられ、重なりは拒まない（並びは連絡順、保護者の ID）', async () => {
    await api.setGuardianContactOrder(admin, 'G003', 'C003', 7);
    expect(orderOf('G003', 'C003')).toBe(7);
    db.guardianChildren.push({ guardian_id: 'G002', child_id: 'C001', relationship: '母', link_status: '1', linked_at: '2026-01-01T09:00:00', ended_at: null, contact_order: 2 });
    await api.setGuardianContactOrder(admin, 'G001', 'C001', 2);
    const rows = await api.childGuardians(admin, 'C001');
    expect(rows.map((r) => [r.guardian_id, r.contact_order])).toEqual([['G001', 2], ['G002', 2]]);
  });
});

describe('保護者アカウントの一覧の連絡順', () => {
  it('links の全部に contact_order が付き、変えた値が出る。無ければ 1', async () => {
    await api.setGuardianContactOrder(admin, 'G001', 'C001', 4);
    const rows = await api.guardianAccounts(admin);
    for (const r of rows) for (const l of r.links) expect(typeof l.contact_order).toBe('number');
    const link = rows.find((r) => r.guardian.guardian_id === 'G001')!.links.find((l) => l.child_id === 'C001')!;
    expect(link.contact_order).toBe(4);
  });
});
