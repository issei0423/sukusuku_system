// @vitest-environment jsdom
/*
 * 保護者の画面・新規登録（GitHub Issue #170）
 * 典拠：基本設計書.md「保護者アカウントの自己登録」(4-3)・「ログアウト」(4-3)、
 *      図/画面詳細図.md「新規登録画面（保護者）」(2-3)・「保護者ホーム」(2-7)
 *
 * 相手はモック（api/mock.ts）。規則そのものは tests/signUp.test.ts と server/api_signup_test.go で確かめる。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import type { SessionUser } from '../src/api/types';
import { today } from '../src/api/util';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const guardian: SessionUser = {
  account_id: 6, email: 'nishida.t@example.jp', role: '3', display_name: '西田 拓也',
  staff_id: null, guardian_id: 'G001', class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

function open(path: string, user: SessionUser | null) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider initialUser={user}>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** 新規登録画面で、招待コードの確認と規約への同意を済ませる */
async function verifyAndAgree(code: string) {
  await screen.findByText(/本規約について/);
  fireEvent.change(screen.getByRole('textbox', { name: '招待コード' }), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'コードを確認する' }));
  await screen.findByText(/招待コードを確認しました/);
  fireEvent.click(screen.getByRole('checkbox', { name: '利用規約に同意します' }));
}

/** アカウント情報を埋める。続柄は初期値が未選択なので、ここで選ぶ（relationship に空を渡すと選ばない） */
function fillAccount(email: string, relationship = '父') {
  fireEvent.change(screen.getByRole('textbox', { name: '保護者の氏名' }), { target: { value: '中村 一郎' } });
  if (relationship) fireEvent.change(screen.getByRole('combobox', { name: '続柄' }), { target: { value: relationship } });
  fireEvent.change(screen.getByRole('textbox', { name: 'メールアドレス' }), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('パスワード', { selector: 'input' }), { target: { value: 'nakamura-5678' } });
  fireEvent.change(screen.getByLabelText('パスワード（確認）'), { target: { value: 'nakamura-5678' } });
}

describe('新規登録画面：規約への同意を送る（#170 の 1）', () => {
  it('画面で同意した版を送り、その版への同意が履歴に残る', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    open('/signup', null);
    await verifyAndAgree(code);
    fillAccount('nakamura.screen@example.jp');
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));

    // 登録後は保護者ホーム。紐づく園児が出る
    await screen.findByText('中村 蓮', {}, { timeout: 3000 });
    const account = db.accounts.find((a) => a.email === 'nakamura.screen@example.jp')!;
    const rows = db.termsAgreements.filter((x) => x.account_id === account.account_id);
    expect(rows).toHaveLength(1);
    expect(db.termsDocs.find((t) => t.terms_id === rows[0].terms_id)?.terms_version).toBe(db.CURRENT_TERMS_VERSION);
    // 画面で選んだ続柄が紐づけに残る
    const guardianId = db.guardians.find((g) => g.account_id === account.account_id)!.guardian_id;
    expect(db.guardianChildren.find((gc) => gc.guardian_id === guardianId)?.relationship).toBe('父');
  });

  it('送るまでのあいだに規約が改定されていたら、改定後の本文を出し直し、同意をやり直させる', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C008', 30);
    open('/signup', null);
    await verifyAndAgree(code);
    fillAccount('kaitei@example.jp');

    // 改定後の規約に入れ替わったことにする（サーバは、画面に出していた版への同意を断る）
    vi.spyOn(api, 'signUpGuardian').mockRejectedValue(
      new Error('利用規約が改定されました。改定後の利用規約をお読みいただき、あらためて同意してください。'));
    vi.spyOn(api, 'currentTerms').mockResolvedValue({
      terms_id: 99, terms_version: '9.9', document_type: '1', body: '改定後の規約の本文', published_on: today(),
    } as Awaited<ReturnType<typeof api.currentTerms>>);
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));

    await screen.findByText(/利用規約が改定されました/);
    await screen.findByText('改定後の規約の本文');
    expect((screen.getByRole('checkbox', { name: '利用規約に同意します' }) as HTMLInputElement).checked).toBe(false);
    // 同意をやり直すまで、アカウント情報は操作できない
    expect(screen.getByRole('button', { name: /登録する/ }).matches(':disabled')).toBe(true);
  });
});

describe('新規登録画面：氏名の上限（#170 の 4）', () => {
  it('保護者の氏名は50文字まで。残りの文字数を示す', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C009', 30);
    open('/signup', null);
    await verifyAndAgree(code);
    const name = screen.getByRole('textbox', { name: '保護者の氏名' }) as HTMLInputElement;
    expect(name.maxLength).toBe(50);
    expect(screen.getByText('残り 50 文字')).toBeTruthy();
    fireEvent.change(name, { target: { value: 'あ'.repeat(48) } });
    expect(screen.getByText('残り 2 文字')).toBeTruthy();
  });
});

