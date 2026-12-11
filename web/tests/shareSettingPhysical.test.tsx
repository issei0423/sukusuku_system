// @vitest-environment jsdom
/*
 * 共有範囲設定画面の「身体測定」の行（受け入れテスト 05-036・05-038、GitHub Issue #454）
 * 典拠：図/画面詳細図.md「共有範囲設定画面（管理者）」(6-5) 項目2・8、
 *      詳細設計書.md「身体測定・共有範囲の経路」(4-12 (4))・「本書で足す文言」(4-1 (6))「共有範囲の身体測定の行を切り替える確認」
 *
 * Go の同じ観点は server/api_share_physical_test.go にある。文言は設計書から文字で持つ。
 * mockDb の中身は同じファイルのテストどうしで使い回されるため、書き換えたものは各テストの終わりに戻す。
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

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
const taroGuardian: SessionUser = {
  account_id: 6, email: 'nishida.t@example.jp', role: '3', display_name: '西田 拓也',
  staff_id: null, guardian_id: 'G001', class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

const setting = () => db.settings.find((s) => s.setting_key === 'growth.share_physical')!;
const logsOf = () => db.operationLogs.filter((l) => l.function_type === '9' && l.operation_type === '2'
  && l.target_table === 'm_setting' && (l.after_value ?? '').includes('growth.share_physical'));

beforeEach(() => { cleanup(); setting().setting_value = '1'; });
afterEach(() => { cleanup(); setting().setting_value = '1'; });

function open() {
  return render(
    <MemoryRouter initialEntries={['/staff/growth/share']}>
      <SessionProvider initialUser={admin}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe('共有範囲設定画面の身体測定の行（6-5 項目2・8）', () => {
  it('一覧の先頭の行が身体測定で、既定は「共有する」。発達の項目の行はその後に続く', async () => {
    open();
    await waitFor(() => expect(screen.getAllByRole('row').length).toBeGreaterThan(3), { timeout: 3000 });
    const rows = screen.getAllByRole('row');
    expect(rows[0].textContent).toContain('領域'); // 見出しの行
    expect(rows[1].textContent).toContain('身体測定');
    expect((within(rows[1]).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    // 発達の項目は、身体測定の行の後ろにある
    expect(rows.slice(2).some((r) => within(r).queryByRole('checkbox'))).toBe(true);
    expect(rows.slice(2).every((r) => !r.textContent?.includes('身体測定'))).toBe(true);
  });

  it('注意書き（項目7）と届くものの説明（項目9）を出す', async () => {
    open();
    await waitFor(() => expect(screen.getAllByRole('row').length).toBeGreaterThan(3), { timeout: 3000 });
    const t = document.body.textContent ?? '';
    expect(t).toContain('共有する項目でも、保護者に届くのは『確認できた』だけです。『一部』『未確認』と所見は園内に留まります');
    expect(t).toMatch(/開いた時点の設定/);
    expect(t).toMatch(/すでに届いた分も[^。]*出なくな/);
  });

  it('切り替えると確認ダイアログを出し、「やめる」なら保存しない。「共有しない」にすると保存して操作ログ 9・2 を残す', async () => {
    open();
    await waitFor(() => expect(screen.getAllByRole('row').length).toBeGreaterThan(3), { timeout: 3000 });
    const box = () => within(screen.getAllByRole('row')[1]).getByRole('checkbox') as HTMLInputElement;
    const logs0 = logsOf().length;

    fireEvent.click(box());
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('共有しないにすると、保護者が次に開いたときから、すでに届いた分も含めて見えなくなります。切り替えますか。');
    fireEvent.click(within(dlg).getByRole('button', { name: 'やめる' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setting().setting_value).toBe('1');
    expect(box().checked).toBe(true);

    fireEvent.click(box());
    const dlg2 = await screen.findByRole('dialog');
    fireEvent.click(within(dlg2).getByRole('button', { name: /共有しない/ }));
    await waitFor(() => expect(setting().setting_value).toBe('0'), { timeout: 3000 });
    await waitFor(() => expect(box().checked).toBe(false), { timeout: 3000 });
    expect(logsOf().length).toBe(logs0 + 1);
    expect(logsOf()[0].before_value).toBe('{"growth.share_physical":"1"}');
    expect(logsOf()[0].after_value).toBe('{"growth.share_physical":"0"}');

    // 戻す：「共有する」の確認の文
    fireEvent.click(box());
    const dlg3 = await screen.findByRole('dialog');
    expect(dlg3.textContent).toContain('保護者が次に開いたときから見えるようになります。切り替えますか。');
    fireEvent.click(within(dlg3).getByRole('button', { name: /共有する/ }));
    await waitFor(() => expect(setting().setting_value).toBe('1'), { timeout: 3000 });
  });
});

describe('身体測定の行の API（モック。Go は server/api_share_physical_test.go）', () => {
  it('共有しないにすると、保護者の成長の記録の身長・体重が空になる。戻すと出る。同じ値の送り直しは操作ログを増やさない', async () => {
    const logs0 = logsOf().length;
    expect((await api.growthRecord(taroGuardian, 'C001')).measurements.length).toBeGreaterThan(0);
    await api.setSharePhysical(admin, false);
    await api.setSharePhysical(admin, false);
    expect((await api.shareSettings(admin)).share_physical).toBe(false);
    const g = await api.growthRecord(taroGuardian, 'C001');
    expect(g.share_physical).toBe(false);
    expect(g.measurements).toEqual([]);
    expect(logsOf().length).toBe(logs0 + 1);
    await api.setSharePhysical(admin, true);
    expect((await api.growthRecord(taroGuardian, 'C001')).measurements.length).toBeGreaterThan(0);
    expect(logsOf().length).toBe(logs0 + 2);
  });

  it('管理者だけが切り替えられる', async () => {
    await expect(api.setSharePhysical(teacher, false)).rejects.toThrow('この操作は管理者のみが行えます');
    expect(setting().setting_value).toBe('1');
  });
});
