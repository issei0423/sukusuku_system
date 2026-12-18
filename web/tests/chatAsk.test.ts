/*
 * チャットの「この連絡について園にたずねる」（閲覧のみの場から）：たずねられる個人チャット（ask_rooms）と、お知らせの引用
 * （GitHub Issue #454、受け入れテスト 03-014・03-015）
 * 典拠：基本設計書「園にたずねる（閲覧のみの場から）」(4-7)、詳細設計書「チャット」(4-14 (1)・(2)・(3))、
 *      同「チャットの「確認しました」と引用」(3-8)、同「本書で決めたこと」(10) D-36、同「本書で足す文言」(4-1 (6))
 *
 * ここで確かめる規則は、Go サーバ（server/api_chat_quote.go）にも同じものがある。
 * server/api_chat_quote_test.go が同じ観点を確かめている。片方だけを直すと食い違う。
 *
 * デモデータ：さくら組（チャンネル 3）は担任の鈴木（アカウント 3）が送った ID 3 のお知らせがある。園全体はチャンネル 1（管理者が送った ID 1）。
 * 西田 拓也（アカウント 6・G001）の個人チャットはチャンネル 6（西田 太郎 C001）。きょうだいの場合は、G001 に遠藤 花子（C002・さくら組・2025-03-12 生まれ）と
 * 井上 空（C013・ひまわり組・2024-05-14 生まれ）を足す。
 * mockDb の中身は同じファイルのテストどうしで使い回されるため、足したものは、そのテストの終わりに戻す。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { MSG } from '../src/messages';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name: email, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', { staff_id: 'S003', class_id: 1 });
const nishida = user(6, '3', 'nishida.t@example.jp', { guardian_id: 'G001' });

const askRoomsIn = async (viewer: SessionUser, roomId: number) =>
  (await api.rooms(viewer)).find((r) => r.room.chat_room_id === roomId)?.ask_rooms;
const messagesOf = async (viewer: SessionUser, roomId: number) =>
  new Map((await api.messages(viewer, roomId)).map((m) => [m.chat_message_id, m]));
const personalRoomOf = (childId: string) => db.chatRooms.find((r) => r.room_type === '4' && r.child_id === childId)!.chat_room_id;
/** 引用つきで送って、状態（ok か誤りの文言）と作ったメッセージを返す */
async function sendQuoted(viewer: SessionUser, room: number, quoteId: number, text: string) {
  try {
    const m = await api.send(viewer, room, text, undefined, { quote_message_id: quoteId });
    return { ok: true as const, id: (m as { chat_message_id: number }).chat_message_id };
  } catch (e) {
    return { ok: false as const, message: (e as Error).message };
  }
}

/** G001 に、もう1人の園児を有効な紐づけで足し、その個人チャットへ参加させる。戻す手順を積む */
const undo: (() => void)[] = [];
function linkSibling(childId: string): number {
  const room = personalRoomOf(childId);
  db.guardianChildren.push({ guardian_id: 'G001', child_id: childId, relationship: '父', link_status: '1', linked_at: '2026-04-01T09:00:00', ended_at: null });
  db.chatMembers.push({ chat_room_id: room, account_id: 6, joined_at: '2026-04-01T09:00:00', left_at: null });
  undo.push(() => {
    db.guardianChildren.splice(db.guardianChildren.findIndex((g) => g.guardian_id === 'G001' && g.child_id === childId), 1);
    db.chatMembers.splice(db.chatMembers.findIndex((m) => m.chat_room_id === room && m.account_id === 6), 1);
  });
  return room;
}
afterEach(() => { while (undo.length) undo.pop()!(); });

describe('ask_rooms（たずねられる個人チャット）', () => {
  it('園チャットもクラスグループも、紐づけが有効な自児の個人チャットが1つ', async () => {
    for (const room of [1, 3]) {
      expect(await askRoomsIn(nishida, room)).toEqual([{ chat_room_id: 6, child_id: 'C001', child_name: '西田 太郎' }]);
    }
  });

  it('個人チャットと、職員には返さない', async () => {
    expect(await askRoomsIn(nishida, 6)).toBeUndefined();
    for (const room of [1, 3, 6]) expect(await askRoomsIn(teacher, room)).toBeUndefined();
  });

  it('きょうだいは年上の子から並ぶ。クラスグループはそのクラスの子だけ', async () => {
    linkSibling('C002'); // さくら組
    linkSibling('C013'); // ひまわり組。いちばん年上
    expect((await askRoomsIn(nishida, 1))?.map((x) => x.child_id)).toEqual(['C013', 'C002', 'C001']);
    expect((await askRoomsIn(nishida, 3))?.map((x) => x.child_id)).toEqual(['C002', 'C001']);
  });

  it('猶予中だけの紐づけと、外れた個人チャットは入れない', async () => {
    const link = db.guardianChildren.find((g) => g.guardian_id === 'G001' && g.child_id === 'C001')!;
    link.link_status = '3';
    expect(await askRoomsIn(nishida, 1)).toBeUndefined();
    link.link_status = '1';
    const member = db.chatMembers.find((m) => m.chat_room_id === 6 && m.account_id === 6)!;
    member.left_at = '2026-09-01T00:00:00';
    expect(await askRoomsIn(nishida, 1)).toBeUndefined();
    member.left_at = null;
  });
});

