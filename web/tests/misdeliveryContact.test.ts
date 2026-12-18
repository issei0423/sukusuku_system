/*
 * 誤送信への対応の記録に、連絡帳の取り消しを載せる（モック。GitHub Issue #454、受け入れテスト 03-031・03-032）
 * 典拠：図/画面詳細図「誤送信対応記録画面（管理者）」(4-4) 項目1・5・9・11、基本設計書「チャット」(5-6)（t_misdelivery_record）、
 *      詳細設計書「訂正・取り消し」(4-7 (2))
 *
 * Go の同じ観点は server/api_misdelivery_contact_test.go にある。数え方と並びは server/api_misdelivery.go と同じにしてある。
 * mockDb は同じファイルのテストどうしで使い回されるため、記録した対象の ID で探し、一覧の件数を決め打ちしない。
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { today } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: SessionUser['role'], extra: Partial<SessionUser>): SessionUser => ({
  account_id, email: `${account_id}@example.jp`, role, display_name: `アカウント${account_id}`,
  staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', { staff_id: 'S001' });
const teacher = user(3, '2', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const taroGuardian = user(6, '3', { guardian_id: 'G001' });

const pendingOf = async (type: string, id: number) =>
  (await api.retractedWithoutRecord(admin)).find((r) => r.target_type === type && r.target_id === id);

describe('連絡帳の取り消しが「対応の記録がない取り消し」に出る（モック）', () => {
  it('出来事の取り消し：種類 2・園児名・ページの日付・記録の種類・読んでいた家庭の数が入る。取り消したあとに開かれても変わらない', async () => {
    const before = (await api.staffSummary(admin)).misdeliveryUnrecorded;
    const got = await api.recordEvents(teacher, [{ child_id: 'C001', event_type: '2', toilet_label: 'おしっこ' }]);
    const e = got.events[0];
    await api.markContactRead(taroGuardian, 'C001', today());
    await api.cancelEvent(teacher, e.contact_event_id);

    const row = await pendingOf('2', e.contact_event_id);
    expect(row).toMatchObject({
      target_type: '2', chat_message_id: null, room_name: '西田 太郎', item_label: '排せつ', page_date: today(),
      read_family_count: 1, read_guardian_count: 1,
    });
    expect(row!.deleted_at).toBeTruthy();
    // 取り消した行に、取り消した時点の数を残す
    const stored = db.contactEvents.find((x) => x.contact_event_id === e.contact_event_id)!;
    expect([stored.cancel_read_family_count, stored.cancel_read_guardian_count]).toEqual([1, 1]);
    // 取り消したあとに開かれても、取り消した時点の数のまま
    for (const r of db.contactReads) if (r.child_id === 'C001') r.read_at = '2999-01-01T00:00:00';
    expect((await pendingOf('2', e.contact_event_id))!.read_family_count).toBe(1);
    // ダッシュボードの件数は一覧と同じ範囲を数える
    expect((await api.staffSummary(admin)).misdeliveryUnrecorded).toBe(before + 1);
    // 一般は一覧も記録もできない
    await expect(api.retractedWithoutRecord(teacher)).rejects.toThrow();
    await expect(api.addMisdeliveryRecord(teacher, {
      target_type: '2', target_id: e.contact_event_id, occurred_at: '2026-12-18T10:00:00', response: 'x',
    })).rejects.toThrow();

    // 記録する。既読の有無は要求を読まず、システムが数えた家庭の数から入れる
    await api.addMisdeliveryRecord(admin, {
      target_type: '2', target_id: e.contact_event_id, occurred_at: '2026-12-18T10:00:00', was_read: false, response: '家庭へ電話で説明した',
    });
    const saved = db.misdeliveryRecords.find((r) => r.target_type === '2' && r.target_id === e.contact_event_id)!;
    expect(saved).toMatchObject({ chat_message_id: null, was_read: true, read_family_count: 1 });
    expect(await pendingOf('2', e.contact_event_id)).toBeUndefined();
    expect((await api.staffSummary(admin)).misdeliveryUnrecorded).toBe(before);
    const listed = (await api.misdeliveryRecords(admin)).find((r) => r.target_type === '2' && r.target_id === e.contact_event_id);
    expect(listed).toMatchObject({ room_name: '西田 太郎', read_family_count: 1, response: '家庭へ電話で説明した' });
  });

  it('園からの取り消しは種類 4。取り消した時点の数が空の行は、取り消した時刻までの既読で数え直し、数え直せなければ 0', async () => {
    db.contactFacilities.forEach((f) => { if (f.child_id === 'C001' && !f.is_deleted) f.is_deleted = true; });
    const sent = await api.sendFacility(teacher, 'C001', '今日も一日ありがとうございました。');
    await api.markContactRead(taroGuardian, 'C001', today());
    await api.cancelFacility(teacher, sent.contact_facility_id);
    expect(await pendingOf('4', sent.contact_facility_id)).toMatchObject({
      item_label: '園から', room_name: '西田 太郎', read_family_count: 1, read_guardian_count: 1,
    });

    // 列を足す前に取り消した行（数が空）：取り消した時刻までの既読は数え、あとの既読は数えない
    const f = db.contactFacilities.find((x) => x.contact_facility_id === sent.contact_facility_id)!;
    f.cancel_read_family_count = null;
    f.cancel_read_guardian_count = null;
    const reads = db.contactReads.filter((r) => r.child_id === 'C001');
    reads.forEach((r) => { r.read_at = f.updated_at; });
    expect((await pendingOf('4', f.contact_facility_id))!.read_family_count).toBe(1);
    reads.forEach((r) => { r.read_at = '2999-01-01T00:00:00'; });
    expect((await pendingOf('4', f.contact_facility_id))!.read_family_count).toBe(0);
    db.contactReads.splice(0, db.contactReads.length, ...db.contactReads.filter((r) => r.child_id !== 'C001'));
    expect((await pendingOf('4', f.contact_facility_id))!.read_family_count).toBe(0);

    await api.addMisdeliveryRecord(admin, {
      target_type: '4', target_id: f.contact_facility_id, occurred_at: '2026-12-18T10:00:00', response: '対応した',
    });
    expect(db.misdeliveryRecords.find((r) => r.target_type === '4' && r.target_id === f.contact_facility_id))
      .toMatchObject({ was_read: false, read_family_count: 0 });
  });
});

describe('誤送信への対応を記録する要求の検査（モック）', () => {
  const at = '2026-12-18T10:00:00';
  it('種類は 1〜4。対象が無ければ断る。chat_message_id だけの要求は種類 1 として読む', async () => {
    await expect(api.addMisdeliveryRecord(admin, { target_type: '9', target_id: 1, occurred_at: at, response: 'x' })).rejects.toThrow('対象の種類が正しくありません');
    for (const t of ['1', '2', '3', '4']) {
      await expect(api.addMisdeliveryRecord(admin, { target_type: t, target_id: 999999, occurred_at: at, response: 'x' }))
        .rejects.toThrow('記録する取り消しが見つかりません');
    }
    const sent = await api.send(teacher, 3, 'M1 （誤送信）明日の持ち物');
    await api.retract(teacher, sent.chat_message_id);
    await api.addMisdeliveryRecord(admin, { chat_message_id: sent.chat_message_id, occurred_at: at, was_read: true, response: 'M1 依頼した' });
    const saved = db.misdeliveryRecords.find((r) => r.target_id === sent.chat_message_id)!;
    // 誰も読んでいないのに、要求の was_read=true は入らない
    expect(saved).toMatchObject({ target_type: '1', chat_message_id: sent.chat_message_id, was_read: false, read_family_count: 0 });
  });
});
