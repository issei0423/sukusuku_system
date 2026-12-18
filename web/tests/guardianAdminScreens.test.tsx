// @vitest-environment jsdom
/*
 * 保護者アカウント管理画面の列と連絡順の入力、園児情報の画面の「保護者と緊急連絡先」の区画
 * 典拠：図/画面詳細図「保護者アカウント管理画面（管理者）」(7-8) 項目3・11、「園児情報入力画面／園児情報確認画面（管理者）」(7-2) 項目22
 *
 * 相手はモック（api/mock.ts）。規則そのものは tests/guardianContactOrder.test.ts と server/api_guardian_contact_order_test.go で確かめる。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { MSG } from '../src/messages';
import type { SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

let savedLinks: typeof db.guardianChildren;
let savedLogs: typeof db.operationLogs;
beforeEach(() => {
  savedLinks = structuredClone(db.guardianChildren);
  savedLogs = structuredClone(db.operationLogs);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  db.guardianChildren.splice(0, db.guardianChildren.length, ...savedLinks);
  db.operationLogs.splice(0, db.operationLogs.length, ...savedLogs);
});

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={admin}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe('保護者アカウント管理画面', () => {
  it('列は 保護者・ログインID・連絡先1・連絡先2・紐づく園児・規約・状態・操作 の8つ', async () => {
    open('/staff/admin/guardian-accounts');
    await screen.findAllByRole('button', { name: '解除' });
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim());
    expect(heads).toEqual(['保護者', 'ログインID', '連絡先1', '連絡先2', '紐づく園児', '規約', '状態', '操作']);
    const row = screen.getByRole('row', { name: /nishida\.t@example\.jp/ });
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
    expect(cells[2]).toBe('090-0000-0001');
    expect(cells[3]).toBe('―');
  });

  it('紐づけごとに連絡順の入力があり、いまの値が入っている', async () => {
    open('/staff/admin/guardian-accounts');
    await screen.findAllByRole('button', { name: '解除' });
    const row = screen.getByRole('row', { name: /nishida\.t@example\.jp/ });
    const order = within(row).getByRole('spinbutton', { name: /連絡順/ }) as HTMLInputElement;
    expect(order.value).toBe('1');
  });

  it('連絡順を直して入力欄を離れると、api を呼んで保存する（Enter でも保存する）', async () => {
    const save = vi.spyOn(api, 'setGuardianContactOrder');
    open('/staff/admin/guardian-accounts');
    await screen.findAllByRole('button', { name: '解除' });
    const row = screen.getByRole('row', { name: /nishida\.t@example\.jp/ });
    const order = within(row).getByRole('spinbutton', { name: /連絡順/ }) as HTMLInputElement;
    fireEvent.change(order, { target: { value: '3' } });
    fireEvent.blur(order);
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), 'G001', 'C001', 3));
    await waitFor(() => expect(db.guardianChildren.find((x) => x.guardian_id === 'G001' && x.child_id === 'C001')?.contact_order).toBe(3));

    const again = within(screen.getByRole('row', { name: /nishida\.t@example\.jp/ })).getByRole('spinbutton', { name: /連絡順/ });
    await waitFor(() => expect((again as HTMLInputElement).value).toBe('3'));
    fireEvent.change(again, { target: { value: '2' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() => expect(save).toHaveBeenLastCalledWith(expect.anything(), 'G001', 'C001', 2));
  });

  it('範囲の外の値は保存せず、「連絡順は1〜99の数で入力してください。」を示して元の値に戻す', async () => {
    const save = vi.spyOn(api, 'setGuardianContactOrder');
    open('/staff/admin/guardian-accounts');
    await screen.findAllByRole('button', { name: '解除' });
    const row = screen.getByRole('row', { name: /nishida\.t@example\.jp/ });
    const order = within(row).getByRole('spinbutton', { name: /連絡順/ }) as HTMLInputElement;
    for (const bad of ['0', '100', '', '1.5']) {
      fireEvent.change(order, { target: { value: bad } });
      fireEvent.blur(order);
      expect(await screen.findByText(MSG.contactOrderRange)).toBeTruthy();
      expect(order.value).toBe('1');
    }
    expect(save).not.toHaveBeenCalled();
  });
});

describe('園児情報の画面の「保護者と緊急連絡先」', () => {
  it('編集では、紐づく保護者の氏名・続柄・連絡順・連絡先1・2・状態を読み取りだけで出し、連絡順の入力は置かない', async () => {
    open('/staff/children/C001/edit');
    const section = await screen.findByRole('region', { name: '保護者と緊急連絡先' });
    await waitFor(() => expect(section.textContent).toContain('西田 拓也'));
    for (const v of ['（父）', '連絡順 1', '連絡先1 090-0000-0001', '連絡先2 ―', '有効']) expect(section.textContent).toContain(v);
    expect(within(section).queryByRole('spinbutton')).toBeNull();
    expect(section.textContent).toContain('連絡順の変更は、保護者アカウント管理画面で行います。');
  });

  it('終了の紐づけも出し、状態を「終了」と示す。電話の無い連絡先は「―」', async () => {
    open('/staff/children/C003/edit');
    const section = await screen.findByRole('region', { name: '保護者と緊急連絡先' });
    await waitFor(() => expect(section.textContent).toContain('鈴木 浩之'));
    expect(section.textContent).toContain('連絡先1 ―');
    expect(section.textContent).toContain('連絡先2 090-0000-0003');
    expect(section.textContent).toContain('終了');
  });

  it('新規登録には出さない（紐づく保護者がまだいない）', async () => {
    open('/staff/children/new');
    await screen.findByRole('heading', { name: /園児情報の登録/ });
    expect(screen.queryByRole('region', { name: '保護者と緊急連絡先' })).toBeNull();
  });
});
