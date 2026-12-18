/*
 * 保護者のメニューの「連絡先の変更」（モック。POST /api/guardian/contact にあたる api.updateContact）と、
 * 新規登録の緊急連絡先・利用規約とプライバシーポリシーの両方への同意
 * 典拠：詳細設計書「連絡先の変更」(4-15 (2))・「保護者のメニュー」(2-15 (3))、基本設計書「連絡先の変更」(4-3)・
 *      「保護者アカウントの自己登録」(4-3)・「入力項目の制約値」(4-12)・「メッセージ一覧」(4-12)、
 *      図/画面詳細図「連絡先の変更（保護者のメニュー）」(1-3 (8))・「新規登録画面（保護者）」(2-3) 項目12〜15
 *
 * Go の同じ観点は server/api_guardian_contact_test.go にある。mockDb は同じファイルのテストどうしで使い回されるため、
 * 書き換えたものは afterEach で戻す。
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { MSG } from '../src/messages';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: SessionUser['role'], extra: Partial<SessionUser>): SessionUser => ({
  account_id, email: `${account_id}@example.jp`, role, display_name: `アカウント${account_id}`,
  staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', { staff_id: 'S001' });
const teacher = user(3, '2', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const taro = user(6, '3', { guardian_id: 'G001' });

const guardian = (id: string) => db.guardians.find((g) => g.guardian_id === id)!;
const contactLogs = () => db.operationLogs.filter((l) => l.target_table === 'm_guardian');

let savedGuardians: typeof db.guardians;
let savedLogs: typeof db.operationLogs;
beforeEach(() => {
  savedGuardians = structuredClone(db.guardians);
  savedLogs = structuredClone(db.operationLogs);
});
afterEach(() => {
  db.guardians.splice(0, db.guardians.length, ...savedGuardians);
  db.operationLogs.splice(0, db.operationLogs.length, ...savedLogs);
});

describe('連絡先の変更：断る場合（4-15 (2)）', () => {
  it.each([
    ['職員（担任）', teacher],
    ['職員（管理者）', admin],
  ])('%s は保護者だけの操作を断られる', async (_name, who) => {
    await expect(api.updateContact(who, '090-1111-2222', '')).rejects.toThrow(MSG.guardianOnly);
    expect(guardian('G001').phone_number1).toBe('090-0000-0001');
    expect(contactLogs()).toHaveLength(0);
  });

  /** server/api_guardian_contact_test.go の TestGuardianContactValidation と同じ行 */
  it.each([
    ['連絡先1が空', '', '', MSG.phone1Missing],
    ['連絡先1が空白だけ', '   ', '', MSG.phone1Missing],
    ['連絡先1が21文字', '090-1234-5678-9012345', '', MSG.phoneShape],
    ['連絡先1に数字とハイフン以外', '090-abcd-5678', '', MSG.phoneShape],
    ['連絡先1に全角の数字', '０９０-1234-5678', '', MSG.phoneShape],
    ['連絡先2が21文字', '090-0000-0001', '090-1234-5678-9012345', MSG.phoneShape],
    ['連絡先2に数字とハイフン以外', '090-0000-0001', 'abc', MSG.phoneShape],
  ])('%s', async (_name, p1, p2, message) => {
    await expect(api.updateContact(taro, p1, p2)).rejects.toThrow(message);
    expect(guardian('G001').phone_number1).toBe('090-0000-0001');
    expect(guardian('G001').phone_number2).toBeNull();
    expect(contactLogs()).toHaveLength(0);
  });
});

describe('連絡先の変更：保存と操作ログ（4-15 (2)）', () => {
  it('20文字は保存でき、前後の空白は落とし、連絡先2が空なら null。変わった項目だけを操作ログ（7・2）へ残す', async () => {
    const g = await api.updateContact(taro, ' 090-1234-5678-901234 ', '');
    expect(g).toMatchObject({ guardian_id: 'G001', account_id: 6, phone_number1: '090-1234-5678-901234', phone_number2: null });
    expect(guardian('G001')).toMatchObject({ phone_number1: '090-1234-5678-901234', phone_number2: null });
    // 操作ログは新しいものが先頭
    expect(contactLogs()).toHaveLength(1);
    expect(contactLogs()[0]).toMatchObject({
      account_id: 6, function_type: '7', operation_type: '2', target_table: 'm_guardian', target_id: 6,
      before_value: '{"連絡先1":"090-0000-0001"}', after_value: '{"連絡先1":"090-1234-5678-901234"}',
    });

    // 連絡先2だけ変える（変更前は null）
    await api.updateContact(taro, '090-1234-5678-901234', '03-1111-2222');
    expect(contactLogs()).toHaveLength(2);
    expect(contactLogs()[0]).toMatchObject({ before_value: '{"連絡先2":null}', after_value: '{"連絡先2":"03-1111-2222"}' });

    // 変わらないときは残さない
    await api.updateContact(taro, '090-1234-5678-901234', '03-1111-2222');
    expect(contactLogs()).toHaveLength(2);
    // 自分の行だけ。ほかの保護者は変わらない
    expect(guardian('G002').phone_number1).toBe('090-0000-0002');
  });

  it('保存した連絡先は、保護者の利用者情報（GET /api/me にあたるセッションの再読み込み）に添えて返す。職員には添えない', async () => {
    const before = await api.reloadSession(6);
    expect(before.phone_number1).toBe('090-0000-0001');
    expect('phone_number2' in before).toBe(false);
    await api.updateContact(taro, '090-0000-0001', '03-0000-0000');
    expect((await api.reloadSession(6)).phone_number2).toBe('03-0000-0000');
    const staff = await api.reloadSession(3);
    expect('phone_number1' in staff).toBe(false);
  });
});

