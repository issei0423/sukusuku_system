// @vitest-environment jsdom
/*
 * 設定画面の「定型文・雛形」の区画の操作（GitHub Issue #302）
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (3))、決めたこと D-43
 * 規則そのものは tests/phraseSettings.test.ts と server/api_settings_phrases_test.go で確かめる
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import type { SessionUser } from '../src/api/types';
import * as db from '../src/api/mockDb';
import { PHRASE_TEXT } from '../src/screens/admin/settings/PhraseSettings';
import { TEMPLATE_TEXT } from '../src/screens/admin/settings/TemplateSettings';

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

const phraseRegion = () => screen.findByRole('region', { name: '定型文' }, { timeout: 3000 });
/** 使う場所の見出し（h3）から、その場所の並びの塊を取る */
const scopeBlock = (region: HTMLElement, label: string) =>
  within(region).getByRole('heading', { name: label, level: 3 }).closest('.settings-phrase-scope') as HTMLElement;

describe('設定画面：定型文', () => {
  it('使う場所（園から・活動のひとこと・クラスのようす・日誌）の見出しで分かれ、評価の言葉を入れない旨がある', async () => {
    open();
    const region = await phraseRegion();
    for (const label of ['園から', '活動のひとこと', 'クラスのようす', '日誌']) {
      expect(within(region).getByRole('heading', { name: label, level: 3 })).toBeTruthy();
    }
    expect(within(region).getAllByText(PHRASE_TEXT.hint).length).toBeGreaterThan(0);
  });

  it('足すはダイアログの「保存する」だけで入り、別の確認を出さない。評価の言葉でも止めない', async () => {
    open();
    const region = await phraseRegion();
    const block = scopeBlock(region, '園から');
    await waitFor(() => expect(within(block).getAllByRole('listitem').length).toBeGreaterThan(0));
    fireEvent.click(within(block).getByRole('button', { name: '定型文を足す' }));
    const dialog = await screen.findByRole('dialog', { name: '定型文を足す（園から）' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '文' }), { target: { value: 'きょうもげんきにすごしました' } });
    expect(within(dialog).getByText('残り 86 文字')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(within(block).getByText('きょうもげんきにすごしました')).toBeTruthy());
    expect(db.phrases.some((p) => p.body === 'きょうもげんきにすごしました' && p.phrase_scope === '1' && !p.is_deleted)).toBe(true);
  });

  it('「上へ」で先頭へ移る', async () => {
    open();
    const region = await phraseRegion();
    const block = scopeBlock(region, '活動のひとこと');
    await waitFor(() => expect(within(block).getAllByRole('listitem').length).toBeGreaterThan(1));
    const second = within(block).getAllByRole('listitem')[1].querySelector('.settings-phrase-body')!.textContent!;
    fireEvent.click(within(block).getByRole('button', { name: `「${second}」を上へ` }));
    await waitFor(() => expect(within(block).getAllByRole('listitem')[0].textContent).toContain(second));
  });

  it('消すときは確かめ、消すと一覧から消える（論理削除）', async () => {
    open();
    const region = await phraseRegion();
    const block = scopeBlock(region, 'クラスのようす');
    await waitFor(() => expect(within(block).getAllByRole('listitem').length).toBeGreaterThan(0));
    const target = within(block).getAllByRole('listitem')[0].querySelector('.settings-phrase-body')!.textContent!;
    fireEvent.click(within(block).getByRole('button', { name: `「${target}」を消す` }));
    const dialog = await screen.findByRole('dialog', { name: '定型文を消す' });
    expect(within(dialog).getByText(PHRASE_TEXT.deleteConfirm)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '消す' }));
    await waitFor(() => expect(within(block).queryByText(target)).toBeNull());
    expect(db.phrases.find((p) => p.body === target && p.phrase_scope === '3')?.is_deleted).toBe(true);
  });

  it('直す途中でほかの管理者が先に変えていたら、ダイアログを開いたまま中に文を出し、もう一度の「保存する」で通る', async () => {
    open();
    const region = await phraseRegion();
    const block = scopeBlock(region, '日誌');
    await waitFor(() => expect(within(block).getAllByRole('listitem').length).toBeGreaterThan(0));
    const target = within(block).getAllByRole('listitem')[0].querySelector('.settings-phrase-body')!.textContent!;
    const row = db.phrases.find((p) => p.body === target && p.phrase_scope === '4' && !p.is_deleted)!;
    fireEvent.click(within(block).getByRole('button', { name: `「${target}」を直す` }));
    const dialog = await screen.findByRole('dialog', { name: '定型文を直す（日誌）' });
    const input = within(dialog).getByRole('textbox', { name: '文' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'あとから直した文' } });
    // ダイアログを開いているあいだに、ほかの管理者が同じ定型文を変えた（版が進む）
    row.body = 'ほかの管理者の文';
    row.updated_at = '2099-01-01T00:00:00';

    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    // 文はダイアログの中に出る（一覧の側だと後ろに隠れる）。ダイアログは開いたままで、入れかけの文も残る
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('ほかの管理者が定型文を変えました');
    expect(block.querySelector('p.weak[role="alert"]')).toBeNull();
    expect(input.value).toBe('あとから直した文');
    expect(row.body).toBe('ほかの管理者の文');

    // 読み直した最新の版に差し替わっているので、もう一度押せば通る
    await waitFor(() => expect((within(dialog).getByRole('button', { name: '保存する' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(row.body).toBe('あとから直した文');
    await waitFor(() => expect(within(block).getByText('あとから直した文')).toBeTruthy());
  });

  it('直す途中でほかの管理者が消していたら、ダイアログを閉じて一覧の側に文を出す', async () => {
    open();
    const region = await phraseRegion();
    const block = scopeBlock(region, '日誌');
    await waitFor(() => expect(within(block).getAllByRole('listitem').length).toBeGreaterThan(0));
    const target = within(block).getAllByRole('listitem')[0].querySelector('.settings-phrase-body')!.textContent!;
    const row = db.phrases.find((p) => p.body === target && p.phrase_scope === '4' && !p.is_deleted)!;
    fireEvent.click(within(block).getByRole('button', { name: `「${target}」を直す` }));
    const dialog = await screen.findByRole('dialog', { name: '定型文を直す（日誌）' });
    row.is_deleted = true;
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(block.querySelector('p.weak[role="alert"]')?.textContent).toContain('ほかの管理者が定型文を変えました'));
    await waitFor(() => expect(within(block).queryByText(target)).toBeNull());
  });
});

describe('設定画面：日誌の雛形', () => {
  it('直す途中でほかの管理者が先に変えていたら、ダイアログを開いたまま中に文を出し、もう一度の「保存する」で通る', async () => {
    open();
    const region = await screen.findByRole('region', { name: '日誌の雛形' }, { timeout: 3000 });
    await waitFor(() => expect(within(region).getByText('個人日誌（標準）')).toBeTruthy());
    const row = db.diaryTemplates.find((t) => t.template_name === '個人日誌（標準）' && !t.is_deleted)!;
    fireEvent.click(within(region).getByRole('button', { name: '「個人日誌（標準）」を直す' }));
    const dialog = await screen.findByRole('dialog', { name: '雛形を直す（個人日誌）' });
    const name = within(dialog).getByRole('textbox', { name: '雛形名' }) as HTMLInputElement;
    fireEvent.change(name, { target: { value: '個人日誌（直した名前）' } });
    row.updated_at = '2099-01-01T00:00:00';

    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('ほかの管理者が雛形を変えました');
    expect(name.value).toBe('個人日誌（直した名前）');
    expect(row.template_name).toBe('個人日誌（標準）');

    await waitFor(() => expect((within(dialog).getByRole('button', { name: '保存する' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(row.template_name).toBe('個人日誌（直した名前）');
    // あとのテストが元の名前で探すので戻す
    row.template_name = '個人日誌（標準）';
  });

  it('記録種別ごとに並び、足す・消す（消すときは確かめる）', async () => {
    open();
    const region = await screen.findByRole('region', { name: '日誌の雛形' }, { timeout: 3000 });
    await waitFor(() => expect(within(region).getByText('個人日誌（標準）')).toBeTruthy());
    for (const label of ['個人日誌', 'クラス日誌', '週案・月案', 'ヒヤリハット']) {
      expect(within(region).getByRole('heading', { name: label, level: 3 })).toBeTruthy();
    }
    fireEvent.click(within(region).getByRole('button', { name: '雛形を足す（個人日誌）' }));
    const dialog = await screen.findByRole('dialog', { name: '雛形を足す（個人日誌）' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '雛形名' }), { target: { value: '受入の雛形' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: '本文' }), { target: { value: '【きょうのようす】\n' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(within(region).getByText('受入の雛形')).toBeTruthy());

    fireEvent.click(within(region).getByRole('button', { name: '「受入の雛形」を消す' }));
    const confirm = await screen.findByRole('dialog', { name: '雛形を消す' });
    expect(within(confirm).getByText(TEMPLATE_TEXT.deleteConfirm)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: '消す' }));
    await waitFor(() => expect(within(region).queryByText('受入の雛形')).toBeNull());
  });
});
