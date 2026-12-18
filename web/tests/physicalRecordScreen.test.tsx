// @vitest-environment jsdom
/*
 * 身体記録画面の入力の誤り・保護者へ届く旨・登録の結果の文・削除・免責・性別が未回答のとき
 * （受け入れテスト 05-021・05-022・05-027・05-030・05-033・05-I001・05-I002・05-I005・05-I007、GitHub Issue #454）
 * 典拠：基本設計書.md「入力項目の制約値とメッセージ一覧」(4-12) の身体測定・免責表示・「成長グラフの表示」(4-9) の縮退動作、
 *      図/画面詳細図.md「身体記録画面」(6-4) 項目6・7・14・15、詳細設計書.md「職員の画面から成長の記録へ届けるもの」(2-12)、
 *      ナレッジ/決定事項.md 2026-12-11
 *
 * 文言は設計書から文字で持つ（messages.ts の定数を使わない）。API の規則は tests/napPhysical.test.ts が確かめる。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

/*
 * 画面の描き直しを待つ上限。全部のテストを並べて回す CI では、この画面の読み込みが3秒を超えることがあり
 * （本線でも同じファイルが 3.7 秒のことも 6 秒のこともある）、園児を選んだあとの見出しが間に合わずに落ちた。
 * 待つ上限だけを延ばす。確かめる内容は変えない。1つのテストの上限も、その待ちを入れられる長さにする
 */
const WAIT_MS = 10000;
vi.setConfig({ testTimeout: 30000 });

const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};
const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

function open(user: SessionUser) {
  return render(
    <MemoryRouter initialEntries={['/staff/growth/physical']}>
      <SessionProvider initialUser={user}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

const heightInput = () => screen.getByLabelText('身長（cm）') as HTMLInputElement;
const weightInput = () => screen.getByLabelText('体重（kg）') as HTMLInputElement;
const rowsOf = (childId: string) => db.physicalRecords.filter((r) => r.child_id === childId && !r.is_deleted);

async function pickChild(name: string) {
  await waitFor(() => expect(screen.getByRole('button', { name: new RegExp(name) })).toBeTruthy(), { timeout: WAIT_MS });
  fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
  await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: new RegExp(name) })).toBeTruthy(), { timeout: WAIT_MS });
  // 選んだ園児の記録を読み込んで入力欄を初期化するまで待つ。画面は読み込むあいだ前の園児の記録を残すため、描画の有無では見分けられない
  await new Promise((r) => setTimeout(r, 200));
}

beforeEach(() => { cleanup(); });
afterEach(() => { cleanup(); });

