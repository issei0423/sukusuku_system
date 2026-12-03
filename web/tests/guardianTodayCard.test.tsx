// @vitest-environment jsdom
/*
 * 保護者ホームの「きょう」の区画（TodayCard）：成長の記録の印・家庭からの空の文・猶予の期限（GitHub Issue #422）
 * 典拠：図/画面詳細図「保護者ホーム」(2-7) 項目3・7・12、詳細設計書「保護者ホーム」(2-5 (2))
 *
 * 入口の行（連絡帳を開く・成長の記録・園とのやりとり）は置かない（web/仮置き値.md「保護者ホームの並び」）。
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TodayCard from '../src/screens/contact/TodayCard';
import type { GuardianToday } from '../src/api/shapes';
import { formatMonthDay } from '../src/api/util';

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

describe('保護者ホームの区画：成長の記録の印（項目7）', () => {
  it('その日に成長の記録へ届いたものがあれば、区画に「成長の記録」と「新しい記録があります」を出す', () => {
    const region = renderCard({ growth_new: true });
    expect(within(region).getByText('成長の記録')).toBeTruthy();
    expect(within(region).getByText('新しい記録があります')).toBeTruthy();
  });
  it('届いたものが無ければ出さない。入口の行は、どちらの場合も置かない', () => {
    const region = renderCard({ growth_new: false });
    expect(within(region).queryByText('新しい記録があります')).toBeNull();
    expect(within(region).queryByRole('link', { name: '連絡帳を開く' })).toBeNull();
    expect(within(region).queryByRole('link', { name: '成長の記録' })).toBeNull();
  });
});

describe('保護者ホームの区画：家庭から（項目3）', () => {
  it('書いていなければ「まだ書いていません」と「家庭からを書く」', () => {
    const region = renderCard({});
    expect(within(region).getByText('まだ書いていません')).toBeTruthy();
    expect(within(region).getByRole('link', { name: '家庭からを書く' })).toBeTruthy();
    expect(within(region).queryByText('家庭からの連絡はまだありません')).toBeNull();
  });
});

describe('保護者ホームの区画：猶予期間中の表示（項目12）', () => {
  it('読める期限は「〇月〇日まで読むことができます」（月日に 0 を詰めず、曜日を付けない）で、「家庭からを書く」を出さない', () => {
    const region = renderCard({ grace_ends_on: '2027-01-02', can_write_home: false });
    expect(within(region).getByText('1月2日まで読むことができます')).toBeTruthy();
    expect(within(region).queryByRole('link', { name: '家庭からを書く' })).toBeNull();
  });
});

describe('formatMonthDay', () => {
  it('「〇月〇日」の形にする', () => {
    expect(formatMonthDay('2026-11-16')).toBe('11月16日');
    expect(formatMonthDay('2027-01-02')).toBe('1月2日');
  });
});
