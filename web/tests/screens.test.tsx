// @vitest-environment jsdom
/*
 * 全画面の描画テスト
 * 典拠：基本設計書.md「画面の一覧」(3-2)
 *
 * 33画面すべてが、想定するロールで実際に描画されることを確かめる。
 * データの読み込みは非同期のため、読み込み完了まで待ってから内容を検査する。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { SessionProvider } from '../src/session';
import type { SessionUser } from '../src/api/types';
import { today } from '../src/api/util';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const teacher: SessionUser = {
  account_id: 3, email: 'suzuki@hoiku.example.jp', role: '2', display_name: '鈴木 浩之',
  staff_id: 'S003', guardian_id: null, class_id: 1, class_name: 'さくら組',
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

/** 読み込みが終わるまで待つ */
async function settled() {
  await waitFor(() => {
    expect(document.body.textContent).not.toContain('読み込んでいます');
  }, { timeout: 3000 });
}

afterEach(cleanup);

/*
 * 午睡の時間帯（13:00-15:00）を過ぎると、デモの実施は自動で解除される。
 * 実行した時刻で結果が変わらないよう、時計を時間帯の中（13:30）に固定する。
 * 固定するのは Date だけで、タイマー（setTimeout）は本物のまま動かす。
 *
 * 午睡のテストだけでなく、このファイルの全部のテストに掛ける。職員の画面はどれも
 * ヘッダーの件数を出すときに自動の解除を走らせ、デモデータはファイルの中で使い回している。
 * 15時以降に実時間のまま先のテストが走ると、そこで実施が終了済みになり、
 * あとから時計を戻しても午睡のテストが落ちる。
 */
