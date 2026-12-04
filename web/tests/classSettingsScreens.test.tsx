// @vitest-environment jsdom
/*
 * 設定画面の「クラス」の区画の操作（GitHub Issue #302）
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (6))
 * 規則そのものは tests/classSettings.test.ts と server/api_settings_classes_test.go で確かめる
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import type { SessionUser } from '../src/api/types';
import * as db from '../src/api/mockDb';
import { CLASS_TEXT } from '../src/screens/admin/settings/ClassSettings';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

function open() {
  return render(
    <MemoryRouter initialEntries={['/staff/admin/settings']}>
      <SessionProvider initialUser={admin}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

const region = () => screen.findByRole('region', { name: 'クラス' }, { timeout: 3000 });

describe('設定画面：クラス', () => {
  it('今年度のクラスを、クラス名・年齢児・担任・在籍の人数で出し、作ったクラスが一覧に出る', async () => {
    open();
    const r = await region();
    await waitFor(() => expect(within(r).getByRole('rowheader', { name: 'さくら組' })).toBeTruthy());
    expect(within(r).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['クラス名', '年齢児', '担任', '在籍の人数', '操作']);

    fireEvent.click(within(r).getByRole('button', { name: 'クラスを作る' }));
    const dialog = await screen.findByRole('dialog', { name: 'クラスを作る' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'クラス名' }), { target: { value: '受入 画面組' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: '3歳児' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(within(r).getByRole('rowheader', { name: '受入 画面組' })).toBeTruthy());
    const row = within(r).getByRole('rowheader', { name: '受入 画面組' }).closest('tr')!;
    expect(row.textContent).toContain('3歳児');
    expect(row.textContent).toContain('なし');
  });

  it('過年度は読むだけで、作る・直す・担任を割り当てるが無い', async () => {
    open();
    const r = await region();
    fireEvent.change(within(r).getByRole('combobox', { name: '年度' }), { target: { value: String(db.FISCAL_YEAR - 1) } });
    await waitFor(() => expect(within(r).getByText(CLASS_TEXT.pastReadOnly)).toBeTruthy());
    await waitFor(() => expect(within(r).getByRole('rowheader', { name: 'さくら組' })).toBeTruthy());
    expect(within(r).queryByRole('button', { name: 'クラスを作る' })).toBeNull();
    expect(within(r).queryByRole('button', { name: /を直す$/ })).toBeNull();
    expect(within(r).queryByRole('button', { name: /担任を割り当てる/ })).toBeNull();
  });

  it('ほかのクラスの担任を選ぶと「〇〇さんは△△組の担任です。こちらへ移しますか。」で確かめてから移す', async () => {
    open();
    const r = await region();
    await waitFor(() => expect(within(r).getByRole('rowheader', { name: 'もも組' })).toBeTruthy());
    fireEvent.click(within(r).getByRole('button', { name: 'もも組の担任を割り当てる' }));
    const dialog = await screen.findByRole('dialog', { name: '担任を割り当てる（もも組）' });
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: '久保田 和也' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    expect(await within(dialog).findByText(CLASS_TEXT.moveConfirm('久保田 和也', 'ひまわり組'))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '移す' }));
    await waitFor(() => expect(within(r).getByRole('rowheader', { name: 'もも組' }).closest('tr')!.textContent).toContain('久保田 和也'));
    expect(within(r).getByRole('rowheader', { name: 'ひまわり組' }).closest('tr')!.textContent).not.toContain('久保田 和也');
  });

  it('停止した職員が担任のクラスでも、その職員は担任から外れる旨が出て、保存できる', async () => {
    // 職員の停止は担任の割り当てを消さない。停止した職員は一覧に出ず、チェックを外せない
    const account = db.accounts.find((a) => a.account_id === 4)!;
    const staffName = db.staff.find((s) => s.account_id === 4)!.staff_name;
    const was = account.status;
    account.status = '2';
    try {
      open();
      const r = await region();
      await waitFor(() => expect(within(r).getByRole('rowheader', { name: 'さくら組' })).toBeTruthy());
      expect(within(r).getByRole('rowheader', { name: 'さくら組' }).closest('tr')!.textContent).toContain(staffName);
      fireEvent.click(within(r).getByRole('button', { name: 'さくら組の担任を割り当てる' }));
      const dialog = await screen.findByRole('dialog', { name: '担任を割り当てる（さくら組）' });
      expect(await within(dialog).findByText(CLASS_TEXT.stoppedDropped(staffName))).toBeTruthy();
      expect(within(dialog).queryByRole('checkbox', { name: staffName })).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '担任を割り当てる（さくら組）' })).toBeNull());
      await waitFor(() => expect(within(r).getByRole('rowheader', { name: 'さくら組' }).closest('tr')!.textContent).not.toContain(staffName));
      expect(within(r).queryByRole('alert')).toBeNull();
    } finally {
      account.status = was;
    }
  });
});
