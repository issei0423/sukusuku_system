/*
 * 設定画面の「クラス」の規則（モック。GitHub Issue #302）
 * 典拠：詳細設計書「クラス」(4-10 (6))
 * サーバ側の同じ規則は server/api_settings_classes_test.go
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
const FY = db.FISCAL_YEAR;
const named = async (year: number, name: string) => (await api.adminClasses(admin, year)).find((c) => c.class_name === name)!;

describe('クラス（GET /api/classes?with_staff=1・POST /api/classes）', () => {
  it('一般は一覧（担任つき）も作るのも断る', async () => {
    await expect(api.adminClasses(teacher, FY)).rejects.toThrow('この操作は管理者のみが行えます');
    await expect(api.saveClass(teacher, { fiscal_year: FY, class_name: '一般の組', age_class: 3 })).rejects.toThrow('この操作は管理者のみが行えます');
  });

  it('一覧に担任と在籍の人数を添える', async () => {
    const sakura = await named(FY, 'さくら組');
    expect(sakura.staff.length).toBeGreaterThan(0);
    expect(sakura.child_count).toBeGreaterThan(0);
  });

  it('今年度と来年度に作れ、過年度・再来年度・空・51文字・重複・年齢児の誤りは断る', async () => {
    const made = await api.saveClass(admin, { fiscal_year: FY, class_name: '  受入 組  ', age_class: 3 });
    expect(made).toMatchObject({ class_name: '受入 組', age_class: 3, staff: [], child_count: 0 });
    await api.saveClass(admin, { fiscal_year: FY + 1, class_name: '受入 来年度組', age_class: 1 });
    await expect(api.saveClass(admin, { fiscal_year: FY - 1, class_name: '昔の組', age_class: 1 })).rejects.toThrow('過年度のクラスは変えられません。');
    await expect(api.saveClass(admin, { fiscal_year: FY + 2, class_name: '先の組', age_class: 1 })).rejects.toThrow('来年度より先のクラスは作れません。');
    await expect(api.saveClass(admin, { fiscal_year: FY, class_name: ' ', age_class: 1 })).rejects.toThrow('クラス名を入力してください。');
    await expect(api.saveClass(admin, { fiscal_year: FY, class_name: 'あ'.repeat(51), age_class: 1 })).rejects.toThrow('クラス名は50文字以内で入力してください。');
    await expect(api.saveClass(admin, { fiscal_year: FY, class_name: 'さくら組', age_class: 1 })).rejects.toThrow('同じ年度に同じ名前のクラスがあります。');
    await expect(api.saveClass(admin, { fiscal_year: FY, class_name: '六歳組', age_class: 6 })).rejects.toThrow('選べない値が入っています。画面を読み込み直してください。');
    expect(db.operationLogs.find((l) => l.target_table === 'm_class')).toMatchObject({ function_type: '9', operation_type: '1' });
  });

  it('過年度のクラスは直せない。直すには読んだ版が要る', async () => {
    const old = await named(FY - 1, 'さくら組');
    await expect(api.saveClass(admin, { class_id: old.class_id, fiscal_year: old.fiscal_year, class_name: '直した', age_class: 1, updated_at: old.updated_at }))
      .rejects.toThrow('過年度のクラスは変えられません。');
    const c = await named(FY, '受入 組');
    const fixed = await api.saveClass(admin, { class_id: c.class_id, fiscal_year: FY, class_name: '受入 直した組', age_class: 4, updated_at: c.updated_at });
    expect(fixed).toMatchObject({ class_name: '受入 直した組', age_class: 4 });
    await expect(api.saveClass(admin, { class_id: c.class_id, fiscal_year: FY, class_name: '古い版', age_class: 4, updated_at: c.updated_at }))
      .rejects.toThrow('ほかの管理者がクラスを変えました。読み直してから変えてください。');
  });

  it('担任を割り当てると、同じ年度のほかのクラスから外して移す。停止した職員は選べない', async () => {
    const c = await named(FY, '受入 直した組');
    const moved = await api.saveClass(admin, { class_id: c.class_id, fiscal_year: FY, class_name: c.class_name, age_class: c.age_class, staff_ids: ['S005'], updated_at: c.updated_at });
    expect(moved.staff.map((s) => s.staff_id)).toEqual(['S005']);
    expect((await named(FY, 'ひまわり組')).staff.some((s) => s.staff_id === 'S005')).toBe(false);
    await expect(api.saveClass(admin, { class_id: c.class_id, fiscal_year: FY, class_name: c.class_name, age_class: c.age_class, staff_ids: ['S999'], updated_at: moved.updated_at }))
      .rejects.toThrow('選べない値が入っています。');
  });

  it('担任をほかのクラスから移すと、移し元のクラスの版も進む（移していないクラスは変わらない）', async () => {
    const dest = await named(FY, '受入 直した組');
    const from = await named(FY, 'さくら組');
    const other = await named(FY, 'ひまわり組');
    expect(from.staff.some((s) => s.staff_id === 'S004')).toBe(true);
    await api.saveClass(admin, { class_id: dest.class_id, fiscal_year: FY, class_name: dest.class_name, age_class: dest.age_class, staff_ids: ['S004'], updated_at: dest.updated_at });
    const fromAfter = await named(FY, 'さくら組');
    expect(fromAfter.staff.some((s) => s.staff_id === 'S004')).toBe(false);
    expect(fromAfter.updated_at > from.updated_at).toBe(true);
    expect((await named(FY, 'ひまわり組')).updated_at).toBe(other.updated_at);
    // 移し元を読んだままの古い版では、直せない
    await expect(api.saveClass(admin, { class_id: from.class_id, fiscal_year: FY, class_name: from.class_name, age_class: from.age_class, updated_at: from.updated_at }))
      .rejects.toThrow('ほかの管理者がクラスを変えました。読み直してから変えてください。');
  });
});