describe('新規登録の緊急連絡先（2-3 項目14・15）と、両方の同意（項目12・13）', () => {
  type SignUpInput = Parameters<typeof api.signUpGuardian>[0];
  const input = (code: string, overrides: Record<string, unknown> = {}): SignUpInput => {
    const base: Record<string, unknown> = {
      code, email: 'phone.test@example.jp', password: 'signup-5678', guardian_name: '検査 太郎', relationship: '母',
      terms_agreed: true, terms_version: db.CURRENT_TERMS_VERSION, phone_number1: '090-0000-0000', ...overrides,
    };
    for (const [k, v] of Object.entries(base)) if (v === undefined) delete base[k];
    return base as unknown as SignUpInput;
  };
  const accountOf = (email: string) => db.accounts.find((a) => a.email === email);
  let savedAccounts: typeof db.accounts;
  let savedCodes: typeof db.invitationCodes;
  beforeEach(() => {
    savedAccounts = structuredClone(db.accounts);
    savedCodes = structuredClone(db.invitationCodes);
  });
  afterEach(() => {
    db.accounts.splice(0, db.accounts.length, ...savedAccounts);
    db.invitationCodes.splice(0, db.invitationCodes.length, ...savedCodes);
  });

  it.each([
    ['連絡先1が無い', { phone_number1: undefined }, MSG.phone1Missing],
    ['連絡先1が空', { phone_number1: '' }, MSG.phone1Missing],
    ['連絡先1が21文字', { phone_number1: '090-1234-5678-9012345' }, MSG.phoneShape],
    ['連絡先1に数字とハイフン以外', { phone_number1: '090-abcd-5678' }, MSG.phoneShape],
    ['連絡先2が形の誤り', { phone_number2: 'abc' }, MSG.phoneShape],
  ])('%s なら登録せず、招待コードも使わない', async (_name, overrides, message) => {
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    await expect(api.signUpGuardian(input(code, overrides))).rejects.toThrow(message);
    expect(accountOf('phone.test@example.jp')).toBeUndefined();
    expect(db.invitationCodes.find((c) => c.code === code)?.status).toBe('1');
  });

  it('連絡先を保存して登録できる。連絡先2は任意（空なら null）', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    const u = await api.signUpGuardian(input(code, { phone_number1: '090-1234-5678-901234', phone_number2: ' 03-1111-2222 ' }));
    expect(guardian(u.guardian_id!)).toMatchObject({ phone_number1: '090-1234-5678-901234', phone_number2: '03-1111-2222' });
    expect(u.phone_number1).toBe('090-1234-5678-901234');

    const code2 = await api.issueOneInvitationCode(admin, 'C008', 30);
    const u2 = await api.signUpGuardian(input(code2, { email: 'phone.test2@example.jp' }));
    expect(guardian(u2.guardian_id!).phone_number2).toBeNull();
  });

  it('規約に同意しないときの文言は、利用規約とプライバシーポリシーの両方に触れる（基本設計書「メッセージ一覧」(4-12)）', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    await expect(api.signUpGuardian(input(code, { terms_agreed: false })))
      .rejects.toThrow('利用規約とプライバシーポリシーに同意いただけない場合、ご利用いただけません。');
    expect(MSG.termsNotAgreed).toBe('利用規約とプライバシーポリシーに同意いただけない場合、ご利用いただけません。');
  });

  it('規約の取得は、同じ版の2つの文書（利用規約・プライバシーポリシー）を返す。従来の項目（利用規約）はそのまま', async () => {
    const t = await api.currentTerms();
    expect(t.terms_version).toBe(db.CURRENT_TERMS_VERSION);
    expect(t.body).not.toBe('');
    expect(t.documents.map((d) => d.document_type)).toEqual(['1', '2']);
    expect(new Set(t.documents.map((d) => d.terms_version))).toEqual(new Set([db.CURRENT_TERMS_VERSION]));
    expect(t.documents.every((d) => d.body !== '')).toBe(true);
  });
});
