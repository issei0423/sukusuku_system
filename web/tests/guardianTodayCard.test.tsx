// @vitest-environment jsdom
/*
 * 保護者ホームの「きょう」の区画（TodayCard）：家庭からが空のときの文（GitHub Issue #422）
 * 典拠：図/画面詳細図「保護者ホーム」(2-7) 項目3
 *
 * 入口の行は、連絡帳を開く・成長の記録は置かない（下のタブから行く）。〇〇の園とのやりとりだけ、個人チャットがあれば置く（web/仮置き値.md「保護者ホームの並び」）。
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

function renderCard(over: Partial<GuardianToday>, place?: 'only' | 'first' | 'next') {
  render(
    <MemoryRouter>
      <TodayCard today={{ ...base, ...over }} ageText="2歳3か月" place={place} />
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

describe('保護者ホームの区画：きょうだいを縦に並べるとき（項目1）', () => {
  it('園児が1人なら、日付を h1 にし、「家庭からを書く」を下に止める', () => {
    renderCard({}, 'only');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(document.querySelector('.guardian-cta')).not.toBeNull();
  });
  it('先頭の区画だけが日付を h1 にする。2人以上のときは、「家庭からを書く」を下に止めず区画の末尾に置く', () => {
    const region = renderCard({}, 'first');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(document.querySelector('.guardian-cta')).toBeNull();
    expect(region.querySelector('.guardian-cta-inline')?.textContent).toContain('家庭からを書く');
  });
  it('2番目以降の区画は、日付を見出し（h1）にしない（画面に h1 は1つ）。園児名の見出し（h2）は出す', () => {
    const region = renderCard({}, 'next');
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
    expect(within(region).getByRole('heading', { level: 2, name: /試験 太郎/ })).toBeTruthy();
  });
});

describe('保護者ホームの区画：〇〇の園とのやりとり（項目10）', () => {
  it('個人チャットがあれば、その園児の個人チャットを開く行を置き、未読があれば「未読 n」を添える', () => {
    const region = renderCard({ personal_room_id: 42, unread_chat: 3 });
    const link = within(region).getByRole('link', { name: /試験 太郎の園とのやりとり/ });
    expect(link.getAttribute('href')).toBe('/guardian/chat?room=42');
    expect(link.textContent).toContain('未読 3');
  });
  it('未読が無ければ数は添えない。個人チャットが無い園児には行を置かない', () => {
    const region = renderCard({ personal_room_id: 42, unread_chat: 0 });
    expect(within(region).getByRole('link', { name: '試験 太郎の園とのやりとり' }).textContent).not.toContain('未読');
    cleanup();
    const none = renderCard({ personal_room_id: null });
    expect(within(none).queryByRole('link', { name: /園とのやりとり/ })).toBeNull();
  });
  it('連絡帳を開く・成長の記録の行は置かない', () => {
    const region = renderCard({ personal_room_id: 42 });
    expect(within(region).queryByRole('link', { name: '連絡帳を開く' })).toBeNull();
    expect(within(region).queryByRole('link', { name: '成長の記録' })).toBeNull();
  });
});
