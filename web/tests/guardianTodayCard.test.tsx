// @vitest-environment jsdom
/*
 * 保護者ホームの「きょう」の区画（TodayCard）：家庭からが空のときの文（GitHub Issue #422）
 * 典拠：図/画面詳細図「保護者ホーム」(2-7) 項目3
 *
 * 入口の行（連絡帳を開く・成長の記録・園とのやりとり）は置かない（web/仮置き値.md「保護者ホームの並び」）。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TodayCard from '../src/screens/contact/TodayCard';
import type { GuardianToday } from '../src/api/shapes';

afterEach(cleanup);

const base: GuardianToday = {
  child_id: 'C900', child_name: '試験 太郎', class_name: 'さくら組', contact_date: '2026-12-03',
  can_write_home: true, grace_ends_on: null, home: null, nap: null, latest: [], facility: null,
  unread_contact: 0, unread_chat: 0, personal_room_id: null, growth_new: false, ai_opt_out: false,
};

function renderCard(over: Partial<GuardianToday>) {
  render(
    <MemoryRouter>
      <TodayCard today={{ ...base, ...over }} ageText="2歳3か月" />
    </MemoryRouter>,
  );
  return screen.getByRole('region', { name: '試験 太郎さんのきょう' });
}

describe('保護者ホームの区画：家庭から（項目3）', () => {
  it('書いていなければ「まだ書いていません」と「家庭からを書く」', () => {
    const region = renderCard({});
    expect(within(region).getByText('まだ書いていません')).toBeTruthy();
    expect(within(region).getByRole('link', { name: '家庭からを書く' })).toBeTruthy();
    expect(within(region).queryByText('家庭からの連絡はまだありません')).toBeNull();
  });
  it('猶予期間中で書けないときも、書いていなければ「まだ書いていません」で、「家庭からを書く」は出さない', () => {
    const region = renderCard({ grace_ends_on: '2027-01-02', can_write_home: false });
    expect(within(region).getByText('まだ書いていません')).toBeTruthy();
    expect(within(region).queryByRole('link', { name: '家庭からを書く' })).toBeNull();
  });
});
