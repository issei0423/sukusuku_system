/*
 * 取り消し・削除の確認と「対応の記録がない取り消し」の一覧、掲載の知らせの種類（GitHub Issue #454、受け入れテスト 03-028・03-030・03-038）
 * 典拠：図/画面詳細図「共通のダイアログと部品」(1-3) (4) 項目1・2、同「誤送信対応記録画面（管理者）」(4-4) 項目9、
 *      同「チャット画面（保護者・スマートフォン）」(4-2) 項目19、詳細設計書「チャット」(4-14 (7))
 *
 * ここで確かめる規則は、Go サーバ（server/api_chat.go）にも同じものがある。
 * server/api_chat_cancel_notice_test.go が同じ観点を確かめている。片方だけを直すと食い違う。
 * デモデータ：さくら組（チャンネル 3）の保護者はアカウント 6（西田・C001）・7（遠藤・C002）・9（村田・C004）・10（久保田・C005）。
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { now } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name: email, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', 'nishida@hoiku.example.jp', { staff_id: 'S001' });
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', { staff_id: 'S003', class_id: 1 });
const nishida = user(6, '3', 'nishida.t@example.jp', { guardian_id: 'G001' });

let seq = 95000;
const addRead = (messageId: number, accountId: number, at: string = now()) =>
  db.chatReads.push({ chat_read_id: ++seq, chat_message_id: messageId, account_id: accountId, read_at: at });
const rowOf = async (id: number) => (await api.retractedWithoutRecord(admin)).find((r) => r.chat_message_id === id);

describe('「対応の記録がない取り消し」の行（受け入れテスト 03-030）', () => {
  it('種類は「チャット」（1）で、削除した時刻までに読んだ家庭と人数を載せる', async () => {
    const sent = await api.send(teacher, 3, '（誤送信）受入テスト 一覧の行');
    addRead(sent.chat_message_id, 6);
    addRead(sent.chat_message_id, 7);
    await api.retract(teacher, sent.chat_message_id);
    const row = await rowOf(sent.chat_message_id);
    expect(row?.target_type).toBe('1');
    expect([row?.read_family_count, row?.read_guardian_count]).toEqual([2, 2]);
  });

  it('取り消したあとに読まれた分は数えない。だれも読んでいなければ 0', async () => {
    const sent = await api.send(teacher, 3, '（誤送信）読まれる前に取り消し');
    await api.retract(teacher, sent.chat_message_id);
    addRead(sent.chat_message_id, 9, '2099-01-01T00:00:00');
    const row = await rowOf(sent.chat_message_id);
    expect([row?.read_family_count, row?.read_guardian_count]).toEqual([0, 0]);
  });
});

describe('掲載の知らせに、配布物の種類を添える（受け入れテスト 03-038）', () => {
  it('職員にも保護者にも添える。手入力のメッセージ・取り消した知らせには添えない', async () => {
    const h = await api.postHandout(admin, {
      handout_type: '2', title: '受入テスト 知らせの種類', target_month: '2026-12', class_id: null,
      file_name: 'a.pdf', file_type: 'application/pdf', file_size: 1000,
    });
    for (const viewer of [admin, nishida]) {
      const list = await api.messages(viewer, 1);
      const notice = list.find((m) => m.source_type === '4' && m.source_id === h.handout_id);
      expect(notice?.handout_type).toBe('2');
      expect(list.filter((m) => m.source_type === '1').every((m) => m.handout_type === undefined)).toBe(true);
    }
    await api.withdrawHandout(admin, h.handout_id);
    const after = (await api.messages(admin, 1)).find((m) => m.source_type === '4' && m.source_id === h.handout_id);
    expect(after?.is_deleted).toBe(true);
    expect(after?.handout_type).toBeUndefined();
  });
});