describe('お知らせの引用', () => {
  it('お知らせを引用して送れる。冒頭・チャンネル名は保護者にも職員にも返り、元のチャンネルも返る', async () => {
    const sent = await sendQuoted(nishida, 6, 3, '受入テスト 持ち物は何ですか');
    expect(sent.ok).toBe(true);
    const id = (sent as { id: number }).id;
    for (const viewer of [nishida, teacher]) {
      const m = (await messagesOf(viewer, 6)).get(id)!;
      expect(m.quote_message_id).toBe(3);
      expect(m.quote_excerpt).toBe('9時に園庭でお願いします。');
      expect(m.quote_room_name).toBe('さくら組');
      expect(m.quote_room_id).toBe(3);
      expect(m.quote_deleted).toBeFalsy();
    }
    // 保護者が個人チャットへ送ったので未対応に戻る（既存の規則）
    expect(db.chatRooms.find((r) => r.chat_room_id === 6)!.thread_status).toBe('1');
    // 引用を持たないメッセージには、引用の項目が無い
    const plain = (await messagesOf(nishida, 6)).get(4)!;
    expect(plain.quote_message_id ?? null).toBeNull();
    expect(plain.quote_excerpt).toBeUndefined();
  });

  it('冒頭は先頭の40文字まで', async () => {
    const original = db.chatMessages.find((m) => m.chat_message_id === 1)!.body;
    db.chatMessages.find((m) => m.chat_message_id === 1)!.body = 'あ'.repeat(39) + 'いうえお';
    const sent = await sendQuoted(nishida, 6, 1, '受入テスト 長い引用');
    const m = (await messagesOf(nishida, 6)).get((sent as { id: number }).id)!;
    expect(m.quote_excerpt).toBe('あ'.repeat(39) + 'い');
    db.chatMessages.find((x) => x.chat_message_id === 1)!.body = original;
  });

  it('引用できないもの（個人チャット・参加していないチャンネル・職員チャット・無いメッセージ）は誤り', async () => {
    const himawari = Math.max(...db.chatMessages.map((m) => m.chat_message_id)) + 1;
    db.chatMessages.push({
      chat_message_id: himawari, chat_room_id: 4, sender_account_id: 5, body: 'ひまわり組のお知らせ', source_type: '1', source_id: null,
      sent_at: '2026-09-01T10:00:00', edited_at: null, is_deleted: false, deleted_at: null, deleted_account_id: null,
    });
    for (const id of [4, 7, himawari, 8, 99999, 0]) {
      const r = await sendQuoted(nishida, 6, id, '受入テスト 引用できない');
      expect(r, `ID ${id}`).toEqual({ ok: false, message: MSG.quoteUnreadable });
    }
    expect(db.chatMessages.some((m) => m.body === '受入テスト 引用できない')).toBe(false);
    db.chatMessages.splice(db.chatMessages.findIndex((m) => m.chat_message_id === himawari), 1);
  });

  it('送り先が、そのチャンネルの ask_rooms に入っていなければ誤り', async () => {
    const himawariKid = linkSibling('C013');
    expect(await sendQuoted(nishida, himawariKid, 3, '受入テスト 別の子')).toEqual({ ok: false, message: MSG.quoteUnreadable });
    expect((await sendQuoted(nishida, himawariKid, 1, '受入テスト 園全体')).ok).toBe(true);
  });

  it('引用を付けられるのは、保護者が個人チャットへ送るときだけ', async () => {
    expect(await sendQuoted(teacher, 6, 3, '受入テスト 職員の引用')).toEqual({ ok: false, message: MSG.badRequest });
    // 閲覧のみの場へは、保護者は投稿できない
    expect((await sendQuoted(nishida, 3, 3, '受入テスト 保護者がクラスへ')).ok).toBe(false);
  });

  it('元を読めない職員には、冒頭とチャンネルを返さない', async () => {
    const sent = await sendQuoted(nishida, 6, 3, '受入テスト 外れた職員');
    const id = (sent as { id: number }).id;
    // 鈴木が、お知らせより前に、さくら組のクラスグループから外れていた
    const member = db.chatMembers.find((m) => m.chat_room_id === 3 && m.account_id === 3)!;
    member.left_at = '2026-09-01T00:00:00';
    const m = (await messagesOf(teacher, 6)).get(id)!;
    expect(m.quote_message_id).toBe(3);
    expect([m.quote_excerpt, m.quote_room_name, m.quote_room_id, m.quote_deleted]).toEqual([undefined, undefined, undefined, undefined]);
    member.left_at = null;
  });

  it('引用した元が取り消されたら、取り消されたメッセージの表示にし、冒頭を返さない。新しい引用は誤り', async () => {
    const sent = await sendQuoted(nishida, 6, 3, '受入テスト 取り消す前の引用');
    const id = (sent as { id: number }).id;
    await api.retract(teacher, 3);
    for (const viewer of [nishida, teacher]) {
      const m = (await messagesOf(viewer, 6)).get(id)!;
      expect(m.quote_message_id).toBe(3);
      expect(m.quote_deleted).toBe(true);
      expect(m.quote_excerpt).toBeUndefined();
    }
    expect(await sendQuoted(nishida, 6, 3, '受入テスト 取り消したあとの引用')).toEqual({ ok: false, message: MSG.quoteRetracted });
    expect(db.chatMessages.some((m) => m.body === '受入テスト 取り消したあとの引用')).toBe(false);
  });

  it('編集しても引用は変わらない', async () => {
    const sent = await sendQuoted(nishida, 6, 1, '受入テスト 編集前');
    const id = (sent as { id: number }).id;
    await api.edit(nishida, id, '受入テスト 編集後');
    const m = (await messagesOf(nishida, 6)).get(id)!;
    expect([m.body, m.quote_message_id]).toEqual(['受入テスト 編集後', 1]);
  });
});
