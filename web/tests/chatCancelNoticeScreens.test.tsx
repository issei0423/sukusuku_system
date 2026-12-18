// @vitest-environment jsdom
/*
 * 取り消し・削除の確認と「対応の記録がない取り消し」の一覧、掲載の知らせの種類の画面（GitHub Issue #454、受け入れテスト 03-028・03-030・03-038）
 * 典拠：図/画面詳細図「共通のダイアログと部品」(1-3) (4) 項目1・2、同「誤送信対応記録画面（管理者）」(4-4) 項目9、
 *      同「チャット画面（保護者・スマートフォン）」(4-2) 項目19、同「チャット画面（職員）」(4-1)
 *
 * 数え方はデータ層のテスト（chatCancelNotice.test.ts）が確かめる。ここは画面の出し方を確かめる。相手はモック（api/mock.ts）。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { clearNotice } from '../src/components/feedback';
import { now } from '../src/api/util';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, display_name: string,
  extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const admin = user(1, '1', 'nishida@hoiku.example.jp', '西田 拓也', { staff_id: 'S001' });
const teacher = user(3, '2', 'suzuki@hoiku.example.jp', '鈴木 浩之', { staff_id: 'S003', class_id: 1, class_name: 'さくら組' });
const murata = user(9, '3', 'murata.s@example.jp', '村田 真一', { guardian_id: 'G004' });

function open(path: string, u: SessionUser) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={u}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

async function settled() {
  await waitFor(() => {
    expect(document.body.textContent).not.toContain('読み込んでいます');
  }, { timeout: 3000 });
}

afterEach(() => { cleanup(); clearNotice(); });

const rowOf = (body: string) => Array.from(document.querySelectorAll<HTMLElement>('.msg'))
  .find((m) => m.querySelector('.bubble')?.textContent?.includes(body)) ?? null;
const findRow = async (body: string) => {
  await waitFor(() => expect(rowOf(body)).toBeTruthy(), { timeout: 3000 });
  return rowOf(body)!;
};
const openMenu = (row: HTMLElement) =>
  fireEvent.contextMenu(row.querySelector<HTMLElement>('.bubble')!, { button: 2, clientX: 120, clientY: 90 });
let seq = 96000;
const addRead = (messageId: number, accountId: number) =>
  db.chatReads.push({ chat_read_id: ++seq, chat_message_id: messageId, account_id: accountId, read_at: now() });

describe('取り消し・削除の確認（受け入れテスト 03-028・03-030）', () => {
  it('職員の取消：対象の要約（時刻・内容・園児名）と、いま読んでいる家庭の数を出す', async () => {
    const sent = await api.send(teacher, 8, 'D1 明日の持ち物は水筒です。');
    addRead(sent.chat_message_id, 9);
    open('/staff/chat?room=8', teacher);
    await settled();
    openMenu(await findRow('D1 明日の持ち物は水筒です。'));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.textContent).toContain('いま保護者 1 家庭（1 名）が読んでいます。取り消しても、読まれた内容は取り消せません。'));
    expect(dialog.textContent).toContain('D1 明日の持ち物は水筒です。');
    expect(dialog.textContent).toContain('村田 美咲');
  });

  it('管理者の削除：同じ文を出す。だれも読んでいなければ 0 家庭（0 名）', async () => {
    await api.send(teacher, 8, 'D2 まだ読まれていない連絡です。');
    open('/staff/chat?room=8', admin);
    await settled();
    openMenu(await findRow('D2 まだ読まれていない連絡です。'));
    fireEvent.click(screen.getByRole('button', { name: '削除' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.textContent).toContain('いま保護者 0 家庭（0 名）が読んでいます。'));
    expect(dialog.textContent).toContain('D2 まだ読まれていない連絡です。');
  });

  it('長い内容は先頭 40 文字で切る', async () => {
    const long = 'D3 ' + 'あ'.repeat(60);
    await api.send(teacher, 8, long);
    open('/staff/chat?room=8', teacher);
    await settled();
    openMenu(await findRow(long));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('D3 ' + 'あ'.repeat(37) + '…');
    expect(dialog.textContent).not.toContain('あ'.repeat(38));
  });
});

describe('誤送信対応記録画面の「対応の記録がない取り消し」（受け入れテスト 03-030）', () => {
  it('種類・チャンネル・送信者・読んでいた家庭の数を出す', async () => {
    const sent = await api.send(teacher, 8, 'D4 （誤送信）一覧に出す');
    addRead(sent.chat_message_id, 9);
    await api.retract(teacher, sent.chat_message_id);
    open('/staff/admin/misdelivery', admin);
    await settled();
    const headers = Array.from(document.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(headers).toEqual(expect.arrayContaining(['種類', 'チャンネルまたは園児', '送信者', '読んでいた家庭']));
    const row = Array.from(document.querySelectorAll<HTMLElement>('tbody tr'))
      .find((r) => r.textContent?.includes('対応を記録する') && r.textContent?.includes('村田 美咲'))!;
    expect(row.textContent).toContain('チャット');
    expect(row.textContent).toContain('鈴木 浩之');
    expect(row.textContent).toContain('1 家庭（1 名）');
  });
});

describe('誤送信への対応の記録のダイアログ（受け入れテスト 03-031）', () => {
  it('読まれている取り消しは、読んでいた家庭の数をシステムが入れ、受け取った家庭と情報が含まれていた園児の家庭への連絡を促す', async () => {
    const sent = await api.send(teacher, 8, 'D6 （誤送信）読まれた');
    addRead(sent.chat_message_id, 9);
    await api.retract(teacher, sent.chat_message_id);
    open('/staff/admin/misdelivery', admin);
    await settled();
    const row = Array.from(document.querySelectorAll<HTMLElement>('tbody tr'))
      .find((r) => r.textContent?.includes('対応を記録する') && r.textContent?.includes('村田 美咲'))!;
    fireEvent.click(within(row).getByRole('button', { name: '対応を記録する' }));
    const dialog = await screen.findByRole('dialog', { name: '誤送信への対応を記録する' });
    // システムが入れる。入力させない（既読の有無の選択は置かない）
    expect(dialog.textContent).toMatch(/1\s*家庭（\s*1\s*名）/);
    expect(within(dialog).queryByRole('radio')).toBeNull();
    expect(dialog.textContent).toContain('情報が含まれていた園児の家庭への連絡');
    expect(dialog.textContent).toContain('目に触れた事実が消えません');
    // 記録すると、一覧から消え、記録済みに「チャット」「1 家庭」で出る
    fireEvent.change(within(dialog).getByLabelText('とった対応'), { target: { value: 'D6 家庭へ電話した' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '記録する' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '誤送信への対応を記録する' })).toBeNull(), { timeout: 3000 });
    const recorded = await waitFor(() => {
      const r = Array.from(document.querySelectorAll<HTMLElement>('tbody tr')).find((x) => x.textContent?.includes('D6 家庭へ電話した'));
      expect(r).toBeTruthy();
      return r!;
    }, { timeout: 3000 });
    expect(recorded.textContent).toContain('チャット');
    expect(recorded.textContent).toContain('1 家庭');
    expect(recorded.textContent).toContain('西田 拓也');
  });
});

describe('掲載の知らせに配布物の種類を出す（受け入れテスト 03-038）', () => {
  it('職員の画面と保護者の画面の、掲載の知らせのカードに、種類と題名がある', async () => {
    await api.postHandout(admin, {
      handout_type: '1', title: 'D5 十二月号', target_month: '2026-12', class_id: null,
      file_name: 'a.pdf', file_type: 'application/pdf', file_size: 1000,
    });
    open('/staff/chat?room=1', admin);
    await settled();
    const staffRow = await findRow('D5 十二月号');
    expect(staffRow.querySelector('.bubble')?.textContent).toContain('園だより');
    cleanup();

    open('/guardian/chat', murata);
    await settled();
    const channels = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).filter((b) => b.textContent?.includes('園からのお知らせ'));
    fireEvent.click(channels[0]);
    const guardianRow = await findRow('D5 十二月号');
    expect(guardianRow.querySelector('.bubble')?.textContent).toContain('園だより');
  });
});
