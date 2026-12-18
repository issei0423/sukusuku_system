// @vitest-environment jsdom
/*
 * チャット・保護者ホームの画面：宛先の表示・送ったあとの結果と「取り消す」・「〇〇の園とのやりとり」・「チャット・お知らせ」の区画
 * （GitHub Issue #454、受け入れテスト 03-002・03-003・03-004・03-005・03-007・03-009）
 * 典拠：詳細設計書「チャット画面（職員・保護者）」(2-9 (5)・(6))・「保護者ホーム（「きょう」）」(2-5)、
 *      図/画面詳細図「チャット画面（職員）」(4-1) 項目19・25、同「チャット画面（保護者）」(4-2) 項目1、同「保護者ホーム」(2-7) 項目10・13・17、
 *      基本設計書「メッセージ一覧」(4-12)「送ったあと」「保護者が未登録」
 *
 * 相手はモック（api/mock.ts）。規則はデータ層のテスト（chatRecipient.test.ts）が確かめる。ここは画面の出し方と動きを確かめる。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import * as db from '../src/api/mockDb';
import { clearNotice } from '../src/components/feedback';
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

function open(path: string, u: SessionUser) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={u}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

// 結果の表示（notify）は部品の外に持つので、前のテストの表示を残さない
afterEach(() => { cleanup(); clearNotice(); });

const channel = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('button.channel'))
  .find((b) => b.textContent?.includes(name));
const openChannel = async (name: string) => {
  /*
   * 一覧が出た直後は、画面がまだ最初のチャンネルを開く前のことがある。その途中で押すと、あとから最初のチャンネルへ
   * 上書きされ、押したチャンネルが開かないことがある（負荷の高い CI で落ちた）。最初のチャンネルが開いて落ち着いてから押す
   */
  await waitFor(() => {
    expect(channel(name)).toBeTruthy();
    expect(document.querySelector('button.channel.current')).toBeTruthy();
  }, { timeout: WAIT_MS });
  fireEvent.click(channel(name)!);
  await waitFor(() => expect(channel(name)!.classList.contains('current')).toBe(true), { timeout: WAIT_MS });
};
const recipientBadge = () => document.querySelector<HTMLElement>('.recipient-badge');

