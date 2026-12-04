/*
 * フリーの職員（担当クラスの無い一般）の午睡チェック（GitHub Issue #437、2026-12-04 持ち主の判断）
 * 典拠：基本設計書「午睡チェックの実施」(4-7)。フリーは、どのクラスの午睡チェックでも開始・記録
 *      （確認・ねた・おきた・対象外・異常時の記録）ができる。担任は自クラスだけ。
 *      保存した記録を直す規則（その日は担任と管理者、翌日以降は管理者）は変えない。ほかの機能（日誌など）へは広げない。
 *
 * Go サーバ（server/api_nap_free_test.go）と同じ観点を、モック（api/mock.ts）に対して確かめる。片方だけを直すと食い違う。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';
import { today } from '../src/api/util';

const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};
// ひまわり組の担任（久保田）。担任クラスを持つので、自クラスだけ
const himawariTeacher: SessionUser = { ...teacher, account_id: 5, email: 'kubota@hoiku.example.jp', staff_id: 'S005', display_name: '久保田 和也', class_id: 2, class_name: 'ひまわり組' };
// フリー（担当クラスの無い一般）。久保田の担任クラスの割り当てを外した形
const free: SessionUser = { ...himawariTeacher, class_id: null, class_name: null };

let savedClassStaff: typeof db.classStaff = [];
beforeEach(() => {
  savedClassStaff = db.classStaff.map((c) => ({ ...c }));
  db.classStaff.splice(0, db.classStaff.length, ...db.classStaff.filter((c) => c.staff_id !== 'S005'));
});
afterEach(() => { db.classStaff.splice(0, db.classStaff.length, ...savedClassStaff); });

const rec = (childId: string) => ({ child_id: childId, body_position: '1' as const, breathing: '1' as const, complexion: '1' as const, temperature: null });

describe('フリーの職員は、どのクラスの午睡チェックでも開始・記録・終了ができる', () => {
  it('ほかのクラスの実施へ、確認・ねた・体温・おきた・対象外・異常時の記録を付けられる', async () => {
    const s = await api.startSession(teacher, 1, today()); // さくら組の実施中（C001〜C003 はさくら組）
    const r = await api.record(free, s.nap_session_id, rec('C001'));
    expect(r.staff_id).toBe('S005');
    // その実施のクラスの園児でなければ、フリーでも付けられない
    await expect(api.record(free, s.nap_session_id, rec('C013'))).rejects.toThrow('園児のクラスの午睡チェックではありません');

    const sleep = await api.sleep(free, s.nap_session_id, 'C001');
    await api.sleepTemperature(free, sleep.nap_sleep_id, 36.8);
    const woke = await api.wake(free, sleep.nap_sleep_id);
    expect(woke.woke_at).not.toBeNull();
    const ex = await api.exclude(free, s.nap_session_id, 'C008', '1');
    await api.cancelExclusion(free, ex.nap_exclusion_id);

    const before = db.napAbnormals.length;
    const a = await api.recordAbnormal(free, s.nap_session_id,
      { child_id: 'C003', found_at: `${today()}T00:00:00`, situation: '顔色がやや紅潮', response: '別室で休ませた' } as Parameters<typeof api.recordAbnormal>[2]);
    expect(a.staff_id).toBe('S005');
    expect(db.napAbnormals.length).toBe(before + 1);
  });

  it('ほかのクラスの実施を開始・終了できる。開始は当日だけ。今年度に無いクラスは扱えない', async () => {
    const m = await api.startSession(free, 3, today()); // もも組
    expect(m.started_staff_id).toBe('S005');
    await expect(api.startSession(free, 3, '2000-01-01')).rejects.toThrow('当日のぶんだけ');
    await expect(api.startSession(free, 11, today())).rejects.toThrow('権限がありません');
    await api.endSession(free, m.nap_session_id);
    expect(db.napSessions.find((x) => x.nap_session_id === m.nap_session_id)!.ended_staff_id).toBe('S005');
  });

  it('保存した記録を直すのは、担任と管理者のまま（フリーは直せない）', async () => {
    const s = await api.startSession(teacher, 1, today());
    const r = await api.record(free, s.nap_session_id, rec('C001'));
    await expect(api.correctNapRecord(free, r.nap_record_id, { complexion: '3', reason: '顔色を見直した' } as Parameters<typeof api.correctNapRecord>[2])).rejects.toThrow();
  });
});

describe('担任は、これまでどおり自クラスだけ', () => {
  it('ほかのクラスの開始・記録・ねた・終了はできない', async () => {
    const s = await api.startSession(teacher, 1, today());
    await expect(api.startSession(himawariTeacher, 3, today())).rejects.toThrow('権限がありません');
    await expect(api.record(himawariTeacher, s.nap_session_id, rec('C001'))).rejects.toThrow('権限がありません');
    await expect(api.sleep(himawariTeacher, s.nap_session_id, 'C001')).rejects.toThrow();
    await expect(api.endSession(himawariTeacher, s.nap_session_id)).rejects.toThrow('終了する権限がありません');
  });
});

describe('異常時の記録の一覧は、フリーは全クラスぶんを読める（canReadChild）', () => {
  it('担任はほかのクラスのものを見られないまま。ヒヤリハットの起票は広げない', async () => {
    // 2 はさくら組・久保田 陸（C005）の記録。未起票。ひまわり組の園児（C013）の記録を足す
    db.napAbnormals.push({
      nap_abnormal_id: 990437, nap_session_id: 4, child_id: 'C013', found_at: `${today()}T13:00:00`,
      situation: '状況', response: '対応', staff_id: 'S005', diary_id: null,
    });
    const ids = async (u: SessionUser) => new Set((await api.abnormals(u)).map((r) => r.child_id));
    const sakura = await ids(teacher);
    expect(sakura.has('C005')).toBe(true);
    expect(sakura.has('C013')).toBe(false);
    const himawari = await ids(himawariTeacher);
    expect(himawari.has('C013')).toBe(true);
    expect(himawari.has('C005')).toBe(false);
    const all = await ids(free);
    expect(all.has('C005')).toBe(true);
    expect(all.has('C013')).toBe(true);
    await expect(api.raiseIncidentDiary(free, 2)).rejects.toThrow();
    expect(db.napAbnormals.find((a) => a.nap_abnormal_id === 2)!.diary_id).toBeNull();
  });
});
