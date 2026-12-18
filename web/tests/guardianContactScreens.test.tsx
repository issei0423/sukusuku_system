// @vitest-environment jsdom
/*
 * 保護者のメニューの「連絡先の変更」（画面）と、新規登録の緊急連絡先・両方の同意（画面）
 * 典拠：詳細設計書「メニューの項目」(2-15 (1))・「連絡先の変更」(2-15 (3))、
 *      図/画面詳細図「保護者（スマートフォン）」(1-2) の項目16・「連絡先の変更（保護者のメニュー）」(1-3 (8))・「新規登録画面（保護者）」(2-3) 項目12〜15
 *
 * 相手はモック（api/mock.ts）。規則そのものは tests/guardianContact.test.ts と server/api_guardian_contact_test.go で確かめる。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { CONTACT_CHANGE_TEXT, MSG } from '../src/messages';
import type { SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const guardian: SessionUser = {
  account_id: 6, email: 'nishida.t@example.jp', role: '3', display_name: '西田 拓也',
  staff_id: null, guardian_id: 'G001', class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, phone_number1: '090-0000-0001',
};

let savedGuardians: typeof db.guardians;
let savedLogs: typeof db.operationLogs;
beforeEach(() => {
  savedGuardians = structuredClone(db.guardians);
  savedLogs = structuredClone(db.operationLogs);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  db.guardians.splice(0, db.guardians.length, ...savedGuardians);
  db.operationLogs.splice(0, db.operationLogs.length, ...savedLogs);
});

function open(path: string, user: SessionUser | null) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={user}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

/** メニューを開き、「連絡先の変更」のダイアログを開く */
async function openDialog() {
  fireEvent.click(await screen.findByRole('button', { name: 'メニューを開く' }));
  const menu = screen.getByRole('dialog', { name: 'メニュー' });
  await within(menu).findAllByText(/西田 太郎/, {}, { timeout: 3000 });
  fireEvent.click(within(menu).getByRole('button', { name: CONTACT_CHANGE_TEXT.title }));
  return screen.findByRole('dialog', { name: CONTACT_CHANGE_TEXT.title });
}

describe('保護者のメニュー：連絡先の変更', () => {
  it('メニューに常に置き、いまの連絡先を初期値に出し、欄の下に「急ぎのときに園からお電話するために使います」を添える。連絡順は出さない', async () => {
    open('/guardian', guardian);
    const dialog = await openDialog();
    expect((within(dialog).getByLabelText(/連絡先1/) as HTMLInputElement).value).toBe('090-0000-0001');
    expect((within(dialog).getByLabelText(/連絡先2/) as HTMLInputElement).value).toBe('');
    expect(within(dialog).getByText(CONTACT_CHANGE_TEXT.hint)).toBeTruthy();
    expect(within(dialog).queryByText(/連絡順/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: CONTACT_CHANGE_TEXT.cancel })).toBeTruthy();
  });

  it('形の誤りと空の連絡先1は、ダイアログの中に設計の文で出し、保存しない。20文字は保存でき、「連絡先を変えました。」を出して閉じる。開き直すと新しい値', async () => {
    const update = vi.spyOn(api, 'updateContact');
    open('/guardian', guardian);
    let dialog = await openDialog();
    const phone1 = within(dialog).getByLabelText(/連絡先1/);
    const save = () => fireEvent.click(within(dialog).getByRole('button', { name: CONTACT_CHANGE_TEXT.submit }));

    for (const bad of ['090-1234-5678-9012345', '090-abcd-5678']) {
      fireEvent.change(phone1, { target: { value: bad } });
      save();
      expect((await within(dialog).findByRole('alert')).textContent).toBe(MSG.phoneShape);
    }
    fireEvent.change(phone1, { target: { value: '' } });
    save();
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toBe(MSG.phone1Missing));
    expect(update).not.toHaveBeenCalled();
    expect(db.guardians.find((g) => g.guardian_id === 'G001')!.phone_number1).toBe('090-0000-0001');

    fireEvent.change(phone1, { target: { value: '090-1234-5678-901234' } });
    fireEvent.change(within(dialog).getByLabelText(/連絡先2/), { target: { value: '03-1111-2222' } });
    save();
    expect(await screen.findByText(CONTACT_CHANGE_TEXT.changed)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONTACT_CHANGE_TEXT.title })).toBeNull());
    expect(db.guardians.find((g) => g.guardian_id === 'G001')).toMatchObject({ phone_number1: '090-1234-5678-901234', phone_number2: '03-1111-2222' });
    expect(db.operationLogs.some((l) => l.target_table === 'm_guardian' && l.function_type === '7' && l.operation_type === '2')).toBe(true);

    dialog = await openDialog();
    expect((within(dialog).getByLabelText(/連絡先1/) as HTMLInputElement).value).toBe('090-1234-5678-901234');
    expect((within(dialog).getByLabelText(/連絡先2/) as HTMLInputElement).value).toBe('03-1111-2222');
  });
});

