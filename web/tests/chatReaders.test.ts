/*
 * チャットの「保護者の既読 n／m 名」・いま読んでいる家庭（chatReaders）・反応した家庭（reacted_families）（GitHub Issue #454、受け入れテスト 03-013・03-022）
 * 典拠：基本設計書「既読確認」(4-7)、詳細設計書「チャット」(4-14 (2)・(7))、図/画面詳細図「チャット画面（職員）」(4-1) 項目4
 *      ナレッジ/決定事項.md 2026-12-11
 *
 * ここで確かめる規則は、Go サーバ（server/api_chat_readers.go）にも同じものがある。
 * server/api_chat_readers_test.go が同じ観点を確かめている。片方だけを直すと食い違う。
 *
 * デモデータ：さくら組（チャンネル 3）の保護者はアカウント 6（西田・C001）・7（遠藤・C002）・9（村田・C004）・10（久保田・C005）。
 * ID 3 は担任（鈴木）が送ったお知らせ。園全体はチャンネル 1。
 * mockDb の中身は同じファイルのテストどうしで使い回されるため、順に読むと前のテストの書き込みが残る（件数は始めの値からの増減で見る）。
 */
import { describe, it, expect, vi } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { now } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name: email, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', 'nishida@hoiku.example.jp', { staff_id: 'S001' });
const endo = user(2, '1', 'endo@hoiku.example.jp', { staff_id: 'S002' });
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', { staff_id: 'S003', class_id: 1 });
const kubota = user(5, '2', 'kubota@hoiku.example.jp', { staff_id: 'S005', class_id: 2 });
const nishida = user(6, '3', 'nishida.t@example.jp', { guardian_id: 'G001' });
const murata = user(9, '3', 'murata.s@example.jp', { guardian_id: 'G004' });
const kubotaG = user(10, '3', 'kubota.k@example.jp', { guardian_id: 'G005' });

const messagesOf = async (viewer: SessionUser, roomId: number) =>
  new Map((await api.messages(viewer, roomId)).map((m) => [m.chat_message_id, m]));
let seq = 90000;
const addRead = (messageId: number, accountId: number, at: string = now()) =>
  db.chatReads.push({ chat_read_id: ++seq, chat_message_id: messageId, account_id: accountId, read_at: at });

describe('保護者の既読 n／m 名（受け入れテスト 03-022）', () => {
  it('職員が送ったメッセージに、職員全員へ添える。職員の既読は数えない', async () => {
    for (const viewer of [teacher, endo]) {
      const m = (await messagesOf(viewer, 3)).get(3)!;
      expect([m.guardian_read_count, m.guardian_total]).toEqual([0, 4]);
    }
    await api.markRead(nishida, 3);
    const m = (await messagesOf(endo, 3)).get(3)!;
    expect([m.guardian_read_count, m.guardian_total]).toEqual([1, 4]);
  });

  it('保護者が送ったメッセージ・職員だけのチャンネルには付けない。保護者の応答にも入れない', async () => {
    const fromGuardian = (await messagesOf(teacher, 6)).get(5)!;
    expect(fromGuardian.guardian_total).toBeUndefined();
    expect((await messagesOf(endo, 2)).get(8)?.guardian_total).toBeUndefined();
    const seen = (await messagesOf(nishida, 3)).get(3)!;
    expect(seen.guardian_total).toBeUndefined();
    expect(seen.guardian_read_count).toBeUndefined();
  });

  it('停止した保護者は m に入れない。紐づけを戻すとまた数える', async () => {
    await api.endGuardianLink(admin, 'G005', 'C005');
    expect((await messagesOf(teacher, 3)).get(3)?.guardian_total).toBe(3);
    await api.restoreGuardianLink(admin, 'G005', 'C005');
    expect((await messagesOf(teacher, 3)).get(3)?.guardian_total).toBe(4);
  });
});

