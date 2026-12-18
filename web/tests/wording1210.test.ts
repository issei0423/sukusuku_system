/*
 * 2026-12-10 の受け入れテストで、設計の文と違っていた誤りの文（GitHub Issue #454・#311・#279）
 * 典拠：基本設計書「メッセージ一覧」(4-12)（園児マスター・メールアドレスの重複・配布物）、
 *      同「取込項目と書式」(4-4)（園児IDは任意。空欄なら、使われている番号の次を振る）、
 *      詳細設計書「本書で足す文言」(4-1 (6))（保護者だけの経路を職員が呼んだ・誤送信のとった対応が空）
 *
 * Go サーバ（server/api_wording_1210_test.go）と同じ観点を、モックに対して確かめる。片方だけを直すと食い違う。
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import type { ChildInput } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';
import type { ContactHomeInput } from '../src/api/shapes';
import { addDays, today } from '../src/api/util';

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

const base: ChildInput = {
  child_id: 'C901', child_name: '検査 一', child_name_kana: 'けんさ いち', birth_date: '2025-04-01',
  sex: '1', normal_temperature: null, photo_consent_level: '1', class_id: 1, allergies: [], medical_histories: [],
};
const head = '園児ID,氏名,氏名かな,生年月日,性別,クラス名,平熱\n';

describe('園児情報の必須の欠落は、項目によらず同じ文', () => {
  it.each([
    ['園児IDが空', { child_id: '' }],
    ['氏名が空', { child_name: ' ' }],
    ['よみが空', { child_name_kana: '' }],
    ['生年月日が空', { birth_date: '' }],
  ])('%s', async (_label, patch) => {
    await expect(api.saveChild(admin, { ...base, ...patch }, 'create')).rejects.toThrow('入力が必要な項目が未入力です。');
  });

  it('生年月日が明日なら「未来の日付」の文', async () => {
    await expect(api.saveChild(admin, { ...base, birth_date: addDays(today(), 1) }, 'create'))
      .rejects.toThrow('生年月日に未来の日付は指定できません。');
  });
});

describe('メールアドレスの重複は、職員のログインIDも新規登録も同じ文', () => {
  it('職員アカウントの発行', async () => {
    await expect(api.createStaffAccount(admin, { staff_id: 'S901', staff_name: '重複 確認', email: 'NISHIDA@hoiku.example.jp', role: '2', class_id: null }))
      .rejects.toThrow('このメールアドレスは既に登録されています。');
  });

  it('保護者の新規登録', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C008', 30);
    await expect(api.signUpGuardian({
      code, email: 'NISHIDA@hoiku.example.jp', password: 'signup-5678', guardian_name: '検査 太郎', relationship: '母',
      terms_agreed: true, terms_version: db.CURRENT_TERMS_VERSION, phone_number1: '090-0000-0000',
    })).rejects.toThrow('このメールアドレスは既に登録されています。');
  });
});

describe('園児の CSV：空の園児IDには、使われている番号の次を振る。クラス名・性別の文', () => {
  it('空欄の行に C の番号の次を振り、同じ取込の中で重ならない', () => {
    const top = Math.max(...db.children.map((c) => Number(/^C(\d+)$/.exec(c.child_id)?.[1] ?? 0)));
    const { rows } = api.parseChildCsv(head
      + ',空欄 一,くうらん いち,2025-01-31,9,もも組,\n'
      + 'U9001,空欄 二,くうらん に,2025-01-31,1,さくら組,\n'
      + ',空欄 三,くうらん さん,2025-01-31,2,ひまわり組,');
    expect(rows.map((r) => r.error)).toEqual([null, null, null]);
    expect(rows[0].values[0]).toBe(`C${String(top + 1).padStart(3, '0')}`);
    expect(rows[2].values[0]).toBe(`C${String(top + 2).padStart(3, '0')}`);
  });

  it('ファイルに書かれた C の番号のほうが大きければ、その次を振る', () => {
    const { rows } = api.parseChildCsv(head
      + ',空欄 一,くうらん いち,2025-01-31,9,もも組,\n'
      + 'C700,空欄 二,くうらん に,2025-01-31,1,さくら組,');
    expect(rows[0].values[0]).toBe('C701');
    expect(rows.map((r) => r.error)).toEqual([null, null]);
  });

  it('クラス名・性別・未来の生年月日の文', () => {
    const { rows } = api.parseChildCsv(head
      + 'U9002,組なし,くみなし,2025-01-31,2,そら組,\n'
      + 'U9003,性別なし,せいべつなし,2025-01-31,,さくら組,\n'
      + 'U9004,性別へん,せいべつへん,2025-01-31,ふめい,さくら組,\n'
      + 'U9005,未来,みらい,2999-01-01,1,さくら組,');
    expect(rows[0].error).toBe('クラス名が登録されていません。該当する行を確認してください。');
    expect(rows[1].error).toBe('性別が空欄です。「男」「女」「未回答」のいずれかを入れてください。');
    expect(rows[2].error).toContain('性別は');
    expect(rows[3].error).toBe('生年月日に未来の日付は指定できません。');
  });

  it('生年月日は 2024/06/01 の書き方も受ける。実在しない日付は形式の誤り', () => {
    const { rows } = api.parseChildCsv(head
      + 'U9101,斜線 一,しゃせん いち,2024/06/01,1,さくら組,\n'
      + 'U9102,斜線 二,しゃせん に,2024/13/01,1,さくら組,');
    expect(rows[0].error).toBeNull();
    expect(rows[0].values[3]).toBe('2024-06-01');
    expect(rows[1].error).toContain('生年月日の形式が正しくありません。');
  });

  it('空欄の行も取り込め、振った番号で登録される', async () => {
    const top = Math.max(...db.children.map((c) => Number(/^C(\d+)$/.exec(c.child_id)?.[1] ?? 0)));
    const text = head + ',空欄 一,くうらん いち,2025-01-31,9,もも組,';
    const { rows } = api.parseChildCsv(text);
    await api.importChildCsv(admin, rows, text);
    expect(db.children.some((c) => c.child_id === `C${String(top + 1).padStart(3, '0')}` && c.child_name === '空欄 一')).toBe(true);
  });
});

describe('職員が保護者だけの経路を呼んだ', () => {
  it('家庭からの保存は「保護者のみが行えます」', async () => {
    await expect(api.saveHome(teacher, 'C001', { updated_at: null } as ContactHomeInput)).rejects.toThrow('保護者のみが行えます');
    await expect(api.saveHome(admin, 'C001', { updated_at: null } as ContactHomeInput)).rejects.toThrow('保護者のみが行えます');
  });
});

describe('職員が保護者ホームの要約を呼んだ', () => {
  it('「保護者のみが行えます」', async () => {
    await expect(api.guardianHome(teacher)).rejects.toThrow('保護者のみが行えます');
  });
});

describe('チャット・配布物・誤送信の誤りの文は、句点で終わる', () => {
  it('本文が長すぎる', async () => {
    await expect(api.send(teacher, 6, 'あ'.repeat(1001))).rejects.toThrow('本文は1,000文字以内で入力してください。');
  });

  it('誤送信のとった対応が空', async () => {
    await expect(api.addMisdeliveryRecord(admin, { chat_message_id: 1, occurred_at: '2026-12-10T09:00:00', was_read: false, response: ' ' }))
      .rejects.toThrow('とった対応を入力してください。');
  });

  it('配布物の形式・大きさ', async () => {
    const input = { handout_type: '2', title: '形式', target_month: today().slice(0, 7), class_id: null as number | null,
      file_name: 'a.docx', file_type: 'application/msword', file_size: 1000 };
    await expect(api.postHandout(admin, input)).rejects.toThrow('掲載できるのは PDF・JPEG・PNG のファイルです。');
    await expect(api.postHandout(admin, { ...input, file_name: 'a.pdf', file_type: 'application/pdf', file_size: 10_485_761 }))
      .rejects.toThrow('ファイルは10MB までです。');
  });
});