beforeEach(() => {
  const day = today();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${day}T13:30:00+09:00`));
});
/*
 * 画面を片付けてから時計を戻す。片付ける前に戻すと、その間に届いた応答（チャンネルを開いたときの既読など）の
 * 知らせ（src/live.ts）で、開いたままのヘッダが本物の時計のまま読み直し、午睡の実施が自動で解除されてしまう
 * （after 系は登録の逆順に走り、上の afterEach(cleanup) は最後になるため、ここで先に片付ける）
 */
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('共通・認証（7画面）', () => {
  it('保護者用トップ：新規登録の導線を置く', async () => {
    open('/', null);
    expect(screen.getByText('保護者用の入口')).toBeTruthy();
    expect(screen.getByText('招待コードで新規登録')).toBeTruthy();
  });

  it('職員用トップ：新規登録の導線を置かない', async () => {
    open('/staff-top', null);
    expect(screen.getByText('職員用の入口')).toBeTruthy();
    expect(screen.queryByText('招待コードで新規登録')).toBeNull();
  });

  it('新規登録画面：招待コードが確認できるまで先の段階を操作できない', async () => {
    const { container } = open('/signup', null);
    await settled();
    const locked = container.querySelectorAll('.step.locked');
    expect(locked.length).toBe(2);
    expect(screen.getByRole('checkbox', { name: '利用規約に同意します' }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('textbox', { name: '保護者の氏名' }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '登録する' }).matches(':disabled')).toBe(true);
  });

  it('パスワード変更画面', async () => {
    open('/staff/password', teacher);
    // サイドナビにも「パスワードの変更」がある（GitHub Issue #178 の 3）。見出しで確かめる
    expect(screen.getByRole('heading', { name: 'パスワードの変更' })).toBeTruthy();
  });

  it('利用規約同意画面', async () => {
    // 同意を求める画面は、同意が残っている利用者にだけ出す（GitHub Issue #178 の 4。同意済みなら利用規約の参照へ送る）
    open('/terms-agree', { ...guardian, terms_agreed: false });
    expect(screen.getByText('利用規約への同意')).toBeTruthy();
  });

  it('職員ダッシュボード', async () => {
    open('/staff', teacher);
    await settled();
    expect(screen.getAllByText('ダッシュボード').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: '園内のこと' })).toBeTruthy();
  });

  it('保護者ホーム', async () => {
    open('/guardian', guardian);
    await settled();
    expect(screen.getByText('西田 太郎')).toBeTruthy();
  });
});

describe('日誌システム（6画面）', () => {
  it('日誌一覧画面：状態を列として持つ', async () => {
    open('/staff/diary', teacher);
    await settled();
    expect(screen.getByText('記録日')).toBeTruthy();
    expect(screen.getAllByText('状態').length).toBeGreaterThan(0);
  });

  it('日誌作成・編集画面：過去の記録を同じ画面に並べる', async () => {
    open('/staff/diary/new', teacher);
    await settled();
    expect(screen.getByText('日誌の作成')).toBeTruthy();
    expect(screen.getByText('この園児の過去の記録')).toBeTruthy();
  });

  it('日誌作成・編集画面：他の職員が編集中ならその旨を出す', async () => {
    // 日誌2は村田 真一（S004）がロックを保持している
    open('/staff/diary/3', teacher);
    await waitFor(() => {
      expect(document.body.textContent).toContain('村田 真一さんが編集中です');
    }, { timeout: 3000 });
  });

  it('日誌確認画面：直接開いたときは案内を出す', async () => {
    open('/staff/diary/confirm', teacher);
    expect(screen.getByText(/確認する内容がありません/)).toBeTruthy();
  });

  it('承認待ち一覧画面（管理者）', async () => {
    open('/staff/admin/approval', admin);
    await settled();
    expect(screen.getAllByText('承認待ち').length).toBeGreaterThan(0);
  });

  it('承認待ち一覧画面は一般には見せない', async () => {
    open('/staff/admin/approval', teacher);
    await settled();
    expect(screen.queryByText('承認待ち')).toBeNull();
  });

  it('日誌承認画面：承認と差し戻しを置き、保護者への共有の指定は置かない', async () => {
    // 日誌は園内の記録で、承認しても保護者へは届かない（詳細設計書「日誌の画面（作り直し）」(2-13 (1))）
    open('/staff/admin/approval/2', admin);
    await settled();
    expect(screen.getByText('承認する')).toBeTruthy();
    expect(screen.getByText('差し戻す')).toBeTruthy();
    expect(screen.queryByText('保護者への共有')).toBeNull();
    expect(document.body.textContent).not.toContain('共有する');
  });

  it('園児タイムライン画面', async () => {
    open('/staff/diary/timeline/C001', teacher);
    await settled();
    expect(screen.getByText('西田 太郎 の記録')).toBeTruthy();
  });
});

describe('チャットツール（3画面）', () => {
  it('チャット画面（職員）：チャンネル・メンバーを持つ', async () => {
    open('/staff/chat', teacher);
    await settled();
    expect(screen.getByText('チャンネル')).toBeTruthy();
    expect(screen.getByText('メンバー')).toBeTruthy();
  });

  it('チャット画面（保護者）', async () => {
    open('/guardian/chat', guardian);
    await settled();
    expect(screen.getByText('西田 太郎の園とのやりとり')).toBeTruthy();
  });

  it('グループ編成画面', async () => {
    open('/staff/chat/groups', teacher);
    await settled();
    expect(screen.getByText('グループ編成')).toBeTruthy();
  });

  it('誤送信対応記録画面（管理者）', async () => {
    open('/staff/admin/misdelivery', admin);
    await settled();
    expect(screen.getByText('誤送信対応の記録')).toBeTruthy();
  });
});

describe('保護者向けの緊急連絡の案内', () => {
  it('保護者の画面には、ヘッダの「園に電話」（電話のリンク）を常時出す。ホームの下には、お電話でという注意の文を残す', async () => {
    open('/guardian', guardian);
    await settled();
    const call = within(document.querySelector<HTMLElement>('.guardian-header')!).getByRole('link', { name: /園に電話/ });
    expect(call.getAttribute('href')).toBe('tel:0300000000');
    expect(document.querySelector('.guardian-footer')).toBeNull();
    await waitFor(() => expect(document.querySelector('.guardian-contact-note')?.textContent).toContain('お電話でお願いします'), { timeout: 3000 });
  });

  it('ほかの保護者の画面（チャット・お知らせ）にも出す', async () => {
    open('/guardian/chat', guardian);
    await settled();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: /園に電話/ }).getAttribute('href')).toBe('tel:0300000000');
  });

  it('職員の画面には出さない', async () => {
    open('/staff', teacher);
    await settled();
    expect(screen.queryByRole('link', { name: /園に電話/ })).toBeNull();
  });
});

describe('園からの配布物（2画面）', () => {
  it('チャット・お知らせ（下のタブ「チャット」の先）：配布物の一覧への導線を出す', async () => {
    open('/guardian/chat', guardian);
    await settled();
    await waitFor(() => { expect(screen.getByRole('link', { name: '園からの配布物' }).getAttribute('href')).toBe('/guardian/handouts'); }, { timeout: 3000 });
  });

  it('配布物一覧画面（保護者）：月ごとにまとめて出し、開くと題名と形式が分かる', async () => {
    open('/guardian/handouts', guardian);
    await settled();
    await waitFor(() => { expect(document.querySelectorAll('button.handout-row').length).toBeGreaterThan(0); }, { timeout: 3000 });
    expect(document.body.textContent).toMatch(/\d{4}年\d{1,2}月/);
    const kondate = Array.from(document.querySelectorAll('button.handout-row'))
      .find((b) => b.textContent?.includes('献立表'))!;
    fireEvent.click(kondate);
    await waitFor(() => { expect(document.body.textContent).toContain('PDF'); });
  });

  // 掲載は一般も行える。取り下げの操作は、掲載した本人と管理者にだけ出す（Issue #436。2026-12-04 持ち主の判断）
  it('配布物管理画面：管理者には全行の取り下げを、一般には掲載の操作と自分が掲載した行の取り下げだけを出す', async () => {
    open('/staff/handouts', admin);
    await settled();
    await waitFor(() => { expect(screen.getAllByText('取り下げ').length).toBeGreaterThan(0); }, { timeout: 3000 });
    expect(screen.getByText('配布物を掲載する')).toBeTruthy();
    cleanup();

    // デモの配布物は管理者が掲載したものなので、一般には取り下げが出ない
    open('/staff/handouts', teacher);
    await settled();
    await waitFor(() => { expect(screen.getAllByText('開く').length).toBeGreaterThan(0); }, { timeout: 3000 });
    expect(screen.getByText('配布物を掲載する')).toBeTruthy();
    expect(screen.queryByText('取り下げ')).toBeNull();
  });

  it('配布物管理画面：一般が掲載すると自分の行に取り下げが出て、あて先は園全体と自分のクラスだけ', async () => {
    const title = '一般が掲載する配布物（試し）';
    open('/staff/handouts', teacher);
    await settled();
    fireEvent.click(await screen.findByRole('button', { name: '配布物を掲載する' }));
    const form = await screen.findByRole('dialog', { name: '配布物の掲載' });
    const target = within(form).getByLabelText('対象') as HTMLSelectElement;
    expect(Array.from(target.options).map((o) => o.textContent)).toEqual(['園全体', 'さくら組']);
    fireEvent.change(within(form).getByPlaceholderText('例：10月の献立表'), { target: { value: title } });
    fireEvent.change(form.querySelector('input[type="file"]')!, {
      target: { files: [new File(['%PDF'], 'ippan.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(within(form).getByRole('button', { name: '掲載する' }));
    const row = (await screen.findByText(title, { selector: 'td' }, { timeout: 3000 })).closest('tr')!;
    expect(within(row).getByRole('button', { name: '取り下げ' })).toBeTruthy();
  });
});

describe('保護者のメニュー', () => {
  it('メニューを開くと閉じるボタンがあり、押すと閉じる', async () => {
    open('/guardian', guardian);
    await settled();
    expect(document.querySelector('.drawer')).toBeNull();
    fireEvent.click(screen.getByLabelText('メニューを開く'));
    expect(document.querySelector('.drawer')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('メニューを閉じる'));
    expect(document.querySelector('.drawer')).toBeNull();
  });

  it('利用者名は「園児の氏名 保護者」と出す', async () => {
    open('/guardian', guardian);
    await settled();
    fireEvent.click(screen.getByLabelText('メニューを開く'));
    await waitFor(() => {
      expect(document.querySelector('.drawer .who')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('西田 太郎 保護者');
    });
  });

  it('Esc キーでも閉じる', async () => {
    open('/guardian', guardian);
    await settled();
    fireEvent.click(screen.getByLabelText('メニューを開く'));
    expect(document.querySelector('.drawer')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => { expect(document.querySelector('.drawer')).toBeNull(); });
  });
});

/**
 * チャンネルを開いた直後は、既読を付けたあとに一覧を読み直すため、いったん読み込み中へ戻る。
 * それが落ち着いて、目当ての吹き出しが出そろうまで待つ
 */
async function threadReady(selector: string) {
  await waitFor(() => { expect(document.querySelector(selector)).toBeTruthy(); }, { timeout: 3000 });
  await new Promise((r) => setTimeout(r, 300));
  await waitFor(() => { expect(document.querySelector(selector)).toBeTruthy(); }, { timeout: 3000 });
}

describe('チャット画面の表示', () => {
  it('職員：保護者も読むチャンネルでは、入力欄の近くに宛先の表示（届く家庭の数）を出す', async () => {
    open('/staff/chat', teacher);
    await settled();
    await waitFor(() => { expect(screen.getAllByText('保護者も参加').length).toBeGreaterThan(0); }, { timeout: 3000 });
    fireEvent.click(Array.from(document.querySelectorAll('button.channel'))
      .find((b) => b.textContent?.includes('さくら組'))!);
    await waitFor(() => {
      // 「この投稿は、保護者 n 名にも届きます」は、宛先の表示（RecipientBadge）に置き換えた
      // （図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目19・25。Issue #454）
      expect(document.body.textContent).toMatch(/さくら組の\d+家庭に届きます/);
    }, { timeout: 3000 });
  });

  it('保護者：リアクション・編集・取消は、メッセージを長押しするまで出さない', async () => {
    open('/guardian/chat', guardian);
    await settled();
    fireEvent.click(screen.getByText('西田 太郎の園とのやりとり').closest('button')!);
    await threadReady('.msg.mine .bubble.pressable');
    expect(screen.queryByRole('group', { name: 'メッセージの操作' })).toBeNull();
    expect(screen.queryByText('編集')).toBeNull();
    expect(screen.queryByText('取消')).toBeNull();
    expect(screen.queryByText('リアクション')).toBeNull();

    /*
     * 長押しの時間は、偽のタイマーで進める。本物の時間（0.9 秒・0.8 秒）を待つと、負荷の高いときに
     * テストが長くなるうえ、長押しのタイマーと waitFor の時間切れが同じ回にまとめて来て、
     * 一覧を描く前に時間切れになることがある。
     * ここから先は setTimeout も偽物になり、waitFor・findBy の待ちも止まるため使わない。
     * 進めた時間の中で起きた描画と effect は act の中で済ませ、そのまま見る
     */
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });

    // 押してすぐ離したときは開かない
    const mine = document.querySelector('.msg.mine .bubble.pressable')!;
    fireEvent.pointerDown(mine, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(mine);
    act(() => { vi.advanceTimersByTime(900); });
    expect(screen.queryByRole('group', { name: 'メッセージの操作' })).toBeNull();

    // 0.8秒押し続けると、リアクション・編集・取消の3つが出る
    fireEvent.pointerDown(mine, { button: 0, clientX: 10, clientY: 10 });
    act(() => { vi.advanceTimersByTime(799); });
    expect(screen.queryByRole('group', { name: 'メッセージの操作' })).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByRole('group', { name: 'メッセージの操作' })).toBeTruthy();
    // 開いたら最初の操作へフォーカスが移る。一覧の外を押したときに閉じる仕組みも、同じ effect で付いている
    expect(document.activeElement?.getAttribute('aria-label')).toBe('了解');
    expect(screen.getByRole('button', { name: '了解' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '編集' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
    // 吹き出しに aria-expanded を付けられないので、開いたことは role="status" で伝える
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContain('メッセージの操作を開きました。Esc で閉じます。');

    // 長押しで開いた直後に指を離したときのクリックは、一覧のボタンに当たっても無視する
    // （一覧を見える位置へ送ると画面が動き、指の下にボタンが来るため）
    fireEvent.pointerUp(mine);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('group', { name: 'メッセージの操作' })).toBeTruthy();
    expect(document.querySelectorAll('.msg.mine .bubble.pressable').length).toBeGreaterThan(0);

    // 一覧の外を押すと閉じる。閉じたら知らせは空にする（次に開いたときにまた伝わる）
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('group', { name: 'メッセージの操作' })).toBeNull();
    expect(screen.getAllByRole('status').map((el) => el.textContent)).not.toContain('メッセージの操作を開きました。Esc で閉じます。');
  });

  it('保護者：相手のメッセージの長押しでは、リアクションだけを出す', async () => {
    open('/guardian/chat', guardian);
    await settled();
    fireEvent.click(screen.getByText('西田 太郎の園とのやりとり').closest('button')!);
    await threadReady('.msg:not(.mine) .bubble.pressable');
    // 右クリック（長押しができない操作）からも同じ一覧を開ける
    fireEvent.contextMenu(document.querySelector('.msg:not(.mine) .bubble.pressable')!);
    await waitFor(() => { expect(screen.getByRole('group', { name: 'メッセージの操作' })).toBeTruthy(); });
    expect(screen.getByRole('button', { name: '了解' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '編集' })).toBeNull();
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  });

  it('保護者：「操作」ボタンは置かず、キーボードでは吹き出しを選んで Enter で一覧を開ける', async () => {
    open('/guardian/chat', guardian);
    await settled();
    fireEvent.click(screen.getByText('西田 太郎の園とのやりとり').closest('button')!);
    await threadReady('.msg.mine .bubble.pressable');
    expect(screen.queryByRole('button', { name: /メッセージの操作/ })).toBeNull();
    const bubble = document.querySelector<HTMLElement>('.msg.mine .bubble.pressable')!;
    expect(bubble.tabIndex).toBe(0);
    fireEvent.keyDown(bubble, { key: 'Enter' });
    expect(screen.getByRole('group', { name: 'メッセージの操作' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '編集' })).toBeTruthy();
    // Esc で閉じると、選んでいた吹き出しへ戻る
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => { expect(screen.queryByRole('group', { name: 'メッセージの操作' })).toBeNull(); });
    expect(document.activeElement).toBe(bubble);
  });

  it('保護者：PC の右クリックでは、右クリックした位置に一覧を出す', async () => {
    open('/guardian/chat', guardian);
    await settled();
    fireEvent.click(screen.getByText('西田 太郎の園とのやりとり').closest('button')!);
    await threadReady('.msg.mine .bubble.pressable');
    fireEvent.contextMenu(document.querySelector('.msg.mine .bubble.pressable')!, { button: 2, clientX: 120, clientY: 90 });
    const wrap = (await screen.findByRole('group', { name: 'メッセージの操作' })).parentElement!;
    expect(wrap.classList.contains('at-cursor')).toBe(true);
    expect(wrap.style.left).toBe('120px');
    expect(wrap.style.top).toBe('90px');
  });

  it('職員：「操作」ボタンは置かず、右クリックした位置に一覧を出す', async () => {
    open('/staff/chat', teacher);
    await settled();
    await waitFor(() => { expect(document.querySelector('.msg .bubble.has-menu')).toBeTruthy(); }, { timeout: 3000 });
    expect(document.querySelector('.message-actions-trigger')).toBeNull();
    fireEvent.contextMenu(document.querySelector('.msg .bubble.has-menu')!, { button: 2, clientX: 300, clientY: 200 });
    const wrap = (await screen.findByRole('group', { name: 'メッセージの操作' })).parentElement!;
    expect(wrap.classList.contains('at-cursor')).toBe(true);
    expect(wrap.style.left).toBe('300px');
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContain('メッセージの操作を開きました。Esc で閉じます。');
  });
});

describe('日誌作成画面の入力の検査', () => {
  it('個人日誌は、対象の園児を選ぶまで確認へ進めない', async () => {
    open('/staff/diary/new', teacher);
    await settled();
    const textarea = document.querySelector('textarea')!;
    fireEvent.change(textarea, { target: { value: '午前は園庭で遊んだ。' } });
    const next = screen.getByText('確認へ進む') as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(screen.getByText('対象の園児を選ぶと、確認へ進めます。')).toBeTruthy();

    const childSelect = Array.from(document.querySelectorAll('select'))
      .find((s) => Array.from(s.options).some((o) => o.textContent === '選んでください'))!;
    fireEvent.change(childSelect, { target: { value: childSelect.options[1].value } });
    expect((screen.getByText('確認へ進む') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('午睡チェック（3画面）', () => {
  it('午睡チェック画面：実施中はタイマーと園児カードを出す', async () => {
    open('/staff/nap', teacher);
    /*
     * 実施中のセッションの取得が終わるまでタイマーは出ない。
     * 見出しは「次のチェックまで」と「チェックの時刻を過ぎています」の2通りあり、
     * どちらになるかは実行した時刻で決まる（デモの午睡は 13:00 開始）。
     * どちらも正しい状態なので、文言ではなくタイマーが出ていることを確かめる。
     */
    await waitFor(() => {
      expect(screen.getByText('チェック間隔')).toBeTruthy();
    }, { timeout: 3000 });
    const timerLabel = screen.queryByText('次のチェックまで') ?? screen.queryByText(/チェックの時刻を過ぎています/);
    expect(timerLabel).toBeTruthy();
    expect(screen.getByText('午睡チェックを終了')).toBeTruthy();
    // 記録済み 8 / 11 名（デモデータ）。園児の状態はセッション取得後に読み直すため待つ。
    // 鈴木 健（C003）は今日の実施で「対象外（欠席）」のため、数から外す（詳細設計書「タイマー」(2-4 (3))、「デモデータ」(5-5)）。
    // 対象外の記録（13:01）は、デモデータを読み込んだ時刻より後なら入らない（未来の出来事を入れない）。そのときは 12 名
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/記録済み 8 \/ (11|12) 名/);
    }, { timeout: 3000 });
  });

  it('午睡チェック画面：園児の行で直接選び、体温は実測したときだけ設定できる', async () => {
    open('/staff/nap', teacher);
    /*
     * 実施の「ねた・おきた」まで読み終えてから、入眠時の体温を待っていない行で確かめる。
     * 前は、画面が実施を読む前の状態（ねた・おきたが空）で行を一度描いてから、実施の状態で描き直していた（いまは実施を読み終えてから
     * 行を読む。NapCheckScreen の rowsSessionId）。その描き直しの前に押しており、
     * 負荷で描き直しが先に来ると、デモの「ねた」（体温なし）の子の行に当たった。その行の「体温」は、設定が「入眠時」なら
     * 入眠時の体温として保存する（受け入れテスト 04-014。詳細設計書「行の状態ごとの表示」(2-4 (2))、NapCheckScreen.tsx）ので、
     * 5分ごとの確認の体温はほかの行で確かめる
     */
    await waitFor(() => {
      expect(document.querySelectorAll('.nap-record-row.needs-temperature').length).toBeGreaterThan(0);
    }, { timeout: 3000 });
    const first = document.querySelector<HTMLElement>('.nap-record-row:not(.needs-temperature):not(.is-excluded)')!;
    expect(first).toBeTruthy();
    const radios = Array.from(first.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.length).toBe(10);
    expect(radios.every((r) => !r.checked)).toBe(true);
    const save = first.querySelector<HTMLButtonElement>('.nap-row-actions .btn-primary')!;
    expect(save.disabled).toBe(true);
    expect(first.textContent).toContain('体温 未測定');

    fireEvent.click(first.querySelector<HTMLButtonElement>('.nap-temperature-button')!);
    expect(screen.getByRole('dialog', { name: /体温/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '36℃' }));
    fireEvent.click(screen.getByRole('button', { name: '.6' }));
    expect(first.textContent).toContain('体温 36.6℃');
    expect(save.disabled).toBe(true);

    for (const field of ['position', 'breathing', 'complexion']) {
      fireEvent.click(first.querySelector<HTMLInputElement>(`input[name^="${field}-"][value="1"]`)!);
    }
    expect(save.disabled).toBe(false);
    const before = first.querySelector('.last')!.textContent;
    fireEvent.click(save);
    await waitFor(() => expect(first.textContent).toContain('保存しました'));
    expect(Array.from(first.querySelectorAll<HTMLInputElement>('input[type="radio"]')).every((r) => !r.checked)).toBe(true);
    expect(save.disabled).toBe(true);

    // 保存後の読み直しで前回の記録が新しくなっても、「保存しました」は残る
    await waitFor(() => expect(first.querySelector('.last')!.textContent).not.toBe(before), { timeout: 3000 });
    expect(first.textContent).toContain('保存しました');

    // 次の入力を始めたら消す
    fireEvent.click(first.querySelector<HTMLInputElement>('input[name^="position-"][value="1"]')!);
    expect(first.textContent).not.toContain('保存しました');
  });

  it('午睡チェック画面：平熱を並べて表示する（判定はしない）', async () => {
    open('/staff/nap', teacher);
    await settled();
    await waitFor(() => {
      expect(document.body.textContent).toContain('平熱 36.6');
    }, { timeout: 3000 });
  });

  it('異常時記録画面：ヒヤリハット未起票のものを起票できる', async () => {
    open('/staff/nap/abnormal', teacher);
    await settled();
    expect(screen.getByText('異常時の記録')).toBeTruthy();
    expect(screen.getAllByText('起票する').length).toBeGreaterThan(0);
  });

  it('午睡記録検索画面：チェック時刻と保存時刻の両方を出す', async () => {
    open('/staff/nap/search', teacher);
    await settled();
    expect(screen.getByText('チェック時刻')).toBeTruthy();
    expect(screen.getByText('保存時刻')).toBeTruthy();
  });
});

describe('発達チェック・身体測定（5画面）', () => {
  it('発達チェック一覧画面：未実施を強調する', async () => {
    open('/staff/growth', teacher);
    await settled();
    expect(document.body.textContent).toContain('予定日を過ぎて未実施の園児');
  });

  it('発達チェック入力画面：免責を常時表示する', async () => {
    open('/staff/growth/dev/C001', teacher);
    await settled();
    expect(screen.getByText('本表示は記録の比較であり、発達の判定・診断を行うものではありません。')).toBeTruthy();
    expect(screen.getByText('確定する')).toBeTruthy();
  });

  it('発達チェック入力画面：月齢から区分を引く', async () => {
    open('/staff/growth/dev/C001', teacher);
    await settled();
    // 2025-06-01 生まれ、2026-09-01 時点で 15 か月 → 1歳3か月頃〜1歳6か月頃
    expect(document.body.textContent).toContain('1歳3か月頃〜1歳6か月頃');
  });

  it('スケジュール設定画面（管理者）', async () => {
    open('/staff/growth/schedule', admin);
    await settled();
    expect(screen.getByText('スケジュール設定')).toBeTruthy();
    expect(screen.getByText('システムの提案')).toBeTruthy();
  });

  it('スケジュール設定画面は一般には見せない', async () => {
    open('/staff/growth/schedule', teacher);
    await settled();
    expect(screen.queryByText('システムの提案')).toBeNull();
  });

  it('身体記録画面：クラスの実施状況と免責を出す', async () => {
    open('/staff/growth/physical', teacher);
    await settled();
    expect(document.body.textContent).toContain('未実施：');
    // 園児が選ばれてから成長グラフと免責が出る
    await waitFor(() => {
      expect(screen.getByText('本グラフは発育把握の目安であり、発育の判定・診断を行うものではありません。')).toBeTruthy();
    }, { timeout: 3000 });
  });

  it('身体記録画面：PDF出力は一般には出さない', async () => {
    open('/staff/growth/physical', teacher);
    await settled();
    expect(screen.queryByText('PDF出力')).toBeNull();
  });

  it('共有範囲設定画面（管理者）', async () => {
    open('/staff/growth/share', admin);
    await settled();
    expect(screen.getByText('共有範囲の設定')).toBeTruthy();
  });
});

describe('園児マスター・アカウント管理（10画面）', () => {
  it('園児一覧画面：一般には登録・一括登録のボタンを出さない', async () => {
    open('/staff/children', teacher);
    await settled();
    expect(screen.getByText('アレルギー一覧')).toBeTruthy();
    expect(screen.queryByText('新規登録')).toBeNull();
    expect(screen.queryByText('CSV一括登録')).toBeNull();
  });

  it('園児一覧画面：管理者には登録・一括登録のボタンを出す', async () => {
    open('/staff/children', admin);
    await settled();
    expect(screen.getByText('新規登録')).toBeTruthy();
    expect(screen.getByText('CSV一括登録')).toBeTruthy();
  });

  it('園児情報入力画面（管理者）', async () => {
    open('/staff/children/new', admin);
    await settled();
    expect(screen.getByText('園児情報の登録')).toBeTruthy();
    expect(screen.getByText('確認へ進む')).toBeTruthy();
  });

  it('園児情報確認画面：直接開いたときは案内を出す', async () => {
    open('/staff/children/confirm', admin);
    expect(screen.getByText(/確認する内容がありません/)).toBeTruthy();
  });

  it('CSV一括登録画面：エラー行を判定して出す', async () => {
    open('/staff/children/csv', admin);
    await settled();
    expect(screen.getByText('取込内容を確認する')).toBeTruthy();
  });

  it('アレルギー一覧画面：全園児が対象', async () => {
    open('/staff/children/allergies', teacher);
    await settled();
    expect(screen.getByText('アレルギー一覧（全園児）')).toBeTruthy();
    // 一般（さくら組担任）にも、ひまわり組の園児が出る
    expect(document.body.textContent).toContain('井上 空');
    // 一般も印刷できる（画面詳細図「アレルギー一覧画面」(7-4) の項目2。PR #216 の直-16・直-24）
    expect(screen.getByRole('button', { name: '印刷する' }).hasAttribute('disabled')).toBe(false);
  });

  it('年度更新画面：未確定事項があるため実行できない', async () => {
    open('/staff/admin/fiscal-year', admin);
    await settled();
    expect(screen.getByText('年度更新を実行する').hasAttribute('disabled')).toBe(true);
  });

  it('職員アカウント管理画面（管理者）', async () => {
    open('/staff/admin/staff-accounts', admin);
    await settled();
    expect(screen.getAllByText('一時パスワード再発行').length).toBeGreaterThan(0);
  });

  it('招待コード管理画面：園児名でまとめて出す', async () => {
    open('/staff/admin/invitations', admin);
    await settled();
    expect(screen.getByText('一括発行')).toBeTruthy();
    expect(screen.getByText('配布用に出力')).toBeTruthy();
  });

  it('保護者アカウント管理画面：未同意者を知らせる', async () => {
    open('/staff/admin/guardian-accounts', admin);
    await settled();
    expect(document.body.textContent).toContain('同意していない保護者');
  });

  it('操作ログ参照画面（管理者）', async () => {
    open('/staff/admin/logs', admin);
    await settled();
    expect(screen.getByText('CSV出力')).toBeTruthy();
    expect(screen.getByText('操作日時')).toBeTruthy();
  });

  it('操作ログ参照画面は一般には見せない', async () => {
    open('/staff/admin/logs', teacher);
    await settled();
    expect(screen.queryByText('操作日時')).toBeNull();
  });
});

describe('保護者から見える範囲', () => {
  it('保護者は職員の画面へ入れない', async () => {
    open('/staff/diary', guardian);
    await settled();
    expect(screen.queryByText('記録日')).toBeNull();
  });

  it('共有日誌閲覧画面は無い。以前の経路を開いても日誌は出ない', async () => {
    // 日誌は園内の記録（詳細設計書「日誌の画面（作り直し）」(2-13 (1))「共有日誌閲覧画面は画面ごと外す」）。
    // 日誌 5 は西田 太郎（自児）の承認済みの個人日誌。経路が無いため入口へ戻る
    open('/guardian/diary/5', guardian);
    await settled();
    expect(document.body.textContent).not.toContain('砂場でスコップ');
    expect(document.body.textContent).not.toContain('共有された');
  });
});