describe('いま読んでいる家庭（chatReaders。詳細設計書「チャット」(4-14 (7))）', () => {
  it('読んでいる家庭と保護者の人数を返す。職員の既読は数えない', async () => {
    const sent = await api.send(teacher, 3, 'C1 readers の確認');
    expect(await api.chatReaders(teacher, sent.chat_message_id)).toEqual({ family_count: 0, guardian_count: 0 });
    await api.markRead(nishida, 3);
    await api.markRead(murata, 3);
    // 職員が読んでも数えない
    await api.markRead(endo, 3);
    expect(await api.chatReaders(admin, sent.chat_message_id)).toEqual({ family_count: 2, guardian_count: 2 });
  });

  it('同じ家庭の父母が両方読んでも 1 家庭。保護者が参加する前のメッセージは、あとから参加した保護者を数えない', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C002', 14);
    const haha = await api.signUpGuardian({
      code, email: 'endo.haha2@example.jp', password: 'endo-5678', guardian_name: '遠藤 母', relationship: '母',
      terms_agreed: true, terms_version: db.CURRENT_TERMS_VERSION, phone_number1: '090-0000-0000',
    });
    vi.advanceTimersByTime(5_000);
    const sent = await api.send(teacher, 7, 'C1 父母が読む');
    addRead(sent.chat_message_id, 7);
    addRead(sent.chat_message_id, haha.account_id);
    expect(await api.chatReaders(teacher, sent.chat_message_id)).toEqual({ family_count: 1, guardian_count: 2 });
    const m = (await messagesOf(teacher, 7)).get(sent.chat_message_id)!;
    expect([m.guardian_read_count, m.guardian_total]).toEqual([2, 2]);
    // 母が参加する前の ID 7 は母には読めない
    addRead(7, 7);
    const old = (await messagesOf(teacher, 7)).get(7)!;
    expect([old.guardian_read_count, old.guardian_total]).toEqual([1, 1]);
    expect(await api.chatReaders(teacher, 7)).toEqual({ family_count: 1, guardian_count: 1 });
  });

  it('取り消したメッセージは、取り消した時刻までの既読で数える', async () => {
    const sent = await api.send(teacher, 3, 'C1 取り消すお知らせ');
    addRead(sent.chat_message_id, 6);
    await api.retract(teacher, sent.chat_message_id);
    addRead(sent.chat_message_id, 9, '2099-01-01T00:00:00');
    expect(await api.chatReaders(admin, sent.chat_message_id)).toEqual({ family_count: 1, guardian_count: 1 });
  });

  it('保護者の参加しないチャンネルは 0', async () => {
    expect(await api.chatReaders(admin, 8)).toEqual({ family_count: 0, guardian_count: 0 });
  });

  it('保護者は 403。職員でもそのチャンネルを読めなければ拒む。メッセージが無ければ見つからない', async () => {
    await expect(api.chatReaders(nishida, 3)).rejects.toThrow('職員のみが行えます');
    await expect(api.chatReaders(kubota, 3)).rejects.toThrow('このチャンネルを参照する権限がありません');
    await expect(api.chatReaders(teacher, 99999)).rejects.toThrow('メッセージが見つかりません');
  });
});

describe('反応した家庭（reacted_families。受け入れテスト 03-013）', () => {
  it('職員には園児名を返す。職員のリアクションは家庭に数えず、保護者には数だけ返す', async () => {
    await api.toggleReaction(nishida, 3, '1');
    await api.toggleReaction(nishida, 3, '2');
    await api.toggleReaction(murata, 3, '1');
    await api.toggleReaction(teacher, 3, '1');
    for (const viewer of [teacher, admin]) {
      const list = (await messagesOf(viewer, 3)).get(3)!.reactions!;
      const one = list.find((r) => r.reaction_type === '1')!;
      expect(one.count).toBe(3);
      expect(one.reacted_families).toEqual(['西田 太郎', '村田 美咲']);
      expect(list.find((r) => r.reaction_type === '2')!.reacted_families).toEqual(['西田 太郎']);
    }
    const seen = (await messagesOf(murata, 3)).get(3)!.reactions!;
    expect(seen.find((r) => r.reaction_type === '1')!.count).toBe(3);
    for (const r of seen) expect(r.reacted_families).toBeUndefined();
  });

  it('家庭は重複させない（父母が両方押しても 1 つ）', async () => {
    // 西田 太郎（C001）の家庭に、もう 1 人の保護者を加え、同じ「1」を付けさせる
    db.accounts.push({
      account_id: 50, email: 'nishida.m@example.jp', password_hash: 'pass1234', role: '3', status: '1',
      is_temp_password: false, temp_password_expires_at: null, failed_login_count: 0, locked_until: null,
      terms_version: db.CURRENT_TERMS_VERSION, terms_agreed_at: '2025-06-10T10:00:00',
      created_at: '2025-06-10T10:00:00', updated_at: '2025-06-10T10:00:00',
    } as never);
    db.guardians.push({
      guardian_id: 'G050', account_id: 50, guardian_name: '西田 母',
      created_at: '2025-06-10T10:00:00', updated_at: '2025-06-10T10:00:00',
    } as never);
    db.guardianChildren.push({
      guardian_id: 'G050', child_id: 'C001', relationship: '母', link_status: '1', linked_at: '2025-06-10T10:00:00', ended_at: null,
    } as never);
    db.chatReactions.push({ chat_reaction_id: ++seq, chat_message_id: 3, account_id: 50, reaction_type: '1' });
    const one = (await messagesOf(teacher, 3)).get(3)!.reactions!.find((r) => r.reaction_type === '1')!;
    expect(one.count).toBe(4);
    expect(one.reacted_families).toEqual(['西田 太郎', '村田 美咲']);
  });

  it('園全体でも、家庭をクラスで絞らない。職員だけのチャンネルは空の配列', async () => {
    await api.toggleReaction(nishida, 1, '3');
    await api.toggleReaction(kubotaG, 1, '3');
    const all = (await messagesOf(teacher, 1)).get(1)!.reactions!.find((r) => r.reaction_type === '3')!;
    expect(all.reacted_families).toEqual(['西田 太郎', '久保田 陸']);
    await api.toggleReaction(teacher, 8, '1');
    const staffOnly = (await messagesOf(teacher, 2)).get(8)!.reactions!.find((r) => r.reaction_type === '1')!;
    expect(staffOnly.reacted_families).toEqual([]);
  });
});
