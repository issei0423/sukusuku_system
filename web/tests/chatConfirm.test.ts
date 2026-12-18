/*
 * チャットの「確認しました」と、保護者の応答に入れない項目（GitHub Issue #454。受け入れテスト 03-017・03-018・03-019・03-023）
 * 典拠：基本設計書「確認しました」(4-7)・「メッセージの編集」(4-7)・「既読確認」(4-7)
 *      詳細設計書「チャットの「確認しました」と引用」(3-8)・「チャット」(4-14 (2)・(5))
 *
 * ここで確かめる規則は、Go サーバ（server/api_chat_confirm.go）にも同じものがある。
 * server/api_chat_confirm_test.go が同じ観点を確かめている。片方だけを直すと食い違う。
 *
 * デモデータ：チャンネル 6 は西田 太郎の個人チャット（さくら組）。保護者は 6、担任は 3（鈴木）、管理者は 1・2、ひまわり組の担任は 5
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name: email, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', 'nishida@hoiku.example.jp', { staff_id: 'S001' });
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', { staff_id: 'S003', class_id: 1 });
const kubota = user(5, '2', 'kubota@hoiku.example.jp', { staff_id: 'S005', class_id: 2 });
const nishida = user(6, '3', 'nishida.t@example.jp', { guardian_id: 'G001' });

const ROOM = 6;
const messageOf = async (viewer: SessionUser, id: number) => (await api.messages(viewer, ROOM)).find((m) => m.chat_message_id === id)!;
const post = async (body: string) => (await api.send(nishida, ROOM, body)).chat_message_id;
const logCount = (id: number) => db.operationLogs.filter((l) => l.target_table === 't_chat_message'
  && l.target_id === id && (l.after_value ?? '').includes('確認しました')).length;

describe('担任が保護者のメッセージに「確認しました」を付ける', () => {
  it('職員の画面には時刻と押した職員の名前、保護者の画面には時刻だけ。保護者の応答に既読の人数を入れない', async () => {
    const id = await post('あしたはお休みします');
    expect((await messageOf(teacher, id)).confirmed_at).toBeNull();

    const sent = await api.confirmMessage(teacher, id);
    expect(sent.confirmed_at).toBeTruthy();
    expect(sent.confirmed_staff_name).toBe('鈴木 浩之');

    const staffSide = await messageOf(teacher, id);
    expect(staffSide.confirmed_at).toBeTruthy();
    expect(staffSide.confirmed_staff_name).toBe('鈴木 浩之');
    expect(staffSide.read_count).toBe(0); // 職員の応答には 0 でも入る

    const guardianSide = await messageOf(nishida, id);
    expect(guardianSide.confirmed_at).toBe(staffSide.confirmed_at);
    expect(Object.keys(guardianSide)).not.toContain('confirmed_staff_name');
    expect(Object.keys(guardianSide)).not.toContain('confirmed_staff_id');
    expect(Object.keys(guardianSide)).not.toContain('read_count');
    expect(Object.keys(guardianSide)).not.toContain('guardian_read_count');
    expect(Object.keys(guardianSide)).not.toContain('guardian_total');
    expect(logCount(id)).toBe(1);
  });

  it('二重に押しても 200 のまま、最初に押した職員と時刻のまま。操作ログも増えない', async () => {
    const id = await post('ありがとうございます');
    await api.confirmMessage(teacher, id);
    const first = (await messageOf(teacher, id)).confirmed_at;
    const again = await api.confirmMessage(admin, id);
    expect(again.confirmed_staff_name).toBe('鈴木 浩之');
    expect(again.confirmed_at).toBe(first);
    expect(logCount(id)).toBe(1);
  });

  it('保護者が編集しても確認は残る。保護者が取り消すと、確認の列は残るがどの画面にも出さない', async () => {
    const id = await post('熱は下がりました');
    await api.confirmMessage(teacher, id);
    await api.edit(nishida, id, '熱は下がりました。登園します');
    const edited = await messageOf(nishida, id);
    expect(edited.edited_at).toBeTruthy();
    expect(edited.confirmed_at).toBeTruthy();

    await api.retract(nishida, id);
    for (const viewer of [nishida, teacher]) {
      const m = await messageOf(viewer, id);
      expect(m.confirmed_at).toBeNull();
      expect(Object.keys(m)).not.toContain('confirmed_staff_name');
    }
    expect(db.chatMessages.find((m) => m.chat_message_id === id)?.confirmed_at).toBeTruthy();
  });
});

describe('「確認しました」を付けられない場合', () => {
  it('職員のメッセージ・取り消したメッセージ・ほかのクラスの担任・保護者・無いメッセージ', async () => {
    const id = await post('お迎えは18時です');
    const staffMsg = (await api.send(teacher, ROOM, '承知しました')).chat_message_id;
    await expect(api.confirmMessage(teacher, staffMsg)).rejects.toThrow('「確認しました」は保護者のメッセージにだけ付けられます。');
    await expect(api.confirmMessage(kubota, id)).rejects.toThrow('このチャンネルを参照する権限がありません');
    await expect(api.confirmMessage(nishida, id)).rejects.toThrow('このチャンネルを参照する権限がありません');
    await expect(api.confirmMessage(teacher, 99999)).rejects.toThrow('このチャンネルを参照する権限がありません');
    expect(db.chatMessages.find((m) => m.chat_message_id === id)?.confirmed_at ?? null).toBeNull();

    const retracted = await post('まちがえました');
    await api.retract(nishida, retracted);
    await expect(api.confirmMessage(teacher, retracted)).rejects.toThrow('このメッセージはすでに取り消されています');
  });

  it('担任でも管理者でもない（フリーの）職員は、読めても付けられない', async () => {
    const id = await post('お願いします');
    // 鈴木の担任の割り当てを外してフリーにする（個人チャットの参加者のままなので、読める）
    const kept = db.classStaff.filter((c) => c.staff_id === 'S003');
    for (const c of kept) db.classStaff.splice(db.classStaff.indexOf(c), 1);
    try {
      await expect(api.confirmMessage(teacher, id))
        .rejects.toThrow('このメッセージに「確認しました」を付けられません。担任か管理者にご依頼ください。');
      expect(db.chatMessages.find((m) => m.chat_message_id === id)?.confirmed_at ?? null).toBeNull();
    } finally {
      db.classStaff.push(...kept);
    }
  });
});
