// @vitest-environment jsdom
/*
 * 職員用トップ・保護者用トップ：ログインの失敗の文言と、保持の初期値（GitHub Issue #454）
 * 典拠：基本設計書「入力項目の制約値とメッセージ一覧」(4-12)「メッセージ一覧」、図/画面詳細図「職員用トップ／保護者用トップ」(2-1) 項目2・4・7
 * 相手はモック。Go サーバ側は server/security_test.go ほか
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TopScreen from '../src/screens/auth/TopScreen';
import PasswordChangeScreen from '../src/screens/auth/PasswordChangeScreen';
import { SessionProvider } from '../src/session';
import { authMessages } from '../src/api/authMessages';
import { api } from '../src/api/client';

afterEach(() => cleanup());

function open(entrance: 'staff' | 'guardian') {
  render(
    <MemoryRouter>
      <SessionProvider>
        <TopScreen entrance={entrance} />
      </SessionProvider>
    </MemoryRouter>,
  );
}

const loginIdInput = () => screen.getByLabelText(/ログインID/) as HTMLInputElement;
const passwordInput = () => screen.getByLabelText(/^パスワード/) as HTMLInputElement;
const press = () => fireEvent.click(screen.getByRole('button', { name: 'ログイン' }));
const alertText = async () => (await screen.findByRole('alert')).textContent ?? '';

describe('ログインの失敗の文言（メッセージ一覧のまま。残りの試行回数は示さない）', () => {
  it('パスワード違い：「IDまたはパスワードが違います。」だけを示す', async () => {
    open('staff');
    fireEvent.change(loginIdInput(), { target: { value: 'kubota@hoiku.example.jp' } });
    fireEvent.change(passwordInput(), { target: { value: 'wrong-pass-0001' } });
    press();
    const text = await alertText();
    expect(text).toContain('IDまたはパスワードが違います。');
    expect(text).not.toMatch(/残り|回/);
  });

  it('登録の無いログインIDも同じ文', async () => {
    open('staff');
    fireEvent.change(loginIdInput(), { target: { value: 'nobody-k1@hoiku.example.jp' } });
    fireEvent.change(passwordInput(), { target: { value: 'wrong-pass-0002' } });
    press();
    const text = await alertText();
    expect(text).toContain('IDまたはパスワードが違います。');
    expect(text).not.toMatch(/残り|回/);
  });

  it('系統の違う入口：メッセージ一覧の文と、正しい入口へのリンク', async () => {
    open('guardian');
    fireEvent.change(loginIdInput(), { target: { value: 'kubota@hoiku.example.jp' } });
    fireEvent.change(passwordInput(), { target: { value: 'pass1234' } });
    press();
    const text = await alertText();
    expect(text).toContain('このアカウントではこちらからログインできません。ご案内する入口からログインしてください。');
    expect(screen.getByRole('link', { name: '職員用トップへ' })).toBeTruthy();
  });

  it('ログインIDが空：認証の失敗にせず、必須の旨を示す（失敗の回数にも数えない）', async () => {
    open('staff');
    fireEvent.change(passwordInput(), { target: { value: 'pass1234' } });
    press();
    const text = await alertText();
    expect(text).toContain(authMessages.loginIdRequired);
    expect(text).not.toContain('違います');
  });

  it('モック：ログインIDが空なら login_id_required で断り、失敗の回数には数えない', async () => {
    for (let i = 0; i < 8; i++) {
      await expect(api.login('  ', 'pass1234', 'staff')).rejects.toThrow(/login_id_required/);
    }
    const u = await api.login('kubota@hoiku.example.jp', 'pass1234', 'staff');
    expect(u.email).toBe('kubota@hoiku.example.jp');
    await api.logout();
  });

  it('文言はメッセージ一覧の文のまま（句点も含む）', () => {
    expect(authMessages.loginFailed).toBe('IDまたはパスワードが違います。');
    expect(authMessages.locked).toBe('ログインを一定時間受け付けません。しばらく待つか、管理者へご連絡ください。');
    expect(authMessages.suspended).toBe('このアカウントは使えません。園へご連絡ください。');
    expect(authMessages.wrongEntrance).toBe('このアカウントではこちらからログインできません。ご案内する入口からログインしてください。');
    expect(authMessages.passwordChangeFirst).toBe('パスワードの変更が完了するまで、他の機能はご利用いただけません。');
  });
});

describe('「ログイン状態を保持する」の初期値（画面詳細図 2-1 項目4）', () => {
  it('保護者用トップはオン', () => {
    open('guardian');
    expect((screen.getByRole('checkbox', { name: 'ログイン状態を保持する' }) as HTMLInputElement).checked).toBe(true);
  });
  it('職員用トップはオフ（共有端末のため）', () => {
    open('staff');
    expect((screen.getByRole('checkbox', { name: 'ログイン状態を保持する' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('パスワード変更画面（画面詳細図 2-4）', () => {
  it('入力欄の下に、入力する前から条件の案内を出す', async () => {
    const user = await api.login('kubota@hoiku.example.jp', 'pass1234', 'staff');
    render(
      <MemoryRouter>
        <SessionProvider initialUser={user}>
          <PasswordChangeScreen />
        </SessionProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText(/8文字以上。文字の種類の組み合わせは問わない/)).toBeTruthy());
    await api.logout();
  });
});
