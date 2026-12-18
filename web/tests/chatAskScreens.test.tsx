// @vitest-environment jsdom
/*
 * チャット画面の「この連絡について園にたずねる」（閲覧のみの場から）と、引用の表示（GitHub Issue #454、受け入れテスト 03-011・03-012・03-014・03-015）
 * 典拠：詳細設計書「チャット画面（職員・保護者）」(2-9 (4)・(6)・(7))、図/画面詳細図「チャット画面（保護者・スマートフォン）」(4-2) 項目15・16・18、
 *      同「チャット画面（職員）」(4-1) 項目27、基本設計書「園にたずねる（閲覧のみの場から）」(4-7)
 *
 * 相手はモック（api/mock.ts）。規則はデータ層のテスト（chatAsk.test.ts）が確かめる。ここは画面の出し方と動きを確かめる。
 * mockDb の中身は同じファイルのテストどうしで使い回されるため、順に読むと前のテストの書き込みが残る。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, display_name: string,
  extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', '鈴木 浩之', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const admin = user(1, '1', 'nishida@hoiku.example.jp', '西田', { staff_id: 'S001' });
const nishida = user(6, '3', 'nishida.t@example.jp', '西田 拓也', { guardian_id: 'G001' });

const NOTICE = 'こちらは園からのお知らせです。返信はできません。このお知らせについては「この連絡について園にたずねる」からお送りください。';
const ASK = 'この連絡について園にたずねる';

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
  await waitFor(() => expect(rowOf(body)).toBeTruthy(), { timeout: 3000 });
  return rowOf(body)!;
};
const roomButton = (label: string) => waitFor(() => {
  const b = Array.from(document.querySelectorAll<HTMLButtonElement>('button.guardian-room-link'))
    .find((x) => x.textContent?.includes(label));
  expect(b).toBeTruthy();
  return b!;
}, { timeout: 3000 });
const askButtons = () => screen.queryAllByRole('button', { name: ASK });

describe('保護者の閲覧のみの場：案内と「この連絡について園にたずねる」', () => {
  it('園チャットにもクラスグループにも、設計の案内と、各メッセージの「たずねる」ボタンが出る（取り消したメッセージには出ない）', async () => {
    open('/guardian/chat', nishida);
    fireEvent.click(await roomButton('さくら組'));
    await findRow('9時に園庭でお願いします。');
    expect(document.body.textContent).toContain(NOTICE);
    expect(screen.queryByRole('textbox', { name: 'メッセージを入力' })).toBeNull();
    // さくら組には、取り消したメッセージが1件ある（ID 10 は別のチャンネル。ここは ID 2・3 の2件がたずねられる）
    const live = db.chatMessages.filter((m) => m.chat_room_id === 3 && !m.is_deleted).length;
    expect(askButtons()).toHaveLength(live);
    const row = await findRow('9時に園庭でお願いします。');
    expect(within(row).getByRole('button', { name: ASK })).toBeTruthy();
    // 取り消したメッセージには出さない
    await api.retract(teacher, 3);
    cleanup();
    open('/guardian/chat', nishida);
    fireEvent.click(await roomButton('さくら組'));
    await waitFor(() => expect(askButtons()).toHaveLength(live - 1), { timeout: 3000 });
  });

  it('押すと、同じ画面の中で個人チャットに切り替わり、入力欄の上に元のお知らせの冒頭と「引用を外す」が出る。送ると引用は入力欄から外れ、メッセージの上に出る', async () => {
    open('/guardian/chat', nishida);
    fireEvent.click(await roomButton('園からのお知らせ'));
    const row = await findRow('9月の献立表を掲示しました。ご確認ください。');
    fireEvent.click(within(row).getByRole('button', { name: ASK }));

    // 自児が1人なので、園児を選ぶ窓は出ない
    expect(screen.queryByRole('dialog')).toBeNull();
    const box = await screen.findByRole('textbox', { name: 'メッセージを入力' });
    const compose = box.closest('.guardian-message-compose') as HTMLElement;
    expect(compose.textContent).toContain('9月の献立表を掲示しました。ご確認ください。');
    expect(within(compose).getByRole('button', { name: '引用を外す' })).toBeTruthy();
    expect(document.activeElement).toBe(box);

    fireEvent.change(box, { target: { value: '受入テスト アレルギーの対応は？' } });
    fireEvent.click(within(compose).getByRole('button', { name: /送信/ }));
    const sent = await findRow('受入テスト アレルギーの対応は？');
    await waitFor(() => expect(sent.textContent).toContain('9月の献立表を掲示しました。ご確認ください。'));
    // 送ったあと、引用は入力欄から消える
    await waitFor(() => expect(within(compose).queryByRole('button', { name: '引用を外す' })).toBeNull());
    // 引用は本文の吹き出しの外（上）に出る
    expect(sent.querySelector('.bubble')?.textContent).toBe('受入テスト アレルギーの対応は？');
    expect(sent.querySelector('.quote-chip')).toBeTruthy();
  });

  it('「引用を外す」で、引用なしで送れる', async () => {
    open('/guardian/chat', nishida);
    fireEvent.click(await roomButton('園からのお知らせ'));
    const row = await findRow('9月の献立表を掲示しました。ご確認ください。');
    fireEvent.click(within(row).getByRole('button', { name: ASK }));
    const box = await screen.findByRole('textbox', { name: 'メッセージを入力' });
    const compose = box.closest('.guardian-message-compose') as HTMLElement;
    fireEvent.click(within(compose).getByRole('button', { name: '引用を外す' }));
    expect(within(compose).queryByRole('button', { name: '引用を外す' })).toBeNull();
    fireEvent.change(box, { target: { value: '受入テスト 引用なし' } });
    fireEvent.click(within(compose).getByRole('button', { name: /送信/ }));
    const sent = await findRow('受入テスト 引用なし');
    expect(sent.querySelector('.quote-chip')).toBeNull();
  });

  it('個人チャットを開いたとき、引用の元が取り消されていれば「取り消されたメッセージ」と出す', async () => {
    // 前のテストで、園全体の ID 1 を引用した「受入テスト アレルギーの対応は？」がある。元を取り消す
    await api.retract(admin, 1);
    open('/guardian/chat', nishida);
    fireEvent.click(await roomButton('西田 太郎の園とのやりとり'));
    const row = await findRow('受入テスト アレルギーの対応は？');
    await waitFor(() => expect(row.querySelector('.quote-chip')?.textContent).toBe('取り消されたメッセージ'));
    expect(row.textContent).not.toContain('9月の献立表');
  });

  it('きょうだいがいるときは、どのお子さまのことでたずねるかを園児名で選ばせる', async () => {
    const room = db.chatRooms.find((r) => r.room_type === '4' && r.child_id === 'C013')!.chat_room_id;
    db.guardianChildren.push({ guardian_id: 'G001', child_id: 'C013', relationship: '父', link_status: '1', linked_at: '2026-04-01T09:00:00', ended_at: null });
    db.chatMembers.push({ chat_room_id: room, account_id: 6, joined_at: '2026-04-01T09:00:00', left_at: null });
    try {
      db.chatMessages.push({
        chat_message_id: 95000, chat_room_id: 1, sender_account_id: 1, body: '受入テスト 参観のお知らせ', source_type: '1', source_id: null,
        sent_at: '2026-09-01T10:00:00', edited_at: null, is_deleted: false, deleted_at: null, deleted_account_id: null,
      });
      open('/guardian/chat', nishida);
      fireEvent.click(await roomButton('園からのお知らせ'));
      const target = await findRow('受入テスト 参観のお知らせ');
      fireEvent.click(within(target).getByRole('button', { name: ASK }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain('どのお子さまのことでたずねますか');
      // 年上の子（井上 空）から並ぶ
      expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['井上 空', '西田 太郎', 'やめる']);
      fireEvent.click(within(dialog).getByRole('button', { name: '井上 空' }));
      const box = await screen.findByRole('textbox', { name: 'メッセージを入力' });
      const compose = box.closest('.guardian-message-compose') as HTMLElement;
      expect(compose.textContent).toContain('受入テスト 参観のお知らせ');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.querySelector('.guardian-chat-thread h1')?.textContent).toContain('井上 空');
    } finally {
      db.chatMembers.splice(db.chatMembers.findIndex((m) => m.chat_room_id === room && m.account_id === 6), 1);
      db.guardianChildren.splice(db.guardianChildren.findIndex((g) => g.guardian_id === 'G001' && g.child_id === 'C013'), 1);
      db.chatMessages.splice(db.chatMessages.findIndex((m) => m.chat_message_id === 95000), 1);
    }
  });

  it('猶予期間中など、たずねられる個人チャットが無いときは、ボタンを出さない', async () => {
    const link = db.guardianChildren.find((g) => g.guardian_id === 'G001' && g.child_id === 'C001')!;
    link.link_status = '3';
    try {
      open('/guardian/chat', nishida);
      fireEvent.click(await roomButton('さくら組'));
      await findRow('9時に園庭でお願いします。').catch(() => null);
      await waitFor(() => expect(document.querySelectorAll('.msg').length).toBeGreaterThan(0), { timeout: 3000 });
      expect(askButtons()).toHaveLength(0);
    } finally { link.link_status = '1'; }
  });
});

describe('職員の画面：引用の表示と、元のチャンネルへ移る動き', () => {
  it('「〇〇のお知らせについて」と元の冒頭が出て、押すと元のチャンネルのそのメッセージへ移る。取り消されていれば「取り消されたメッセージ」', async () => {
    // 保護者が、さくら組の「明日の遠足の集合時間…」を引用して聞く
    const sent = await api.send(nishida, 6, '受入テスト 集合場所は？', undefined, { quote_message_id: 2 });
    expect(sent.chat_message_id).toBeGreaterThan(0);
    open('/staff/chat?room=6', teacher);
    const row = await findRow('受入テスト 集合場所は？');
    const chip = row.querySelector<HTMLElement>('.quote-chip')!;
    expect(chip.textContent).toContain('さくら組のお知らせについて');
    expect(chip.textContent).toContain('明日の遠足の集合時間ですが、9時でよろしいでしょうか。');

    fireEvent.click(within(chip).getByRole('button', { name: /さくら組のお知らせについて/ }));
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 }).some((h) => h.textContent?.startsWith('さくら組'))).toBe(true), { timeout: 3000 });
    await findRow('明日の遠足の集合時間ですが、9時でよろしいでしょうか。');
    cleanup();

    // 元が取り消されたら（ID 2 は別の職員が送ったものなので、管理者が削除する）
    await api.retract(admin, 2);
    open('/staff/chat?room=6', teacher);
    const again = await findRow('受入テスト 集合場所は？');
    await waitFor(() => expect(again.querySelector('.quote-chip')?.textContent).toContain('取り消されたメッセージ'));
    expect(again.querySelector('.quote-chip')?.textContent).toContain('さくら組のお知らせについて');
  });
});