describe('身体記録画面の入力の誤り（受け入れテスト 05-I001・05-I002・05-I005・05-I007）', () => {
  it('身長・体重が空でも「登録する」は押せ、押すと欄の近くに「身長・体重は必須項目です。」を出す。入力した値は消さず、保存しない', async () => {
    open(teacher);
    await pickChild('山本 陽翔');
    const before = rowsOf('C011').length;
    fireEvent.change(weightInput(), { target: { value: '7.00' } });
    const button = screen.getByRole('button', { name: '登録する' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByText('身長・体重は必須項目です。')).toBeTruthy();
    expect(weightInput().value).toBe('7.00');
    expect(rowsOf('C011').length).toBe(before);

    // 体重が空のときも同じ。入力し直すと文は消える
    fireEvent.change(weightInput(), { target: { value: '' } });
    fireEvent.change(heightInput(), { target: { value: '65.0' } });
    expect(screen.queryByText('身長・体重は必須項目です。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText('身長・体重は必須項目です。')).toBeTruthy();
    expect(rowsOf('C011').length).toBe(before);
  });

  it('身長の小数第2位・体重の小数第3位は、丸めずに拒む（範囲外の確認にも進まない）', async () => {
    open(teacher);
    await pickChild('山本 陽翔');
    const before = rowsOf('C011').length;
    const digits = '身長は小数第1位まで、体重は小数第2位までで入力してください。';
    fireEvent.change(heightInput(), { target: { value: '65.55' } });
    fireEvent.change(weightInput(), { target: { value: '7.00' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText(digits)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'このまま登録する' })).toBeNull();

    fireEvent.change(heightInput(), { target: { value: '65.5' } });
    fireEvent.change(weightInput(), { target: { value: '7.255' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText(digits)).toBeTruthy();
    expect(rowsOf('C011').length).toBe(before);
  });

  it('範囲外は設計の文を出し、もう一度押すと登録できる', async () => {
    open(teacher);
    await pickChild('松本 咲良');
    fireEvent.change(heightInput(), { target: { value: '39.9' } });
    fireEvent.change(weightInput(), { target: { value: '7.00' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText('入力値が通常の範囲外です。測定値に誤りがないか確認してください。')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/異常値/);
    fireEvent.click(screen.getByRole('button', { name: 'このまま登録する' }));
    await waitFor(() => expect(rowsOf('C012').some((r) => r.height_cm === 39.9)).toBe(true), { timeout: WAIT_MS });
  });

  it('測定日が空のときは、押すと「測定日は必須項目です。」を出す', async () => {
    open(teacher);
    await pickChild('中村 蓮');
    fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: '' } });
    fireEvent.change(heightInput(), { target: { value: '65.0' } });
    fireEvent.change(weightInput(), { target: { value: '7.00' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText('測定日は必須項目です。', undefined, { timeout: WAIT_MS })).toBeTruthy();
  });
});

describe('身体記録画面の登録の結果・届く旨・免責（受け入れテスト 05-021・05-022・05-030）', () => {
  it('「登録すると、保護者の成長の記録に届きます」と免責を出し、登録の結果は「登録しました。保護者が見られる状態です。」', async () => {
    open(teacher);
    await pickChild('加藤 大和');
    expect(screen.getByText('登録すると、保護者の成長の記録に届きます')).toBeTruthy();
    expect(screen.getByText('本グラフは発育把握の目安であり、発育の判定・診断を行うものではありません。')).toBeTruthy();
    fireEvent.change(heightInput(), { target: { value: '75.0' } });
    fireEvent.change(weightInput(), { target: { value: '9.50' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText('登録しました。保護者が見られる状態です。', undefined, { timeout: WAIT_MS })).toBeTruthy();
  });

  it('共有範囲の身体測定が「共有しない」なら、「保護者には届きません（共有範囲の設定）」と「登録しました。」', async () => {
    const row = db.settings.find((s) => s.setting_key === 'growth.share_physical')!;
    row.setting_value = '0';
    try {
      open(teacher);
      await pickChild('吉田 心春');
      expect(screen.getByText('保護者には届きません（共有範囲の設定）')).toBeTruthy();
      expect(screen.queryByText('登録すると、保護者の成長の記録に届きます')).toBeNull();
      fireEvent.change(heightInput(), { target: { value: '75.0' } });
      fireEvent.change(weightInput(), { target: { value: '9.50' } });
      fireEvent.click(screen.getByRole('button', { name: '登録する' }));
      expect(await screen.findByText('登録しました。', undefined, { timeout: WAIT_MS })).toBeTruthy();
    } finally {
      row.setting_value = '1';
    }
  });
});

describe('身体記録画面の性別が未回答のとき（受け入れテスト 05-027）', () => {
  it('帯を描かず、「性別が未回答のため成長曲線を表示できません」を出す', async () => {
    const child = db.children.find((c) => c.child_id === 'C006')!;
    const sex = child.sex;
    child.sex = '9';
    try {
      open(admin);
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'クラス' })).toBeTruthy(), { timeout: WAIT_MS });
      await pickChild(child.child_name);
      expect(await screen.findByText('性別が未回答のため成長曲線を表示できません')).toBeTruthy();
    } finally {
      child.sex = sex;
    }
  });
});

describe('身体記録画面の過去の記録の削除（受け入れテスト 05-033）', () => {
  it('管理者の行に「削除」があり、確認ダイアログで確かめると論理削除する。一般には出さない', async () => {
    const childId = 'C002';
    const saved = db.physicalRecords.find((r) => r.child_id === childId && !r.is_deleted)!;
    expect(saved).toBeTruthy();
    // 一般には出ない
    open(teacher);
    await pickChild('遠藤 花子');
    await waitFor(() => expect(screen.getByText('過去の記録')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /削除/ })).toBeNull();
    cleanup();

    open(admin);
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'クラス' })).toBeTruthy(), { timeout: WAIT_MS });
    const cls = db.classChildren.find((cc) => cc.child_id === childId)!.class_id;
    fireEvent.change(screen.getByRole('combobox', { name: 'クラス' }), { target: { value: String(cls) } });
    const name = db.children.find((c) => c.child_id === childId)!.child_name;
    await pickChild(name);
    const slash = saved.measured_on.replace(/-/g, '/');
    const rowOf = () => screen.queryAllByRole('row').find((r) => r.textContent?.includes(slash));
    await waitFor(() => expect(rowOf()).toBeTruthy(), { timeout: WAIT_MS });
    const row = rowOf()!;
    fireEvent.click(within(row).getByRole('button', { name: /削除/ }));
    const dialog = await screen.findByRole('dialog');
    expect(rowsOf(childId).some((r) => r.physical_record_id === saved.physical_record_id)).toBe(true);
    const ops = db.operationLogs.length;
    const buttons = within(dialog).getAllByRole('button', { name: /削除/ });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(rowsOf(childId).some((r) => r.physical_record_id === saved.physical_record_id)).toBe(false), { timeout: WAIT_MS });
    expect(db.operationLogs.length).toBeGreaterThan(ops);
    expect(db.operationLogs[0].function_type).toBe('5');
    expect(db.operationLogs[0].operation_type).toBe('4');
    await waitFor(() => expect(rowOf()).toBeUndefined(), { timeout: WAIT_MS });
  });
});

describe('園児の一覧が出た直後に園児を押したとき', () => {
  it('一覧が出た描画のすぐあとに押した園児が、最初の園児を開く処理に上書きされずに選ばれる', async () => {
    /*
     * 画面は、一覧が届くと「最初の園児を開く」処理を描画のあとに走らせる。一覧が出た直後（その処理が走る前）に押すと、
     * 押した選択があとから最初の園児で上書きされた（負荷の高い CI で「山本 陽翔」の見出しが出ずに落ちた）。
     * 一覧のボタンが DOM に現れた瞬間に押して、その順を確実に起こす
     */
    const name = '山本 陽翔';
    const target = new RegExp(name);
    const observer = new MutationObserver(() => {
      const b = screen.queryAllByRole('button', { name: target })[0];
      if (b) { observer.disconnect(); fireEvent.click(b); }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      open(teacher);
      await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: target })).toBeTruthy(), { timeout: WAIT_MS });
      // そのあと最初の園児へ戻らない
      await new Promise((r) => setTimeout(r, 300));
      expect(screen.getByRole('heading', { level: 2, name: target })).toBeTruthy();
    } finally { observer.disconnect(); }
  });
});