describe('新規登録画面：続柄の初期値は未選択（画面詳細図 2-3 項目11）', () => {
  it('続柄は「選んでください」から始まり、選ばずに送ると画面で止めて登録しない', async () => {
    const code = await api.issueOneInvitationCode(admin, 'C010', 30);
    const signUp = vi.spyOn(api, 'signUpGuardian');
    open('/signup', null);
    await verifyAndAgree(code);
    const relationship = screen.getByRole('combobox', { name: '続柄' }) as HTMLSelectElement;
    expect(relationship.value).toBe('');
    expect(relationship.selectedOptions[0].textContent).toBe('選んでください');

    fillAccount('tsuzukigara@example.jp', '');
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));

    // 文言はサーバが空の続柄に返すものと同じ（server/api_auth.go の handleSignUpGuardian）
    await screen.findByText('続柄は 母・父・祖母・祖父・その他 から選んでください');
    expect(signUp).not.toHaveBeenCalled();
    expect(db.accounts.some((a) => a.email === 'tsuzukigara@example.jp')).toBe(false);
    // 招待コードは使われないまま
    expect(db.invitationCodes.find((c) => c.code === code)?.status).toBe('1');
  });
});

describe('保護者のログアウト：保存していない入力（#170 の 5）', () => {
  async function openPersonalChat() {
    open('/guardian/chat', guardian);
    fireEvent.click(await screen.findByRole('button', { name: /担任の先生とのやりとり/ }, { timeout: 3000 }));
    return await screen.findByRole('textbox', { name: 'メッセージを入力' });
  }
  const logoutFromMenu = () => {
    fireEvent.click(screen.getByRole('button', { name: 'メニューを開く' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'メニュー' })).getByRole('button', { name: 'ログアウト' }));
  };

  it('書きかけのメッセージがあれば、破棄される旨を出して確かめる。やめれば入力は残る', async () => {
    const input = await openPersonalChat();
    fireEvent.change(input, { target: { value: '明日はお迎えが遅くなります' } });
    logoutFromMenu();

    const dialog = await screen.findByRole('dialog', { name: '保存していない入力があります' });
    expect(dialog.textContent).toContain('破棄');
    fireEvent.click(within(dialog).getByRole('button', { name: 'やめる' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '保存していない入力があります' })).toBeNull());
    expect((screen.getByRole('textbox', { name: 'メッセージを入力' }) as HTMLInputElement).value)
      .toBe('明日はお迎えが遅くなります');
    expect(screen.queryByText('保護者用の入口')).toBeNull();
  });

  it('確かめたうえで「破棄してログアウトする」を押すと、ログアウトして保護者用トップへ戻る', async () => {
    const input = await openPersonalChat();
    fireEvent.change(input, { target: { value: '書きかけ' } });
    logoutFromMenu();
    const dialog = await screen.findByRole('dialog', { name: '保存していない入力があります' });
    fireEvent.click(within(dialog).getByRole('button', { name: '破棄してログアウトする' }));
    await screen.findByText('保護者用の入口', {}, { timeout: 3000 });
  });

  it('書きかけを残したまま一覧へ戻っても、ログアウトの前に確かめる（書きかけはチャンネルごとに残る。#172 の 2）', async () => {
    const input = await openPersonalChat();
    fireEvent.change(input, { target: { value: '一覧へ戻っても残る書きかけ' } });
    fireEvent.click(screen.getByRole('button', { name: 'もどる' }));
    await screen.findByRole('button', { name: /担任の先生とのやりとり/ });
    expect(screen.queryByRole('textbox', { name: 'メッセージを入力' })).toBeNull();
    logoutFromMenu();
    await screen.findByRole('dialog', { name: '保存していない入力があります' });
    expect(screen.queryByText('保護者用の入口')).toBeNull();
  });

  it('保存していない入力が無ければ、確かめずにログアウトする', async () => {
    await openPersonalChat();
    logoutFromMenu();
    await screen.findByText('保護者用の入口', {}, { timeout: 3000 });
    expect(screen.queryByRole('dialog', { name: '保存していない入力があります' })).toBeNull();
  });
});

