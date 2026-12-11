// @vitest-environment jsdom
/*
 * 午睡チェック画面：時間帯の終わりで自動で終わった実施は、画面を読み込み直したあとも、自動で終わったことを出す（受け入れテスト 04-023）
 * 典拠：図/画面詳細図「午睡チェック画面」(5-1) 項目21（2026-12-11 に決めた。次に開いた職員が、自動で終わったことと
 * 「おきた」が入っていないことを知るため）、詳細設計書「行の状態ごとの表示」(2-4 (2))
 *
 * 画面を開いている間に見つけたときだけの印ではなく、終えた実施の記録（is_auto_closed）で決める。
 * 自動で終わった実施（終えた時刻が時間帯の終わり）は、同じファイルのほかのテストの「最後に終えた実施」を取ってしまうため、
 * napCheckRows.test.tsx とは別のファイルにしている（mockDb は同じファイルのテストどうしで使い回される）。
 * Go の同じ観点は server/api_nap_test.go の TestLastEndedNapSessionTellsAutoClosed
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import type { SessionUser } from '../src/api/types';
import { today } from '../src/api/util';

const admin: SessionUser = {
  account_id: 1, email: 'admin@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
  is_temp_password: false, terms_agreed: true,
};

// 午睡の時間帯（13:00-15:00）の中で実施を始め、そのあと時間帯の終わりを過ぎた時刻へ進める
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${today()}T13:30:00+09:00`));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('午睡チェック画面：自動で終わった実施（図/画面詳細図 5-1 項目21）', () => {
  it('時間帯の終わりで自動で終わった実施は、開き直したあとも「自動で終了」と出す（おきたの無い行も残る）', async () => {
    const active = await api.activeSession(1, today(), admin);
    if (active) await api.endSession(admin, active.nap_session_id);
    const sessionId = (await api.startSession(teacher, 1, today())).nap_session_id;
    await api.sleep(teacher, sessionId, 'C001');
    // 終了の操作をしないまま、午睡の時間帯の終わりを過ぎた
    vi.setSystemTime(new Date(`${today()}T15:30:00+09:00`));
    const ended = await api.lastEndedSession(1, today(), teacher);
    expect(ended?.is_auto_closed).toBe(true);
    expect(ended?.ended_staff_id).toBeNull();
    const taro = (await api.classState(teacher, 1, null)).find((r) => r.child.child_id === 'C001')!.child.child_name;

    render(
      <MemoryRouter initialEntries={['/staff/nap']}>
        <SessionProvider initialUser={teacher}>
          <App />
        </SessionProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.querySelector(`section[aria-label="${taro}の午睡チェック"]`)?.textContent).toContain('13:30 ねた（おきたが未記録）'), { timeout: 3000 });
    const text = document.querySelector('main')!.textContent!;
    expect(text).toMatch(/自動[^。]{0,10}(終了|解除|終わ)/);
    expect(text).toContain('午睡の時間帯を過ぎたため、午睡チェックを自動で終了しました。');
    expect(text).not.toContain('きょうの午睡チェックは');
  });
});
