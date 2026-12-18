/*
 * 園児の保護者の一覧（GET /api/children/{childID}/guardians のモック版）
 * 典拠：詳細設計書.md「保護者と連絡順（職員）」(4-16) (2)、ナレッジ/決定事項.md 2026-12-11
 *      「園児情報の画面の、保護者の区画のデータの取り方」
 *
 * Go サーバ側（server/api_child_guardians_test.go）と同じ観点を、モック（api/mock.ts）に対して確かめる。
 * 規則を2か所に持っているため、片方だけを直すと食い違う（AGENTS.md）。
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};
const otherTeacher: SessionUser = {
  account_id: 5, email: 'kubota@hoiku.example.jp', role: '2', display_name: '久保田 和也',
  staff_id: 'S005', guardian_id: null, class_id: 2, class_name: 'ひまわり組',
  is_temp_password: false, terms_agreed: true,
};
const guardian: SessionUser = {
  account_id: 6, email: 'nishida.t@example.jp', role: '3', display_name: '西田 拓也',
  staff_id: null, guardian_id: 'G001', class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

describe('園児の保護者の一覧（職員だけ）', () => {
  it('担任は自クラスの園児の保護者を読める', async () => {
    const rows = await api.childGuardians(teacher, 'C001');
    expect(rows).toEqual([{
      guardian_id: 'G001', guardian_name: '西田 拓也', relationship: '父', contact_order: 1,
      phone_number1: '090-0000-0001', phone_number2: null, link_status: '1',
    }]);
  });

  it('終了の紐づけも含め、空の電話番号は null で返す', async () => {
    const rows = await api.childGuardians(admin, 'C003');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ guardian_id: 'G003', link_status: '2', phone_number1: null, phone_number2: '090-0000-0003' });
  });

  it('管理者は全園児', async () => {
    await expect(api.childGuardians(admin, 'C013')).resolves.toBeDefined();
  });

  it('ほかのクラスの一般・保護者は断る', async () => {
    await expect(api.childGuardians(otherTeacher, 'C001')).rejects.toThrow('この園児を参照する権限がありません');
    await expect(api.childGuardians(teacher, 'C013')).rejects.toThrow('この園児を参照する権限がありません');
    await expect(api.childGuardians(guardian, 'C001')).rejects.toThrow('職員のみが行えます');
  });

  it('並びは連絡順、保護者の ID（重なりは拒まない）', async () => {
    db.guardianChildren.push(
      { guardian_id: 'G002', child_id: 'C001', relationship: '母', link_status: '1', linked_at: '2026-01-01T09:00:00', ended_at: null, contact_order: 1 },
      { guardian_id: 'G004', child_id: 'C001', relationship: '祖母', link_status: '1', linked_at: '2026-01-01T09:00:00', ended_at: null, contact_order: 1 },
      { guardian_id: 'G005', child_id: 'C001', relationship: '祖父', link_status: '1', linked_at: '2026-01-01T09:00:00', ended_at: null, contact_order: 2 },
    );
    const rows = await api.childGuardians(admin, 'C001');
    expect(rows.map((r) => r.guardian_id)).toEqual(['G001', 'G002', 'G004', 'G005']);
  });

  it('園児の取得には、保護者の電話番号を載せない', async () => {
    const child = await api.getChild(teacher, 'C001');
    expect(JSON.stringify(child)).not.toContain('phone_number');
  });
});
