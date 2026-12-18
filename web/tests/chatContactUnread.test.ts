/*
 * チャットの「この日の連絡帳について園にたずねる」（連絡帳の引用 quote_contact_date）と、「まだ読んでいない家庭」（unread-families）
 * （GitHub Issue #454、受け入れテスト 03-016・03-020・03-021・02-041）
 * 典拠：基本設計書「園にたずねる」(4-5)・「既読確認」(4-7)、詳細設計書「チャット」(4-14 (2)・(3)・(6))、同「チャットの「確認しました」と引用」(3-8)、
 *      同「本書で決めたこと」(10) D-38、同「本書で足す文言」(4-1 (6))、要件定義書「緊急連絡先の保持」(4-1-1)
 *
 * ここで確かめる規則は、Go サーバ（server/api_chat.go・api_chat_unread.go）にも同じものがある。
 * server/api_chat_contact_unread_test.go が同じ観点を確かめている。片方だけを直すと食い違う。
 *
 * デモデータ：西田 拓也（アカウント 6・G001）の個人チャットはチャンネル 6（西田 太郎 C001）。さくら組のクラスグループはチャンネル 3
 * （保護者はアカウント 6・7・9・10 = C001・C002・C004・C005、担任の鈴木が送った ID 3 のお知らせ）。園全体はチャンネル 1。
 * mockDb の中身は同じファイルのテストどうしで使い回されるため、足したものは、そのテストの終わりに戻す。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { MSG } from '../src/messages';
import { today } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name: email, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', { staff_id: 'S003', class_id: 1 });
const admin = user(1, '1', 'nishida@hoiku.example.jp', { staff_id: 'S001' });
const hima = user(5, '2', 'kubota@hoiku.example.jp', { staff_id: 'S005', class_id: 2 });
const nishida = user(6, '3', 'nishida.t@example.jp', { guardian_id: 'G001' });

const messagesOf = async (viewer: SessionUser, roomId: number) =>
  new Map((await api.messages(viewer, roomId)).map((m) => [m.chat_message_id, m]));
async function sendWith(viewer: SessionUser, room: number, text: string, quote: { quote_contact_date?: string; quote_message_id?: number }) {
  try {
    const m = await api.send(viewer, room, text, undefined, quote);
    return { ok: true as const, id: (m as { chat_message_id: number }).chat_message_id };
  } catch (e) {
    return { ok: false as const, message: (e as Error).message };
  }
}
const undo: (() => void)[] = [];
afterEach(() => { while (undo.length) undo.pop()!(); });

describe('連絡帳の引用（quote_contact_date）', () => {
  it('その日の連絡帳を引用して送れる。保護者にも職員にも日付が返り、職員には連絡帳へ移れるかが返る', async () => {
    const r = await sendWith(nishida, 6, '受入テスト 連絡帳の質問', { quote_contact_date: today() });
    expect(r.ok).toBe(true);
    const id = (r as { id: number }).id;
    for (const viewer of [nishida, teacher]) {
      const m = (await messagesOf(viewer, 6)).get(id)!;
      expect(m.quote_contact_date).toBe(today());
      expect(m.quote_message_id).toBeUndefined();
    }
    expect((await messagesOf(teacher, 6)).get(id)!.quote_contact_readable).toBe(true);
    expect((await messagesOf(nishida, 6)).get(id)!.quote_contact_readable).toBeUndefined();
    // 保護者が個人チャットへ送ったので未対応に戻る（既存の規則）
    expect((await api.rooms(teacher)).find((x) => x.room.chat_room_id === 6)!.room.thread_status).toBe('1');
    // 引用の無いメッセージには付かない
    expect((await messagesOf(nishida, 6)).get(4)!.quote_contact_date).toBeUndefined();
  });

  it('連絡帳のその日のページが空でも、過去の日は引用できる', async () => {
    expect((await sendWith(nishida, 6, '受入テスト 空の日', { quote_contact_date: '2026-01-05' })).ok).toBe(true);
  });

  it('日付の形が違う・今日より先は 400 の文言で、保存しない', async () => {
    const before = db.chatMessages.length;
    for (const d of ['12/17', '2026-02-30', '', '2099-01-01']) {
      const r = await sendWith(nishida, 6, '受入テスト 誤り', { quote_contact_date: d });
      expect(r).toEqual({ ok: false, message: MSG.contactBadDate });
    }
    expect(db.chatMessages.length).toBe(before);
  });

  it('2つの引用を同時に付けない。職員は引用できない（読み取れない要求）', async () => {
    const before = db.chatMessages.length;
    expect(await sendWith(nishida, 6, '受入テスト 2つ', { quote_contact_date: today(), quote_message_id: 3 }))
      .toEqual({ ok: false, message: MSG.badRequest });
    expect(await sendWith(teacher, 6, '受入テスト 職員', { quote_contact_date: today() }))
      .toEqual({ ok: false, message: MSG.badRequest });
    expect(db.chatMessages.length).toBe(before);
  });

  it('紐づけが有効でない保護者は「このチャンネルへは投稿できません」', async () => {
    const link = db.guardianChildren.find((g) => g.guardian_id === 'G001' && g.child_id === 'C001')!;
    link.link_status = '2';
    undo.push(() => { link.link_status = '1'; });
    const before = db.chatMessages.length;
    expect(await sendWith(nishida, 6, '受入テスト 終了', { quote_contact_date: today() }))
      .toEqual({ ok: false, message: 'このチャンネルへは投稿できません' });
    expect(db.chatMessages.length).toBe(before);
  });
});

const idsOf = (v: { families: { child_id: string }[] }) => v.families.map((f) => f.child_id).join(',');

describe('まだ読んでいない家庭（unreadFamilies）', () => {
  it('園児のよみの順に、保護者の氏名・続柄・連絡先つきで返す', async () => {
    const v = await api.unreadFamilies(teacher, 3);
    expect(v).toMatchObject({ family_total: 4, unread_count: 4, other_class: false });
    // えんどう（C002）・くぼた（C005）・にしだ（C001）・むらた（C004）
    expect(idsOf(v)).toBe('C002,C005,C001,C004');
    expect(v.families[0]).toMatchObject({ child_name: '遠藤 花子', class_name: 'さくら組' });
    expect(v.families[0].guardians).toHaveLength(1);
    expect(v.families[0].guardians[0]).toMatchObject({ guardian_name: '遠藤 直人', phone_number1: '090-0000-0002', phone_number2: null });
    expect(v.families[0].guardians[0].relationship).not.toBe('');
  });

  it('家庭の誰かが読めば、その家庭は出さない。父母のどちらかが読んでいれば届いている', async () => {
    db.accounts.push({
      account_id: 50, email: 'nishida.m@example.jp', password_hash: 'pass1234', role: '3', status: '1',
      is_temp_password: false, temp_password_expires_at: null, failed_login_count: 0, locked_until: null,
      terms_version: db.CURRENT_TERMS_VERSION, terms_agreed_at: '2025-06-10T10:00:00',
      created_at: '2025-06-10T10:00:00', updated_at: '2025-06-10T10:00:00',
    } as never);
    db.guardians.push({
      guardian_id: 'G050', account_id: 50, guardian_name: '西田 母', phone_number1: '090-5555-0000', phone_number2: '03-1111-2222',
      created_at: '2025-06-10T10:00:00', updated_at: '2025-06-10T10:00:00',
    } as never);
    db.guardianChildren.push({
      guardian_id: 'G050', child_id: 'C001', relationship: '母', link_status: '1', linked_at: '2025-06-10T10:00:00', ended_at: null, contact_order: 2,
    } as never);
    db.chatMembers.push({ chat_room_id: 3, account_id: 50, joined_at: '2025-06-10T10:00:00', left_at: null });
    undo.push(() => {
      db.accounts.splice(db.accounts.findIndex((a) => a.account_id === 50), 1);
      db.guardians.splice(db.guardians.findIndex((g) => g.guardian_id === 'G050'), 1);
      db.guardianChildren.splice(db.guardianChildren.findIndex((g) => g.guardian_id === 'G050'), 1);
      db.chatMembers.splice(db.chatMembers.findIndex((m) => m.account_id === 50 && m.chat_room_id === 3), 1);
      db.chatReads.splice(0, db.chatReads.length, ...db.chatReads.filter((r) => r.account_id !== 50 && !(r.chat_message_id === 3 && [6, 7].includes(r.account_id))));
    });
    let v = await api.unreadFamilies(teacher, 3);
    expect(v.family_total).toBe(4);
    expect(v.unread_count).toBe(4);
    const c001 = v.families.find((f) => f.child_id === 'C001')!;
    expect(c001.guardians.map((g) => g.guardian_name)).toEqual(['西田 拓也', '西田 母']);
    expect(c001.guardians[1].phone_number2).toBe('03-1111-2222');
    // 母だけが読んでも、西田 太郎の家庭は届いている
    db.chatReads.push({ chat_message_id: 3, account_id: 50, read_at: '2026-12-01T10:00:00' });
    v = await api.unreadFamilies(teacher, 3);
    expect(v).toMatchObject({ family_total: 4, unread_count: 3 });
    expect(idsOf(v)).toBe('C002,C005,C004');
    db.chatReads.push({ chat_message_id: 3, account_id: 7, read_at: '2026-12-01T10:00:00' });
    expect(idsOf(await api.unreadFamilies(admin, 3))).toBe('C005,C004');
  });

  it('一般は自クラスの家庭だけ。ほかのクラスの家庭があれば other_class。管理者は全家庭', async () => {
    // 園全体（チャンネル 1）に、ひまわり組の家庭（井上 空 C013）を加える。デモデータの C013 には保護者がいない
    expect(await api.unreadFamilies(teacher, 1)).toMatchObject({ family_total: 4, unread_count: 4, other_class: false });
    db.accounts.push({
      account_id: 60, email: 'inoue@example.jp', password_hash: 'pass1234', role: '3', status: '1',
      is_temp_password: false, temp_password_expires_at: null, failed_login_count: 0, locked_until: null,
      terms_version: db.CURRENT_TERMS_VERSION, terms_agreed_at: '2025-06-10T10:00:00',
      created_at: '2025-06-10T10:00:00', updated_at: '2025-06-10T10:00:00',
    } as never);
    db.guardians.push({
      guardian_id: 'G060', account_id: 60, guardian_name: '井上 父', phone_number1: '090-6000-0000', phone_number2: null,
      created_at: '2025-06-10T10:00:00', updated_at: '2025-06-10T10:00:00',
    } as never);
    db.guardianChildren.push({
      guardian_id: 'G060', child_id: 'C013', relationship: '父', link_status: '1', linked_at: '2025-06-10T10:00:00', ended_at: null, contact_order: 1,
    } as never);
    db.chatMembers.push({ chat_room_id: 1, account_id: 60, joined_at: '2025-06-10T10:00:00', left_at: null });
    undo.push(() => {
      db.accounts.splice(db.accounts.findIndex((a) => a.account_id === 60), 1);
      db.guardians.splice(db.guardians.findIndex((g) => g.guardian_id === 'G060'), 1);
      db.guardianChildren.splice(db.guardianChildren.findIndex((g) => g.guardian_id === 'G060'), 1);
      db.chatMembers.splice(db.chatMembers.findIndex((m) => m.account_id === 60 && m.chat_room_id === 1), 1);
    });
    const own = await api.unreadFamilies(teacher, 1);
    expect(own).toMatchObject({ family_total: 4, unread_count: 4, other_class: true });
    expect(own.families.some((f) => f.child_id === 'C013')).toBe(false);
    const all = await api.unreadFamilies(admin, 1);
    expect(all).toMatchObject({ family_total: 5, unread_count: 5, other_class: false });
    expect(all.families.some((f) => f.child_id === 'C013')).toBe(true);
  });

  it('保護者が送ったメッセージと職員だけのチャンネルは、文言つきで断る', async () => {
    for (const id of [5, 8]) {
      await expect(api.unreadFamilies(teacher, id)).rejects.toThrow(MSG.unreadFamiliesNotStaffMessage);
    }
  });

  it('保護者は断る。そのチャンネルを読めない職員は断る。無いメッセージは見つからない', async () => {
    await expect(api.unreadFamilies(nishida, 3)).rejects.toThrow('職員のみが行えます');
    await expect(api.unreadFamilies(hima, 3)).rejects.toThrow('このチャンネルを参照する権限がありません');
    await expect(api.unreadFamilies(teacher, 99999)).rejects.toThrow('メッセージが見つかりません');
  });
});
