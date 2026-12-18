/*
 * チャンネルの宛先の表示の材料（GET /api/chat/rooms の recipient）
 * （GitHub Issue #454、受け入れテスト 03-003・03-004）
 * 典拠：詳細設計書「チャット」(4-14 (1))・「本書で決めたこと」(10) D-27、図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目19・25
 *
 * ここで確かめる規則は、Go サーバ（server/api_chat_recipient.go）にも同じものがある。
 * server/api_chat_recipient_test.go が同じ観点を確かめている。片方だけを直すと食い違う。
 *
 * デモデータ：西田 拓也（アカウント 6・G001）の個人チャットはチャンネル 6（西田 太郎 C001）。さくら組のクラスグループはチャンネル 3、園全体はチャンネル 1。
 * 保護者がいる園児は C001・C002・C004・C005 の 4 家庭。mockDb の中身は同じファイルのテストどうしで使い回されるため、変えたものは終わりに戻す。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name: email, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', { staff_id: 'S003', class_id: 1 });
const admin = user(1, '1', 'nishida@hoiku.example.jp', { staff_id: 'S001' });
const nishida = user(6, '3', 'nishida.t@example.jp', { guardian_id: 'G001' });

const recipientsOf = async (viewer: SessionUser) =>
  new Map((await api.rooms(viewer)).map((v) => [v.room.chat_room_id, v.recipient]));
const undo: (() => void)[] = [];
afterEach(() => { while (undo.length) undo.pop()!(); });

describe('チャンネルの宛先（recipient）', () => {
  it('個人チャットは園児名・顔写真の有無・届く保護者の続柄', async () => {
    const r = (await recipientsOf(teacher)).get(6);
    expect(r).toMatchObject({ kind: 'child', child_id: 'C001', child_name: '西田 太郎', has_face_photo: false });
    expect(r && r.kind === 'child' ? r.relationships.length : 0).toBeGreaterThan(0);
  });

  it('保護者が未登録の園児の個人チャットは、続柄が空', async () => {
    const links = db.guardianChildren.filter((g) => g.child_id === 'C001');
    const saved = links.map((g) => g.link_status);
    links.forEach((g) => { g.link_status = '2'; });
    undo.push(() => links.forEach((g, i) => { g.link_status = saved[i]; }));
    const r = (await recipientsOf(teacher)).get(6);
    expect(r && r.kind === 'child' ? r.relationships : null).toEqual([]);
  });

  it('クラスグループは、そのクラスの家庭の数（有効な紐づけの保護者がいる在籍園児）と、登録していない家庭の数', async () => {
    const r = (await recipientsOf(teacher)).get(3);
    const total = db.children.filter((c) => !c.is_deleted && c.enrollment_status === '1'
      && db.classChildren.some((cc) => cc.class_id === 1 && cc.child_id === c.child_id)).length;
    expect(r).toEqual({ kind: 'class', class_name: 'さくら組', family_count: 4, unregistered_count: total - 4 });
  });

  it('紐づけを終えた園児の家庭は数えない', async () => {
    const links = db.guardianChildren.filter((g) => g.child_id === 'C001');
    const saved = links.map((g) => g.link_status);
    links.forEach((g) => { g.link_status = '2'; });
    undo.push(() => links.forEach((g, i) => { g.link_status = saved[i]; }));
    const r = (await recipientsOf(teacher)).get(3);
    expect(r && r.kind === 'class' ? r.family_count : null).toBe(3);
  });

  it('園チャットは、園全体の家庭の数', async () => {
    const r = (await recipientsOf(admin)).get(1);
    expect(r).toMatchObject({ kind: 'all', family_count: 4 });
  });

  it('保護者が参加しないチャンネル（職員・目的別グループ）と、保護者の応答には付けない', async () => {
    const staff = await recipientsOf(admin);
    expect(staff.get(2)).toBeUndefined();
    expect(staff.get(5)).toBeUndefined();
    for (const [, r] of await recipientsOf(nishida)) expect(r).toBeUndefined();
  });
});