describe('園からの配布物はチャット・お知らせから開く（職員のチャット画面と同じ形）', () => {
  it('保護者のメニューには「園からの配布物」を置かない', async () => {
    open('/guardian', guardian);
    // 保護者ホームの見出し（h1）は、きょうの日付（「11月26日（水）」）
    await screen.findByRole('heading', { level: 1, name: /^\d+月\d+日（.）$/ }, { timeout: 3000 });
    const menuLinks = Array.from(document.querySelectorAll('.guardian-sidebar a, .drawer a'))
      .map((a) => a.textContent ?? '');
    expect(menuLinks.some((t) => t.includes('チャット・お知らせ'))).toBe(true);
    expect(menuLinks.some((t) => t.includes('園からの配布物'))).toBe(false);
  });

  it('保護者ホームには入口の行を置かず、連絡帳・成長・チャットへは下のタブから行く（配布物はチャットのタブの先）', async () => {
    open('/guardian', guardian);
    await screen.findByRole('region', { name: '西田 太郎さんのきょう' }, { timeout: 3000 });
    expect(document.querySelector('.contact-today-links, .guardian-panel-link')).toBeNull();
    expect(screen.queryByRole('link', { name: '園からの配布物' })).toBeNull();
    const tabs = screen.getByRole('navigation', { name: '主な画面' });
    await waitFor(() => expect(within(tabs).getByRole('link', { name: /連絡帳/ }).getAttribute('href')).toBe('/guardian/contact/C001'));
    expect(within(tabs).getByRole('link', { name: /チャット/ }).getAttribute('href')).toBe('/guardian/chat');
  });

  it('チャット・お知らせ画面に「園からの配布物」を置き、配布物の一覧の「戻る」はチャット・お知らせへ戻る', async () => {
    open('/guardian/chat', guardian);
    const toHandouts = await screen.findByRole('link', { name: '園からの配布物' }, { timeout: 3000 });
    expect(toHandouts.getAttribute('href')).toBe('/guardian/handouts');
    fireEvent.click(toHandouts);
    await screen.findByRole('heading', { name: '園からの配布物' }, { timeout: 3000 });
    const back = screen.getByRole('link', { name: /チャット・お知らせへ/ });
    expect(back.getAttribute('href')).toBe('/guardian/chat');
  });
});

describe('保護者ホーム：卒園・退園して猶予中の子（受け入れテスト 08-028）', () => {
  it('読める期限を「〇月〇日まで読むことができます」の形で出す（詳細設計書「保護者ホーム（「きょう」）」(2-5 (2))）', async () => {
    const graceLink = { guardian_id: 'G001', child_id: 'C007', relationship: '父', link_status: '3' as const,
      linked_at: '2026-04-01T09:00:00', ended_at: null, grace_ends_on: '2099-01-02' };
    db.guardianChildren.push(graceLink);
    try {
      open('/guardian', guardian);
      const tabs = await screen.findByRole('group', { name: 'お子さまの切り替え' });
      fireEvent.click(within(tabs).getByRole('button', { name: '中村 蓮' }));
      expect(await screen.findByText('1月2日まで読むことができます')).toBeTruthy();
      expect(screen.queryByText(/01\/02/)).toBeNull();
    } finally {
      db.guardianChildren.splice(db.guardianChildren.indexOf(graceLink), 1);
    }
  });
});

describe('保護者ホームの区画：家庭からと成長の記録の印（図/画面詳細図「保護者ホーム」(2-7) 項目3・7。GitHub Issue #422）', () => {
  it('家庭からを書いていなければ「まだ書いていません」を出す', async () => {
    const removed = db.contactHomes.filter((h) => h.child_id === 'C001' && h.contact_date === today());
    for (const h of removed) db.contactHomes.splice(db.contactHomes.indexOf(h), 1);
    try {
      open('/guardian', guardian);
      const card = await screen.findByRole('region', { name: '西田 太郎さんのきょう' });
      await waitFor(() => expect(within(card).getByText('まだ書いていません')).toBeTruthy());
    } finally {
      db.contactHomes.push(...removed);
    }
  });

  it('きょう成長の記録へ届いたものがあれば、区画に「新しい記録があります」と成長の記録への道を出す', async () => {
    // デモの記録を書き換えるので、終わったら元へ戻す（mockDb はファイル内のテストで使い回される）
    const snapshot = db.physicalRecords.map((r) => ({ ...r }));
    await api.save(admin, { child_id: 'C001', measured_on: today(), height_cm: 90, weight_kg: 13,
      confirm_overwrite: true, confirm_same_month: true });
    try {
      open('/guardian', guardian);
      const card = await screen.findByRole('region', { name: '西田 太郎さんのきょう' });
      const link = await within(card).findByRole('link', { name: '新しい記録があります' });
      expect(link.getAttribute('href')).toBe('/guardian/growth/C001');
      expect(within(card).getByRole('heading', { name: '成長の記録' })).toBeTruthy();
    } finally {
      db.physicalRecords.splice(0, db.physicalRecords.length, ...snapshot);
    }
  });
});
