// @vitest-environment jsdom
/*
 * チャット画面（職員）の「保護者の既読 n／m 名」と、反応した家庭（GitHub Issue #454、受け入れテスト 03-013・03-022）
 * 典拠：図/画面詳細図.md「チャット画面（職員）」(4-1) 項目4・末尾の注記「どの家庭が反応したかを職員の画面で見られる」
 *      基本設計書「既読確認」(4-7)
 *
 * 相手はモック（api/mock.ts）。数え方はデータ層のテスト（chatReaders.test.ts）が確かめる。ここは画面の出し方を確かめる。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import type { SessionUser } from '../src/api/types';

const user = (account_id: number, role: '1' | '2' | '3', email: string, display_name: string,
  extra: Partial<SessionUser> = {}): SessionUser => ({
  account_id, email, role, display_name, staff_id: null, guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true, ...extra,
});
const endo = user(2, '1', 'endo@hoiku.example.jp', '遠藤 花子', { staff_id: 'S002' });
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

afterEach(cleanup);

const rowOf = (body: string) => Array.from(document.querySelectorAll<HTMLElement>('.msg'))
  .find((m) => m.querySelector('.bubble')?.textContent?.includes(body)) ?? null;
const findRow = async (body: string) => {
  await waitFor(() => expect(rowOf(body)).toBeTruthy(), { timeout: 3000 });
  return rowOf(body)!;
};

describe('保護者の既読 n／m 名', () => {
  it('職員が送ったメッセージに、送った本人でない職員にも出す。保護者が開くと n が増える', async () => {
    // さくら組（3）の「9時に園庭でお願いします。」は鈴木が送った。遠藤（管理者）の画面で見る
    open('/staff/chat?room=3', endo);
    const row = await findRow('9時に園庭でお願いします。');
    await waitFor(() => expect(row.querySelector('.read')?.textContent).toBe('保護者の既読 0／4 名'));
    expect(row.className).not.toContain('mine');

    await api.markRead(nishida, 3);
    cleanup();
    open('/staff/chat?room=3', endo);
    const again = await findRow('9時に園庭でお願いします。');
    await waitFor(() => expect(again.querySelector('.read')?.textContent).toBe('保護者の既読 1／4 名'));
  });

  it('保護者が送ったメッセージには出さない。職員だけのチャンネルは、自分のメッセージに「既読 n」のまま', async () => {
    open('/staff/chat?room=6', teacher);
    const fromGuardian = await findRow('ありがとうございます。確認しました。');
    expect(fromGuardian.querySelector('.read')).toBeNull();
    cleanup();

    open('/staff/chat?room=2', endo);
    const mine = await findRow('来週の職員会議は水曜16時からです。');
    expect(mine.querySelector('.read')?.textContent).toMatch(/^既読 \d+$/);
  });
});

describe('反応した家庭', () => {
  it('職員の画面には、反応した家庭を園児名で出す', async () => {
    await api.toggleReaction(nishida, 3, '1');
    open('/staff/chat?room=3', teacher);
    const row = await findRow('9時に園庭でお願いします。');
    await waitFor(() => expect(row.querySelector('.reacted-families')?.textContent).toContain('西田 太郎'));
  });
});
