// @vitest-environment jsdom
/*
 * チャット画面の「確認しました」（GitHub Issue #454、受け入れテスト 03-017・03-018・03-023）
 * 典拠：詳細設計書「チャット画面（職員・保護者）」(2-9 (2)・(6))、同「チャットの「確認しました」と引用」(3-8)、
 *      基本設計書「確認しました」(4-7)、図/画面詳細図「チャット画面（職員）」(4-1) 項目21・「チャット画面（保護者）」(4-2) 項目17
 *
 * 相手はモック（api/mock.ts）。規則はデータ層のテスト（chatConfirm.test.ts）が確かめる。ここは画面の出し方を確かめる。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, display_name: string,
  extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', '鈴木 浩之', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const nishida = user(6, '3', 'nishida.t@example.jp', '西田 拓也', { guardian_id: 'G001' });

function open(path: string, u: SessionUser) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={u}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

const rowOf = (body: string) => Array.from(document.querySelectorAll<HTMLElement>('.msg'))
  .find((m) => m.querySelector('.bubble')?.textContent?.includes(body)) ?? null;
const findRow = async (body: string) => {
  await waitFor(() => expect(rowOf(body)).toBeTruthy(), { timeout: 3000 });
  return rowOf(body)!;
};
// 保護者のチャット画面は、個人チャットのチャンネルを選んでから開く
async function openGuardianChat() {
  open('/guardian/chat', nishida);
  await waitFor(() => expect(document.body.textContent).not.toContain('読み込んでいます'), { timeout: 3000 });
  const room = Array.from(document.querySelectorAll<HTMLButtonElement>('button.guardian-room-link')).find((b) => b.textContent?.includes('やりとり'));
  expect(room).toBeTruthy();
  fireEvent.click(room!);
}
const openMenu = (row: HTMLElement) => fireEvent.contextMenu(row.querySelector<HTMLElement>('.bubble')!, { button: 2, clientX: 120, clientY: 90 });
const menuButton = (row: HTMLElement, name: string) =>
  Array.from(row.querySelectorAll<HTMLButtonElement>('.msg-menu button')).find((b) => b.textContent?.trim() === name);

describe('職員：保護者のメッセージに「確認しました」', () => {
  it('操作の一覧に出て、押すと確認のダイアログを挟まず、メッセージの下に「園が確認しました（時刻 名字）」が出る。外す操作は無い', async () => {
    await api.send(nishida, 6, '画面の確認しました A');
    open('/staff/chat?room=6', teacher);
    const row = await findRow('画面の確認しました A');
    openMenu(row);
    const button = menuButton(row, '確認しました');
    expect(button).toBeTruthy();
    fireEvent.click(button!);

    await waitFor(() => expect(rowOf('画面の確認しました A')?.querySelector('.confirmed')?.textContent)
      .toMatch(/^園が確認しました（\d{1,2}:\d{2} 鈴木）$/), { timeout: 3000 });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain('確認しました。保護者の画面に「園が確認しました」が出ます。');

    // 確認したあとは「確認しました」を出さず、外す操作も置かない
    const after = rowOf('画面の確認しました A')!;
    openMenu(after);
    expect(menuButton(after, '確認しました')).toBeUndefined();
    expect(Array.from(after.querySelectorAll('button')).some((b) => /外す/.test(b.textContent ?? ''))).toBe(false);
  });

  it('職員のメッセージには「確認しました」を出さない', async () => {
    await api.send(teacher, 6, '画面の確認しました B 園から');
    open('/staff/chat?room=6', teacher);
    const row = await findRow('画面の確認しました B 園から');
    openMenu(row);
    expect(menuButton(row, '編集')).toBeTruthy();
    expect(menuButton(row, '確認しました')).toBeUndefined();
  });
});

describe('保護者：「園が確認しました（時刻）」', () => {
  it('押した職員の名前は出さない。保護者が編集しても残る', async () => {
    const id = (await api.send(nishida, 6, '画面の確認しました C')).chat_message_id;
    await api.confirmMessage(teacher, id);
    await openGuardianChat();
    const row = await findRow('画面の確認しました C');
    await waitFor(() => expect(rowOf('画面の確認しました C')?.querySelector('.confirmed')?.textContent)
      .toMatch(/^園が確認しました（\d{1,2}:\d{2}）$/), { timeout: 3000 });
    expect(row.textContent).not.toContain('鈴木');

    await api.edit(nishida, id, '画面の確認しました C 直した');
    cleanup();
    await openGuardianChat();
    const edited = await findRow('画面の確認しました C 直した');
    await waitFor(() => expect(rowOf('画面の確認しました C 直した')?.querySelector('.confirmed')).toBeTruthy());
    expect(edited.textContent).toContain('編集済み');
  });
});
