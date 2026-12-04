// @vitest-environment jsdom
/*
 * フリーの職員（担当クラスの無い一般）の午睡チェック画面（GitHub Issue #437、2026-12-04 持ち主の判断）
 * 典拠：基本設計書「午睡チェックの実施」(4-7)、図/画面詳細図「午睡チェック画面」(5-1)。
 *      フリーは、どのクラスでも午睡チェックの開始・記録ができる。以前の「閲覧のみ」の表示は出さない。
 *      複数のクラスを順に見て回るため、実施中もクラスを選ぶ欄を出したままにする（担任は、実施中は文字だけ）。
 * モック・サーバの規則は web/tests/napFreeStaff.test.ts、server/api_nap_free_test.go
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import type { SessionUser } from '../src/api/types';
import { today } from '../src/api/util';

const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};
const free: SessionUser = { ...teacher, account_id: 5, email: 'kubota@hoiku.example.jp', staff_id: 'S005', display_name: '久保田 和也', class_id: null, class_name: null };

// 午睡の時間帯（13:00-15:00）の中に時計を固定する（napStartTwice.test.tsx と同じ）
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${today()}T13:30:00+09:00`));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const open = (user: SessionUser) => render(
  <MemoryRouter initialEntries={['/staff/nap']}>
    <SessionProvider initialUser={user}>
      <App />
    </SessionProvider>
  </MemoryRouter>,
);

describe('フリーの午睡チェック画面（Issue #437）', () => {
  it('実施中のクラスで、終了・異常の記録・行の記録の操作が出て、クラスを選ぶ欄も残る', async () => {
    await api.startSession(teacher, 1, today()); // さくら組の実施中（すでに実施中なら、そのまま）
    open(free);
    await screen.findByRole('button', { name: '午睡チェックを終了' }, { timeout: 3000 });
    expect(screen.getByRole('link', { name: '異常を記録する' })).toBeTruthy();
    expect((await screen.findAllByRole('button', { name: /を記録する$/ }, { timeout: 3000 })).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /ねた$/ }).length).toBeGreaterThan(0);
    // 実施中でも、全クラスを選べる
    const select = screen.getByRole('combobox', { name: 'クラス' }) as HTMLSelectElement;
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['さくら組', 'ひまわり組', 'もも組']));
    expect(screen.queryByText(/開始・記録はできません/)).toBeNull();
  });

  it('実施の無いクラスを選ぶと、「午睡チェックを開始する」が出る', async () => {
    await api.startSession(teacher, 1, today());
    open(free);
    const select = await screen.findByRole('combobox', { name: 'クラス' }, { timeout: 3000 }) as HTMLSelectElement;
    const momo = within(select).getAllByRole('option').find((o) => o.textContent === 'もも組') as HTMLOptionElement;
    fireEvent.change(select, { target: { value: momo.value } });
    await screen.findByRole('button', { name: '午睡チェックを開始する' }, { timeout: 3000 });
  });

  it('担任は、実施中はクラスを選ぶ欄が出ない（これまでどおり）', async () => {
    await api.startSession(teacher, 1, today());
    open(teacher);
    await screen.findByRole('button', { name: '午睡チェックを終了' }, { timeout: 3000 });
    expect(screen.queryByRole('combobox', { name: 'クラス' })).toBeNull();
  });
});
