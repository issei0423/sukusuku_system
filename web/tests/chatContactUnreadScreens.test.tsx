// @vitest-environment jsdom
/*
 * 連絡帳画面の「この日の連絡帳について園にたずねる」と、チャット画面の連絡帳の引用、職員の「まだ読んでいない家庭」の窓
 * （GitHub Issue #454、受け入れテスト 02-041・03-016・03-020・03-021）
 * 典拠：詳細設計書「連絡帳画面（保護者）」(2-6 (7))・「チャット画面（職員・保護者）」(2-9 (3)・(4)・(7))、図/画面詳細図「連絡帳画面」(8-3) 項目18、
 *      同「チャット画面（職員）」(4-1) 項目22・27、基本設計書「園にたずねる」(4-5)・「既読確認」(4-7)
 *
 * 相手はモック（api/mock.ts）。規則はデータ層のテスト（chatContactUnread.test.ts）が確かめる。ここは画面の出し方と動きを確かめる。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import * as db from '../src/api/mockDb';
import { today } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

/*
 * 画面の描き直しを待つ上限。全部のテストを並べて回す CI では、画面の読み込みが3秒を超えることがあり（普段は 0.1〜0.5 秒）、
 * 待つ上限の3秒で落ちた。待つ上限だけを延ばす。確かめる内容は変えない。1つのテストの上限も、その待ちを入れられる長さにする
 */
const WAIT_MS = 10000;
vi.setConfig({ testTimeout: 30000 });

const user = (account_id: number, role: '1' | '2' | '3', email: string, display_name: string,
  extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', '鈴木 浩之', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const nishida = user(6, '3', 'nishida.t@example.jp', '西田 拓也', { guardian_id: 'G001' });

const ASK = 'この日の連絡帳について園にたずねる';
const [, MM, DD] = today().split('-').map(Number);
const CHIP = `${MM}月${DD}日の連絡帳について`;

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
  await waitFor(() => expect(rowOf(body)).toBeTruthy(), { timeout: WAIT_MS });
  return rowOf(body)!;
};
const askLink = () => screen.queryByRole('link', { name: ASK }) ?? screen.queryByRole('button', { name: ASK });

describe('保護者の連絡帳画面：この日の連絡帳について園にたずねる', () => {
  it('押すと、その園児の個人チャットが開き、入力欄の上に「n月d日の連絡帳について」と「引用を外す」が出る。送ると、メッセージの上に引用が付き、入力欄から外れる', async () => {
    open('/guardian/contact/C001', nishida);
    await waitFor(() => expect(askLink()).toBeTruthy(), { timeout: WAIT_MS });
    fireEvent.click(askLink()!);

    const box = await screen.findByRole('textbox', { name: 'メッセージを入力' }, { timeout: WAIT_MS });
    const compose = box.closest('.guardian-message-compose') as HTMLElement;
    expect(compose.textContent).toContain(CHIP);
    expect(within(compose).getByRole('button', { name: '引用を外す' })).toBeTruthy();
    // 入力欄への移動は、入力欄が出たあとの描画の後始末（useEffect）で行う。出た直後に確かめると、まだ移っていないことがある
    await waitFor(() => expect(document.activeElement).toBe(box), { timeout: WAIT_MS });

    fireEvent.change(box, { target: { value: '受入テスト 連絡帳の質問' } });
    fireEvent.click(within(compose).getByRole('button', { name: /送信/ }));
    const sent = await findRow('受入テスト 連絡帳の質問');
    await waitFor(() => expect(sent.querySelector('.quote-chip')?.textContent).toContain(CHIP), { timeout: WAIT_MS });
    await waitFor(() => expect(within(compose).queryByRole('button', { name: '引用を外す' })).toBeNull(), { timeout: WAIT_MS });
    // 引用は本文の吹き出しの外（上）に出る
    expect(sent.querySelector('.bubble')?.textContent).toBe('受入テスト 連絡帳の質問');
  });

  it('quote_date の無い ?room= で開き直した（再読み込みした）個人チャットは、そのまま開き、引用は入力欄に付き直さない', async () => {
    open('/guardian/chat?room=6', nishida);
    const box = await screen.findByRole('textbox', { name: 'メッセージを入力' }, { timeout: WAIT_MS });
    const compose = box.closest('.guardian-message-compose') as HTMLElement;
    expect(within(compose).queryByRole('button', { name: '引用を外す' })).toBeNull();
    expect(compose.textContent).not.toContain(CHIP);
  });

  it('quote_date が日付の形でなければ、個人チャットは開くが引用は付けない', async () => {
    open('/guardian/chat?room=6&quote_date=あした', nishida);
    const box = await screen.findByRole('textbox', { name: 'メッセージを入力' }, { timeout: WAIT_MS });
    expect(within(box.closest('.guardian-message-compose') as HTMLElement).queryByRole('button', { name: '引用を外す' })).toBeNull();
  });

  it('猶予期間中（紐づけが有効でない）は、ボタンを出さない', async () => {
    const link = db.guardianChildren.find((g) => g.guardian_id === 'G001' && g.child_id === 'C001')!;
    link.link_status = '3';
    try {
      open('/guardian/contact/C001', nishida);
      await screen.findByRole('heading', { name: /の連絡帳/ }, { timeout: WAIT_MS });
      await new Promise((r) => setTimeout(r, 200));
      expect(askLink()).toBeNull();
    } finally {
      link.link_status = '1';
    }
  });
});

describe('職員のチャット画面', () => {
  it('連絡帳の引用が、メッセージの上に「n月d日の連絡帳について」と出て、押すとその園児の連絡帳（園児）画面へ移る', async () => {
    open('/staff/chat?room=6', teacher);
    const row = await findRow('受入テスト 連絡帳の質問');
    const chip = row.querySelector<HTMLElement>('.quote-chip')!;
    expect(chip.textContent).toContain(CHIP);
    fireEvent.click(within(chip).getByRole('button', { name: new RegExp(CHIP) }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('西田 太郎'), { timeout: WAIT_MS });
  });

  it('保護者の既読 n／m 名を押すと、まだ読んでいない家庭の窓が開く（見出し・園児名・保護者・電話のリンク。再送・催促は無い）', async () => {
    open('/staff/chat?room=3', teacher);
    const row = await findRow('9時に園庭でお願いします。');
    fireEvent.click(within(row).getByRole('button', { name: /保護者の既読/ }));
    const dialog = await screen.findByRole('dialog', {}, { timeout: WAIT_MS });
    await waitFor(() => expect(dialog.textContent).toContain('まだ読んでいない家庭（4 家庭）'), { timeout: WAIT_MS });
    for (const n of ['遠藤 花子', '村田 美咲', '久保田 陸', '西田 太郎']) expect(dialog.textContent).toContain(n);
    expect(dialog.querySelector('a[href^="tel:"]')).toBeTruthy();
    // 園児のよみの順（えんどう・くぼた・にしだ・むらた）
    const text = dialog.textContent ?? '';
    const pos = ['遠藤 花子', '久保田 陸', '西田 太郎', '村田 美咲'].map((n) => text.indexOf(n));
    expect(pos.every((p, i) => p >= 0 && (i === 0 || pos[i - 1] < p))).toBe(true);
    expect(within(dialog).queryByRole('button', { name: /再送|催促/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: WAIT_MS });
  });
});
