// @vitest-environment jsdom
/*
 * 登録のときの写真の利用同意（画面。GitHub Issue #435。2026-12-04 持ち主の判断）
 * 新規登録画面と、保護者のメニューの「お子さまの追加」のダイアログ。
 * 相手はモック（api/mock.ts）。規則そのものは tests/photoConsentSignup.test.ts と server/api_photo_consent_signup_test.go で確かめる。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { ADD_CHILD_TEXT, MSG, PHOTO_CONSENT_TEXT } from '../src/messages';
import type { PhotoConsentLevel, SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null, is_temp_password: false, terms_agreed: true,
};
const guardian: SessionUser = {
  account_id: 6, email: 'nishida.t@example.jp', role: '3', display_name: '西田 拓也',
  staff_id: null, guardian_id: 'G001', class_id: null, class_name: null, is_temp_password: false, terms_agreed: true,
};

const consentOf = (childId: string) => db.children.find((c) => c.child_id === childId)!.photo_consent_level;
const setConsent = (childId: string, level: PhotoConsentLevel) => { db.children.find((c) => c.child_id === childId)!.photo_consent_level = level; };

let saved: {
  children: typeof db.children; codes: typeof db.invitationCodes; links: typeof db.guardianChildren;
  members: typeof db.chatMembers; logs: typeof db.operationLogs;
};
beforeEach(() => {
  saved = {
    children: structuredClone(db.children), codes: structuredClone(db.invitationCodes), links: structuredClone(db.guardianChildren),
    members: structuredClone(db.chatMembers), logs: structuredClone(db.operationLogs),
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  db.children.splice(0, db.children.length, ...saved.children);
  db.invitationCodes.splice(0, db.invitationCodes.length, ...saved.codes);
  db.guardianChildren.splice(0, db.guardianChildren.length, ...saved.links);
  db.chatMembers.splice(0, db.chatMembers.length, ...saved.members);
  db.operationLogs.splice(0, db.operationLogs.length, ...saved.logs);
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

async function verifyAndAgree(code: string) {
  await screen.findByText(/本規約について/);
  fireEvent.change(screen.getByRole('textbox', { name: '招待コード' }), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'コードを確認する' }));
  await screen.findByText(/招待コードを確認しました/);
  fireEvent.click(screen.getByRole('checkbox', { name: '利用規約に同意します' }));
  // 利用規約とプライバシーポリシーの両方に同意しないと登録できない（画面詳細図 2-3 項目13）
  fireEvent.click(screen.getByRole('checkbox', { name: 'プライバシーポリシーに同意します' }));
}

function fillAccount(email: string) {
  fireEvent.change(screen.getByRole('textbox', { name: '保護者の氏名' }), { target: { value: '中村 一郎' } });
  fireEvent.change(screen.getByRole('combobox', { name: '続柄' }), { target: { value: '父' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'メールアドレス' }), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('パスワード', { selector: 'input' }), { target: { value: 'nakamura-5678' } });
  fireEvent.change(screen.getByLabelText('パスワード（確認）'), { target: { value: 'nakamura-5678' } });
  fireEvent.change(screen.getByLabelText(/連絡先1/), { target: { value: '090-1234-5678' } });
}

describe('新規登録画面：写真の利用同意', () => {
  it('初期値のままの園児では、3つの段階を何も選ばない状態で出し、選ばずに送ると画面で止める。選べば園児の同意になる', async () => {
    setConsent('C007', '1');
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    const signUp = vi.spyOn(api, 'signUpGuardian');
    open('/signup', null);
    await verifyAndAgree(code);

    const group = screen.getByRole('radiogroup', { name: PHOTO_CONSENT_TEXT.label });
    const radios = within(group).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.parentElement?.textContent)).toEqual(['園内記録のみ', '自児保護者へ共有まで', '他保護者にも見える場まで']);
    expect(radios.some((r) => r.checked)).toBe(false);

    fillAccount('consent.screen@example.jp');
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await screen.findByText(MSG.photoConsentRequired);
    expect(signUp).not.toHaveBeenCalled();
    expect(consentOf('C007')).toBe('1');

    fireEvent.click(within(group).getByRole('radio', { name: '他保護者にも見える場まで' }));
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await screen.findByText('中村 蓮', {}, { timeout: 3000 });
    expect(consentOf('C007')).toBe('3');
  });

  it('すでに決まっている園児では、選ばせずにいまの段階を示し、そのまま登録できる。同意は変わらない', async () => {
    setConsent('C008', '3');
    const code = await api.issueOneInvitationCode(admin, 'C008', 30);
    open('/signup', null);
    await verifyAndAgree(code);

    expect(screen.queryByRole('radiogroup', { name: PHOTO_CONSENT_TEXT.label })).toBeNull();
    expect(screen.getByText(PHOTO_CONSENT_TEXT.decided('他保護者にも見える場まで'))).toBeTruthy();
    fillAccount('decided.screen@example.jp');
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    await screen.findByText('小林 結衣', {}, { timeout: 3000 });
    expect(consentOf('C008')).toBe('3');
  });
});

describe('お子さまの追加：写真の利用同意', () => {
  async function openDialog(code: string, childName: string) {
    open('/guardian', guardian);
    fireEvent.click(await screen.findByRole('button', { name: 'メニューを開く' }));
    const menu = screen.getByRole('dialog', { name: 'メニュー' });
    await within(menu).findAllByText(/西田 太郎/, {}, { timeout: 3000 });
    fireEvent.click(within(menu).getByRole('button', { name: ADD_CHILD_TEXT.title }));
    const dialog = await screen.findByRole('dialog', { name: ADD_CHILD_TEXT.title });
    fireEvent.change(within(dialog).getByRole('textbox', { name: ADD_CHILD_TEXT.codeLabel }), { target: { value: code } });
    fireEvent.click(within(dialog).getByRole('button', { name: ADD_CHILD_TEXT.verify }));
    await within(dialog).findByText(ADD_CHILD_TEXT.confirm(childName));
    return dialog;
  }

  it('保護者がまだいない・初期値のままの園児では、選ばずに追加を押すとダイアログの中で止め、選べば追加できて同意が上がる', async () => {
    setConsent('C010', '1');
    const code = await api.issueOneInvitationCode(admin, 'C010', 30);
    const dialog = await openDialog(code, '吉田 心春');
    const group = within(dialog).getByRole('radiogroup', { name: PHOTO_CONSENT_TEXT.label });
    expect((within(group).getAllByRole('radio') as HTMLInputElement[]).some((r) => r.checked)).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: ADD_CHILD_TEXT.submit }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(MSG.photoConsentRequired);
    expect(db.guardianChildren.some((g) => g.guardian_id === 'G001' && g.child_id === 'C010')).toBe(false);

    fireEvent.click(within(group).getByRole('radio', { name: '自児保護者へ共有まで' }));
    fireEvent.click(within(dialog).getByRole('button', { name: ADD_CHILD_TEXT.submit }));
    expect(await screen.findByText(ADD_CHILD_TEXT.added('吉田 心春'))).toBeTruthy();
    await waitFor(() => expect(consentOf('C010')).toBe('2'));
  });

  it('すでに決まっている園児では、選ばせずにいまの段階を示し、そのまま追加できる', async () => {
    setConsent('C010', '2');
    const code = await api.issueOneInvitationCode(admin, 'C010', 30);
    const dialog = await openDialog(code, '吉田 心春');
    expect(within(dialog).queryByRole('radiogroup', { name: PHOTO_CONSENT_TEXT.label })).toBeNull();
    expect(within(dialog).getByText(PHOTO_CONSENT_TEXT.decided('自児保護者へ共有まで'))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: ADD_CHILD_TEXT.submit }));
    expect(await screen.findByText(ADD_CHILD_TEXT.added('吉田 心春'))).toBeTruthy();
    expect(consentOf('C010')).toBe('2');
  });

  it('すでに保護者がつながっている園児は、同意が初期値のままでも選ばせず、いまの段階を示す。追加しても動かない', async () => {
    setConsent('C002', '1');
    const dialog = await openDialog('QRST-9012-UVWX', '遠藤 花子');
    expect(within(dialog).queryByRole('radiogroup', { name: PHOTO_CONSENT_TEXT.label })).toBeNull();
    expect(within(dialog).getByText(PHOTO_CONSENT_TEXT.decided('園内記録のみ'))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: ADD_CHILD_TEXT.submit }));
    expect(await screen.findByText(ADD_CHILD_TEXT.added('遠藤 花子'))).toBeTruthy();
    expect(consentOf('C002')).toBe('1');
  });
});
