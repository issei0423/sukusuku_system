// @vitest-environment jsdom
/*
 * 発達チェック入力画面：下書きの開き直し・定型文・宛先・確定のあとの結果の文
 * 典拠：図/画面詳細図「発達チェック入力画面」(6-2) 項目3・4・14・15、詳細設計書「職員の画面から成長の記録へ届けるもの」(2-12 (2))、
 *      基本設計書「メッセージ一覧」(4-12)。GitHub Issue #306・#270 の 1・6
 *
 * 画面はモック（api/mock.ts）が相手。時計は今日の 18:00（tests/setup-clock.ts）。
 * 吉田 心春（C010。紐づく保護者がいない）・西田 太郎（C001。父が紐づく）。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import type { SessionUser } from '../src/api/types';
import * as db from '../src/api/mockDb';
import { addDays, ageInMonths, today } from '../src/api/util';
import { api } from '../src/api/client';

const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={teacher}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

const demoChecks = new Set(db.developmentChecks.map((c) => c.development_check_id));
afterEach(() => {
  cleanup();
  const added = new Set(db.developmentChecks.filter((c) => !demoChecks.has(c.development_check_id)).map((c) => c.development_check_id));
  for (let i = db.developmentResults.length - 1; i >= 0; i--) {
    if (added.has(db.developmentResults[i].development_check_id)) db.developmentResults.splice(i, 1);
  }
  for (let i = db.developmentChecks.length - 1; i >= 0; i--) {
    if (added.has(db.developmentChecks[i].development_check_id)) db.developmentChecks.splice(i, 1);
  }
});

const messageBox = () => screen.findByRole('textbox', { name: '保護者へのひとこと（成長の記録に届きます）' }, { timeout: 3000 }) as Promise<HTMLTextAreaElement>;
const dateBox = async () => (await screen.findByLabelText('実施日', undefined, { timeout: 3000 })) as HTMLInputElement;

describe('下書きの開き直し（#306）', () => {
  it('下書きがあれば、その実施日と、その日の月齢の区分で開く。本日には戻らない', async () => {
    // 実施日を、本日と区分が違う日にする（誕生日はデモデータの日付ずらしで動くので、デモデータから引く）
    const birth = db.children.find((c) => c.child_id === 'C010')!.birth_date;
    const now = ageInMonths(birth, today());
    const old = addDays(today(), -200);
    const oldMonths = ageInMonths(birth, old);
    const oldCategory = api.categoryFor(oldMonths)!.category_name;
    expect(oldCategory).not.toBe(api.categoryFor(now)!.category_name);
    await api.saveCheck(teacher, 'C010', old, [], '', '1');
    open('/staff/growth/dev/C010');
    expect((await dateBox()).value).toBe(old);
    await waitFor(() => expect(document.body.textContent).toContain(`発達過程区分：${oldCategory}（月齢 ${oldMonths} か月`), { timeout: 3000 });
  });

  it('下書きが無ければ、実施日の初期値は本日', async () => {
    open('/staff/growth/dev/C010');
    expect((await dateBox()).value).toBe(today());
  });

  it('下書きがあっても、利用者が選び直した実施日は保つ', async () => {
    const old = addDays(today(), -200);
    await api.saveCheck(teacher, 'C010', old, [], '', '1');
    open('/staff/growth/dev/C010');
    const box = await dateBox();
    expect(box.value).toBe(old);
    fireEvent.change(box, { target: { value: today() } });
    const now = ageInMonths(db.children.find((c) => c.child_id === 'C010')!.birth_date, today());
    await waitFor(() => expect(document.body.textContent).toContain(`月齢 ${now} か月`), { timeout: 3000 });
    expect((await dateBox()).value).toBe(today());
  });
});

describe('前回の記録と並べて表示する（画面詳細図 6-2 項目7・8）', () => {
  it('外すと、前回の実施日・月齢も消える。入れると戻る', async () => {
    // 西田 太郎（C001）には確定した前回の記録がある
    open('/staff/growth/dev/C001');
    await dateBox();
    const toggle = (await screen.findByRole('checkbox', { name: '前回の記録と並べて表示する' }, { timeout: 3000 })) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await waitFor(() => expect(document.body.textContent).toMatch(/前回：\d{4}\/\d{2}\/\d{2}/), { timeout: 3000 });
    fireEvent.click(toggle);
    expect(document.body.textContent).not.toMatch(/前回：\d{4}\/\d{2}\/\d{2}/);
    fireEvent.click(toggle);
    expect(document.body.textContent).toMatch(/前回：\d{4}\/\d{2}\/\d{2}/);
  });
});

describe('保護者へのひとこと：定型文と宛先（#270 の 1）', () => {
  it('「定型文」で「園から」の候補を選ぶと、欄の終わりへ足す', async () => {
    open('/staff/growth/dev/C001');
    const box = await messageBox();
    fireEvent.change(box, { target: { value: 'きょうは ' } });
    fireEvent.click(screen.getByRole('button', { name: '定型文' }));
    const dialog = await screen.findByRole('dialog', undefined, { timeout: 3000 });
    fireEvent.click(await within(dialog).findByRole('button', { name: '明日もよろしくお願いします。' }, { timeout: 3000 }));
    expect(box.value).toBe('きょうは 明日もよろしくお願いします。');
  });

  it('宛先は、ひとこと欄が空の間は出さず、文を書くと園児名と届く保護者の続柄を出す。保護者がいなければ未登録と出す', async () => {
    open('/staff/growth/dev/C001');
    const box = await messageBox();
    expect(screen.queryByRole('note', { name: '宛先' })).toBeNull();
    fireEvent.change(box, { target: { value: 'こんにちは' } });
    const note = await screen.findByRole('note', { name: '宛先' }, { timeout: 3000 });
    expect(note.textContent).toContain('西田 太郎');
    expect(note.textContent).toContain('父に届きます');
    fireEvent.change(box, { target: { value: '   ' } });
    expect(screen.queryByRole('note', { name: '宛先' })).toBeNull();
    cleanup();

    open('/staff/growth/dev/C010');
    fireEvent.change(await messageBox(), { target: { value: 'こんにちは' } });
    const note2 = await screen.findByRole('note', { name: '宛先' }, { timeout: 3000 });
    expect(note2.textContent).toContain('吉田 心春');
    expect(note2.textContent).toContain('まだ保護者が登録していません');
  });
});

describe('確定のあとの結果の文（#270 の 6）', () => {
  const confirmWith = async (path: string, message: string) => {
    open(path);
    fireEvent.change(await messageBox(), { target: { value: message } });
    fireEvent.click(screen.getByRole('button', { name: '確定する' }));
    const go = await screen.findByRole('button', { name: 'このまま確定する' }, { timeout: 3000 }).catch(() => null);
    if (go) fireEvent.click(go);
  };

  it('保護者がいない園児に届くものがあるとき：確定しました。保護者が登録すると読めます。', async () => {
    await confirmWith('/staff/growth/dev/C010', 'こんにちは');
    await screen.findByText('確定しました。保護者が登録すると読めます。', undefined, { timeout: 3000 });
  });

  it('保護者がいる園児に届くものがあるとき：確定しました。保護者が見られる状態です。', async () => {
    await confirmWith('/staff/growth/dev/C001', 'こんにちは');
    await screen.findByText('確定しました。保護者が見られる状態です。', undefined, { timeout: 3000 });
  });

  it('届くものが無いとき：確定しました。（「取り消す」は添えない）', async () => {
    open('/staff/growth/dev/C001');
    await messageBox();
    fireEvent.click(screen.getByRole('button', { name: '確定する' }));
    fireEvent.click(await screen.findByRole('button', { name: 'このまま確定する' }, { timeout: 3000 }));
    const toast = await screen.findByText('確定しました。', undefined, { timeout: 3000 });
    expect(toast).toBeTruthy();
    expect(screen.queryByRole('button', { name: '取り消す' })).toBeNull();
  });
});
