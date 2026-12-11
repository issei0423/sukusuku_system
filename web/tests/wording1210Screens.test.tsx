// @vitest-environment jsdom
/*
 * 2026-12-10 の受け入れテストで、設計の文と違っていた画面の文と動き（GitHub Issue #454・#311・#279）
 * 典拠：基本設計書「メッセージ一覧」(4-12)（必須項目の欠落・生年月日が未来日）、
 *      図/画面詳細図「職員アカウント管理画面」(7-6) 項目8（先頭の選択肢は「割り当てない（フリー）」）、
 *      詳細設計書「本書で足す文言」(4-1 (6))（管理者だけの画面を一般が開いた・誤送信として記録するのに、とった対応が空）、
 *      要決定事項 285（押せなくするだけは認めない。docs の ナレッジ/決定事項.md 2026-12-11）
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import type { SessionUser } from '../src/api/types';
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

function open(path: string, user: SessionUser) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={user}><App /></SessionProvider>
    </MemoryRouter>,
  );
}

afterEach(() => cleanup());

describe('園児情報入力画面の誤り', () => {
  it('必須の項目が空なら、項目によらず「入力が必要な項目が未入力です。」を1つだけ示す。入れた値は消えない', async () => {
    open('/staff/children/new', admin);
    const id = await screen.findByLabelText(/園児ID/);
    fireEvent.change(id, { target: { value: 'C888' } });
    fireEvent.change(screen.getByLabelText(/^生年月日/), { target: { value: '2024-05-20' } });
    fireEvent.click(screen.getByRole('button', { name: '確認へ進む' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent?.replace('(!)', '')).toBe('入力が必要な項目が未入力です。');
    expect((id as HTMLInputElement).value).toBe('C888');
    expect(screen.getByLabelText(/^氏名/).getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText(/^よみ/).getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('button', { name: '登録する' })).toBeNull();
  });

  it('生年月日があすなら「生年月日に未来の日付は指定できません。」', async () => {
    open('/staff/children/new', admin);
    // 園児IDは、使われている番号の次が入る（読み込みのあと）
    await waitFor(() => expect((screen.getByLabelText(/園児ID/) as HTMLInputElement).value).not.toBe(''));
    fireEvent.change(screen.getByLabelText(/^氏名/), { target: { value: '検査 一' } });
    fireEvent.change(screen.getByLabelText(/^よみ/), { target: { value: 'けんさ いち' } });
    fireEvent.change(screen.getByLabelText(/^生年月日/), { target: { value: addDays(today(), 1) } });
    fireEvent.click(screen.getByRole('button', { name: '確認へ進む' }));
    expect((await screen.findByRole('alert')).textContent?.replace('(!)', '')).toBe('生年月日に未来の日付は指定できません。');
  });
});

describe('一般が管理者だけの画面を開いた', () => {
  it('職員ダッシュボードへ戻し、「この画面は管理者だけが使えます。」を示す', async () => {
    open('/staff/admin/approval', teacher);
    expect(await screen.findByText('この画面は管理者だけが使えます。')).toBeTruthy();
  });
});

describe('職員アカウントの発行', () => {
  it('担当クラスの先頭の選択肢は「割り当てない（フリー）」。選ぶと、閲覧のみで見られる旨を示す', async () => {
    open('/staff/admin/staff-accounts', admin);
    fireEvent.click(await screen.findByRole('button', { name: /アカウントを発行/ }));
    const dialog = await screen.findByRole('dialog', { name: /職員アカウントの発行/ });
    const select = within(dialog).getByRole('combobox', { name: /^担当クラス/ });
    expect(within(select).getAllByRole('option')[0].textContent).toBe('割り当てない（フリー）');
    expect(dialog.textContent).toMatch(/全クラスを閲覧のみで見られます/);
    expect(dialog.textContent).not.toMatch(/表示されません/);
  });
});

describe('職員アカウントの一覧', () => {
  it('担当クラスの無い一般の行に「フリー」の印を付ける。担任の行には付けない', async () => {
    await api.createStaffAccount(admin, { staff_id: 'S950', staff_name: '一覧 フリー', email: 'list-free@hoiku.example.jp', role: '2', class_id: null });
    open('/staff/admin/staff-accounts', admin);
    const free = (await screen.findByText('list-free@hoiku.example.jp')).closest('tr')!;
    expect(free.textContent).toContain('フリー');
    expect(screen.getByText('suzuki@hoiku.example.jp').closest('tr')!.textContent).not.toContain('フリー');
  });
});

describe('誤送信の記録で、とった対応が空', () => {
  it('「記録する」は押せて、押すと欄の近くに「とった対応を入力してください。」を出し、記録しない', async () => {
    // 取り消したのに対応の記録が無いメッセージを用意する
    const sent = await api.send(teacher, 6, '誤送信の記録の画面の確かめ用');
    await api.retract(teacher, sent.chat_message_id);
    const before = (await api.misdeliveryRecords(admin)).length;
    open('/staff/admin/misdelivery', admin);
    fireEvent.click((await screen.findAllByRole('button', { name: /対応を記録する/ }))[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('既読は付いていなかった'));
    const record = within(dialog).getByRole('button', { name: '記録する' }) as HTMLButtonElement;
    expect(record.disabled).toBe(false);
    fireEvent.click(record);
    await waitFor(() => expect(dialog.textContent).toContain('とった対応を入力してください。'));
    expect((await api.misdeliveryRecords(admin)).length).toBe(before);
    expect(within(dialog).getByLabelText(/とった対応/).getAttribute('aria-invalid')).toBe('true');
  });
});