/** 新規登録画面で、招待コードを確かめる（同意はまだしない） */
async function verifyCode(code: string) {
  await screen.findByText(/本規約について/);
  fireEvent.change(screen.getByRole('textbox', { name: '招待コード' }), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'コードを確認する' }));
  await screen.findByText(/招待コードを確認しました/);
}

describe('新規登録画面：利用規約とプライバシーポリシーの両方への同意と、緊急連絡先', () => {
  it('2つの文書を種別ごとに分けて出し、両方に同意するまでアカウント情報を操作できない', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C008', 30);
    open('/signup', null);
    await verifyCode(code);
    // 利用規約の本文とプライバシーポリシーの本文は別の領域
    expect(screen.getByLabelText('利用規約の本文').textContent).toMatch(/本規約について/);
    expect(screen.getByLabelText('プライバシーポリシーの本文').textContent).toMatch(/外部の AI/);
    const name = screen.getByRole('textbox', { name: '保護者の氏名' });
    expect(name.matches(':disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: '利用規約に同意します' }));
    expect(name.matches(':disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'プライバシーポリシーに同意します' }));
    expect(name.matches(':disabled')).toBe(false);
    // 片方を外せば、また操作できない
    fireEvent.click(screen.getByRole('checkbox', { name: '利用規約に同意します' }));
    expect(name.matches(':disabled')).toBe(true);
  });

  it('緊急連絡先（連絡先1は必須、連絡先2は任意）を出し、連絡先1が空や形の誤りなら画面で止めて登録しない。入れれば保存される', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C008', 30);
    const signUp = vi.spyOn(api, 'signUpGuardian');
    open('/signup', null);
    await verifyCode(code);
    fireEvent.click(screen.getByRole('checkbox', { name: '利用規約に同意します' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'プライバシーポリシーに同意します' }));
    expect(screen.getByText(CONTACT_CHANGE_TEXT.hint)).toBeTruthy();
    // 「ログイン状態を保持する」は初期値オン（項目16）
    expect((screen.getByRole('checkbox', { name: 'ログイン状態を保持する' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: '保護者の氏名' }), { target: { value: '中村 一郎' } });
    fireEvent.change(screen.getByRole('combobox', { name: '続柄' }), { target: { value: '父' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'メールアドレス' }), { target: { value: 'phone.screen@example.jp' } });
    fireEvent.change(screen.getByLabelText('パスワード', { selector: 'input' }), { target: { value: 'nakamura-5678' } });
    fireEvent.change(screen.getByLabelText('パスワード（確認）'), { target: { value: 'nakamura-5678' } });

    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await screen.findByText(MSG.phone1Missing);
    fireEvent.change(screen.getByLabelText(/連絡先1/), { target: { value: '090-abcd-5678' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await screen.findByText(MSG.phoneShape);
    expect(signUp).not.toHaveBeenCalled();
    expect(db.accounts.some((a) => a.email === 'phone.screen@example.jp')).toBe(false);

    fireEvent.change(screen.getByLabelText(/連絡先1/), { target: { value: '090-1234-5678' } });
    fireEvent.change(screen.getByLabelText(/連絡先2/), { target: { value: '03-1111-2222' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await waitFor(() => expect(signUp).toHaveBeenCalled(), { timeout: 3000 });
    expect(signUp.mock.calls[0][0]).toMatchObject({ phone_number1: '090-1234-5678', phone_number2: '03-1111-2222', terms_agreed: true, remember: true });
    const account = await waitFor(() => {
      const a = db.accounts.find((x) => x.email === 'phone.screen@example.jp');
      expect(a).toBeTruthy();
      return a!;
    });
    expect(db.guardians.find((g) => g.account_id === account.account_id)).toMatchObject({ phone_number1: '090-1234-5678', phone_number2: '03-1111-2222' });
  });
});