describe('職員：宛先の表示（RecipientBadge）', () => {
  it('個人チャット：園児名とクラス、届く保護者の続柄。「保護者 n 名にも届きます」の知らせは出さない', async () => {
    open('/staff/chat', teacher);
    await openChannel('西田 太郎');
    await waitFor(() => expect(recipientBadge()).toBeTruthy(), { timeout: WAIT_MS });
    expect(recipientBadge()!.textContent).toContain('西田 太郎（さくら組）');
    expect(recipientBadge()!.textContent).toMatch(/に届きます$/);
    expect(document.body.textContent).not.toContain('名にも届きます');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('クラスグループは「さくら組の4家庭に届きます」、園チャットは「園全体の4家庭に届きます」', async () => {
    open('/staff/chat', teacher);
    await openChannel('さくら組');
    await waitFor(() => expect(recipientBadge()?.textContent).toContain('さくら組の4家庭に届きます'), { timeout: WAIT_MS });
    cleanup();
    open('/staff/chat', user(1, '1', 'nishida@hoiku.example.jp', '西田 拓也', { staff_id: 'S001' }));
    await openChannel('園全体');
    await waitFor(() => expect(recipientBadge()?.textContent).toContain('園全体の4家庭に届きます'), { timeout: WAIT_MS });
  });

  it('職員だけのチャンネルでは、宛先の表示の代わりに「このチャンネルは職員だけが読みます。」', async () => {
    open('/staff/chat', teacher);
    await openChannel('職員');
    await screen.findByText('このチャンネルは職員だけが読みます。', {}, { timeout: WAIT_MS });
    expect(recipientBadge()).toBeNull();
  });
});

describe('職員：送ったあとの結果の表示', () => {
  it('保護者が参加するチャンネルへ送ると「送りました。保護者が見られる状態です。」と「取り消す」が出る。押すといま読んでいる家庭の数を確かめる窓が開く', async () => {
    open('/staff/chat', teacher);
    await openChannel('西田 太郎');
    await waitFor(() => expect(recipientBadge()).toBeTruthy(), { timeout: WAIT_MS });
    fireEvent.change(screen.getByPlaceholderText('メッセージを入力'), { target: { value: '結果の表示 03-005' } });
    fireEvent.click(screen.getByRole('button', { name: '送信' }));
    const toast = await waitFor(() => {
      const t = screen.getAllByRole('status').find((x) => x.textContent?.includes('送りました。保護者が見られる状態です。'));
      expect(t).toBeTruthy();
      return t!;
    }, { timeout: WAIT_MS });
    fireEvent.click(within(toast).getByRole('button', { name: '取り消す' }));
    const dialog = await screen.findByRole('dialog', {}, { timeout: WAIT_MS });
    await waitFor(() => expect(dialog.textContent).toMatch(/いま保護者 \d+ 家庭（\d+ 名）が読んでいます/), { timeout: WAIT_MS });
  });

  it('保護者がまだ登録していない園児なら「送りました。保護者が登録すると読めます。」。宛先の表示も「まだ保護者が登録していません（登録すると読めます）」', async () => {
    const links = db.guardianChildren.filter((g) => g.child_id === 'C001');
    const saved = links.map((g) => g.link_status);
    links.forEach((g) => { g.link_status = '2'; });
    try {
      open('/staff/chat', teacher);
      await openChannel('西田 太郎');
      await waitFor(() => expect(recipientBadge()?.textContent).toContain('まだ保護者が登録していません（登録すると読めます）'), { timeout: WAIT_MS });
      fireEvent.change(screen.getByPlaceholderText('メッセージを入力'), { target: { value: '結果の表示 03-009' } });
      fireEvent.click(screen.getByRole('button', { name: '送信' }));
      await waitFor(() => {
        expect(screen.getAllByRole('status').some((x) => x.textContent?.includes('送りました。保護者が登録すると読めます。'))).toBe(true);
      }, { timeout: WAIT_MS });
    } finally {
      links.forEach((g, i) => { g.link_status = saved[i]; });
    }
  });

  it('職員だけのチャンネルへ送っても、保護者向けの結果の表示は出さない', async () => {
    open('/staff/chat', teacher);
    await openChannel('職員');
    await screen.findByText('このチャンネルは職員だけが読みます。', {}, { timeout: WAIT_MS });
    fireEvent.change(screen.getByPlaceholderText('メッセージを入力'), { target: { value: '職員だけ 03-004' } });
    fireEvent.click(screen.getByRole('button', { name: '送信' }));
    await screen.findByText('職員だけ 03-004', { selector: '.bubble' }, { timeout: WAIT_MS });
    expect(document.body.textContent).not.toContain('送りました。保護者が');
  });
});

describe('保護者：〇〇の園とのやりとり', () => {
  it('チャンネル一覧の個人チャットは、園児が1人でも「西田 太郎の園とのやりとり」（「担任の先生とのやりとり」ではない）', async () => {
    open('/guardian/chat', nishida);
    await screen.findByRole('button', { name: /西田 太郎の園とのやりとり/ }, { timeout: WAIT_MS });
    expect(screen.queryByText(/担任の先生とのやりとり/)).toBeNull();
  });
});

describe('保護者ホーム：個人チャットの入口と「チャット・お知らせ」の区画', () => {
  it('園児の区画に「西田 太郎の園とのやりとり」があり、押すとその園児の個人チャットを開いた状態でチャット画面へ行く', async () => {
    open('/guardian', nishida);
    const link = await screen.findByRole('link', { name: /西田 太郎の園とのやりとり/ }, { timeout: WAIT_MS });
    expect(link.getAttribute('href')).toBe('/guardian/chat?room=6');
    expect(link.closest('[aria-label$="のきょう"]')).toBeTruthy();
    fireEvent.click(link);
    await screen.findByRole('heading', { level: 1, name: '西田 太郎の園とのやりとり' }, { timeout: WAIT_MS });
    expect(screen.getByPlaceholderText('メッセージを入力')).toBeTruthy();
  });

  it('区画の下に「チャット・お知らせ」（開く）と「園からの配布物を見る」を置く。連絡帳を開く・成長の記録の行は置かない', async () => {
    open('/guardian', nishida);
    const heading = await screen.findByRole('heading', { name: 'チャット・お知らせ' }, { timeout: WAIT_MS });
    const section = heading.closest('section')!;
    expect(within(section).getByRole('link', { name: 'チャット・お知らせを開く' }).getAttribute('href')).toBe('/guardian/chat');
    expect(within(section).getByRole('link', { name: '園からの配布物を見る' }).getAttribute('href')).toBe('/guardian/handouts');
    expect(screen.queryByRole('link', { name: '連絡帳を開く' })).toBeNull();
    expect(screen.queryByRole('link', { name: '成長の記録' })).toBeNull();
    fireEvent.click(within(section).getByRole('link', { name: 'チャット・お知らせを開く' }));
    await screen.findByRole('heading', { level: 1, name: 'チャット・お知らせ' }, { timeout: WAIT_MS });
  });
});
