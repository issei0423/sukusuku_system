/*
 * 職員（タブレット／PC）の共通レイアウト
 * 典拠：図/画面詳細図.md「職員（タブレット／PC）」(1-1)、基本設計書.md「画面基本構成」(3-5)
 */
import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../session';
import { useAsync, AUTO_REFRESH_MS } from '../hooks';
import { onLive } from '../live';
import { api, selectableClasses } from '../api/client';
import { today } from '../api/util';
import { BellIcon, Alert, Modal } from '../components/ui';
import {
  DashboardIcon, DiaryIcon, ChatIcon, NapIcon, ContactBookIcon, CalendarIcon, GrowthIcon, ChildrenIcon,
  ApprovalIcon, StaffAccountIcon, InvitationIcon, GuardianAccountIcon, FiscalYearIcon, LogIcon, MisdeliveryIcon, SettingsIcon,
  PasswordIcon, TermsIcon, LogoutIcon, CloseIcon,
} from '../components/icons';
import LiveIndicator from '../components/LiveIndicator';
import ConnectionBanner from '../components/ConnectionBanner';
import { ConfirmDialog, ToastHost } from '../components/feedback';
import SessionTimeoutWarning from '../components/SessionTimeoutWarning';
import ScreenErrorBoundary from '../components/ScreenErrorBoundary';
import { UnsavedInputContext, useUnsavedInputTracker } from '../unsavedInput';

/*
 * 項目の絵（icon）は文字に添えるだけ（components/icons.tsx の【仮置き】の決まり）。
 * 縦向き（900px 未満）では CSS で隠す（app.css。狭い左メニューで項目名を1行に保つため）
 */
const NAV = [
  { to: '/staff', label: 'ダッシュボード', icon: <DashboardIcon />, end: true, adminOnly: false },
  { to: '/staff/diary', label: '日誌', icon: <DiaryIcon />, end: false, adminOnly: false },
  { to: '/staff/chat', label: 'チャット', icon: <ChatIcon />, end: false, adminOnly: false },
  { to: '/staff/nap', label: '午睡チェック', icon: <NapIcon />, end: false, adminOnly: false },
  { to: '/staff/contact', label: '連絡帳', icon: <ContactBookIcon />, end: false, adminOnly: false },
  // 【仮置き】行事カレンダーは連絡帳の次（web/仮置き値.md「行事カレンダーの動き」）
  { to: '/staff/calendar', label: '行事カレンダー', icon: <CalendarIcon />, end: false, adminOnly: false },
  { to: '/staff/growth', label: '発達・身体', icon: <GrowthIcon />, end: false, adminOnly: false },
  { to: '/staff/children', label: '園児', icon: <ChildrenIcon />, end: false, adminOnly: false },
];

/*
 * 自分のアカウントにかかわる画面。メニューからパスワードの変更・利用規約の参照へ移る
 * （図/画面遷移図.md「共通・認証」(2) の「職員ダッシュボード／保護者ホーム｜メニューからパスワードの変更・利用規約」。
 * GitHub Issue #178 の 3）。図/画面詳細図.md「職員（タブレット／PC）」(1-1) 項目5 のサイドナビの列挙には無く、
 * 設計書どうしでそろっていない。【仮置き】職員のメニューであるサイドナビの末尾に置く（web/仮置き値.md）
 */
const ACCOUNT_NAV = [
  { to: '/staff/password', label: 'パスワードの変更', icon: <PasswordIcon /> },
  { to: '/staff/terms', label: '利用規約', icon: <TermsIcon /> },
];

const ADMIN_NAV = [
  { to: '/staff/admin/approval', label: '承認待ち', icon: <ApprovalIcon /> },
  { to: '/staff/admin/staff-accounts', label: '職員アカウント', icon: <StaffAccountIcon /> },
  { to: '/staff/admin/invitations', label: '招待コード', icon: <InvitationIcon /> },
  { to: '/staff/admin/guardian-accounts', label: '保護者アカウント', icon: <GuardianAccountIcon /> },
  { to: '/staff/admin/fiscal-year', label: '年度更新', icon: <FiscalYearIcon /> },
  { to: '/staff/admin/logs', label: '操作ログ', icon: <LogIcon /> },
  { to: '/staff/admin/misdelivery', label: '誤送信対応', icon: <MisdeliveryIcon /> },
  { to: '/staff/admin/settings', label: '設定', icon: <SettingsIcon /> },
];

export default function StaffLayout() {
  const { user, logout } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  /*
   * 保存していない入力があるときに出す、ログアウトの確認（図/画面詳細図「全画面に共通する規定」(0-2) のログアウト、
   * 基本設計書「ログアウト」(4-3)）。保護者の共通レイアウトと同じ作り（GitHub Issue #170・#304）
   */
  const [confirmLogout, setConfirmLogout] = useState(false);
  // 午睡チェックの実施中に押されたログアウト。ログアウトせずに、先に終了するよう示す（下の napRunning）
  const [napLogout, setNapLogout] = useState(false);
  const unsaved = useUnsavedInputTracker();
  /*
   * どの画面を開いていても、保護者からのチャットなどがすぐに通知の件数に表れるよう、知らせ（live.ts）を受けて
   * 読み直す。件数はダッシュボードと同じもの（チャット・日誌・午睡・発達チェック）を足している。
   * 知らせが切れている間は数秒ごとに読み直す
   */
  const summary = useAsync(() => api.staffSummary(user!), [user?.account_id],
    { refreshMs: AUTO_REFRESH_MS, live: onLive('chat', 'diary', 'nap', 'development', 'contact') });

  if (!user) return null;
  const isAdmin = user.role === '1';

  // 未対応の総数をヘッダの通知に添える（画面詳細図 1-1）。ダッシュボードに並ぶ件数の合計
  // （誤送信への対応を記録していない取り消しは、管理者にだけ数えて返る。GitHub Issue #141 の 3）
  const s = summary.data;
  const pending = s
    ? s.returned + s.unhandledChat + s.devOverdue + s.pending + s.abnormalWithoutDiary + s.misdeliveryUnrecorded
      + s.homeUnconfirmed + s.homeRevised
    : 0;

  const doLogout = async () => {
    await logout();
    // ログアウトの遷移先はログインしていた系統のトップ（基本設計書「画面遷移」(3-4)）
    navigate('/staff-top');
  };
  /*
   * 自分が開始した午睡チェックが実施中なら、ログアウトせず、先に午睡チェックを終了するよう示して止める
   * （基本設計書「ログアウト」(4-3)「午睡チェックの実施中は、先に午睡チェックを終了してからログアウトする」、
   * 図/画面詳細図「全画面に共通する規定」(0-2) のログアウト・「職員（タブレット／PC）」(1-1) 項目4「示して止める」）。
   * 実施中かは、自動ログアウトの対象外と同じ判定で見る（GET /api/session の nap_exempt。担当は開始した職員で、
   * 担当の交代は「終了 → ログアウト → 次の職員がログイン → 開始」。server/session.go の napExemption）。
   * 尋ねられないとき（届かないなど）は止めない。画面の出し分けで、権限の規則ではない（サーバのログアウトは止めない）
   */
  const napRunning = async () => {
    try { return (await api.sessionStatus(user)).nap_exempt; } catch { return false; }
  };
  /*
   * 窓の「午睡チェック画面へ」。自分が開始した実施中のクラスを、午睡チェック画面へ渡す（NapCheckScreen.tsx が state.classId で開く）。
   * 管理者は全クラスを扱え、午睡チェック画面は既定で最初のクラスを開くため、開始したクラスと違う画面が出て終了のボタンが見つからなかった。
   * 見つからないとき（尋ねられないなど）は渡さず、既定のクラスで開く
   */
  const openOwnNap = async () => {
    setNapLogout(false);
    let classId: number | null = null;
    for (const c of selectableClasses(user)) {
      try {
        const s = await api.activeSession(c.class_id, today(), user);
        if (s && s.started_staff_id === user.staff_id) { classId = c.class_id; break; }
      } catch { /* 読めないクラスは飛ばす */ }
    }
    navigate('/staff/nap', classId !== null ? { state: { classId } } : undefined);
  };
  // 保存していない入力（書きかけの日誌・メッセージなど）があれば、破棄される旨を表示して確認する（基本設計書「ログアウト」(4-3)）
  const onLogout = async () => {
    if (await napRunning()) {
      setNapLogout(true);
      return;
    }
    if (unsaved.hasUnsavedInput()) {
      setConfirmLogout(true);
      return;
    }
    void doLogout();
  };

  return (
    <div className="staff-shell">
      <a className="skip-link" href="#staff-main">本文へ移動</a>
      <header className="app-header">
        <div className="header-brand">
          <img className="header-mark" src="/crayon-smiles.png" alt="" aria-hidden="true" />
          <img className="header-wordmark" src="/login-wordmark-crayon.png" alt="すくすく" />
        </div>
        <div className="spacer" />
        {/* 相手の操作がすぐに出る状態か。切れている間は自動で読み直していることを示す（live.ts） */}
        <LiveIndicator />
        <button className="notify-btn" title="通知" aria-label={`通知 ${pending}件`} onClick={() => navigate('/staff')}>
          <BellIcon />
          {pending > 0 && <span className="notify-badge">{pending}</span>}
        </button>
        {/*
          ログイン中の職員名と所属クラスを常時置く。
          共有端末での記録者の取り違えを防ぐため（要件定義書「端末の利用形態と本人特定」(4-1-4 (4))）
        */}
        <span className="who">
          {user.class_name && <span className="cls">{user.class_name}</span>}
          {/* 担当クラスの無い一般には「フリー」の印を付ける（図/画面詳細図 (1-1) 注記。GitHub Issue #279） */}
          {user.role === '2' && !user.class_id && <span className="cls">フリー</span>}
          {user.display_name}
        </span>
        {/* 職員はログアウトをヘッダに常時表示する。共有端末での担当交代に用いる（基本設計書 3-5） */}
        <button onClick={onLogout}><LogoutIcon />ログアウト</button>
      </header>

      {/*
        サーバに届かないときの帯。午睡チェック画面では大きく出す（詳細設計書「つながっているかの表示」(2-8)）。
        本文（.main）の中に置くと本文といっしょに送られ、下へ送ったあとに届かなくなると見えている範囲の外に出る（GitHub Issue #505）。
        そのため、ヘッダのすぐ下の、送らない場所に置く（本文の枠の外なので、上に止めたタイマーや見出しとも重ならず、フォーカスも覆わない）
      */}
      <ConnectionBanner audience="staff" large={pathname.startsWith('/staff/nap')} />

      <div className="staff-body">
        <nav className="sidenav" aria-label="職員メニュー">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end}
              className={({ isActive }) => (isActive ? 'current' : '')}>
              {n.icon}{n.label}
            </NavLink>
          ))}
          {/* 「管理」は管理者にのみ表示し、一般には項目自体を出さない（画面詳細図 1-1） */}
          {isAdmin && (
            <>
              <hr />
              <div className="group-label">管理（管理者）</div>
              {ADMIN_NAV.map((n) => (
                <NavLink key={n.to} to={n.to}
                  className={({ isActive }) => (isActive ? 'current' : '')}>
                  {n.icon}{n.label}
                </NavLink>
              ))}
            </>
          )}
          <hr />
          {ACCOUNT_NAV.map((n) => (
            <NavLink key={n.to} to={n.to}
              className={({ isActive }) => (isActive ? 'current' : '')}>
              {n.icon}{n.label}
            </NavLink>
          ))}
          {/* 【仮置き】小さい画面で下の項目があることを示す（web/仮置き値.md）。 */}
          {isAdmin && <div className="sidenav-hint">↕ メニューはスクロールできます</div>}
        </nav>
        <main className="main" id="staff-main" tabIndex={-1}>
          {/*
            担当クラスの無い一般（フリー）は、全クラスを閲覧のみで見られる。ただし午睡チェックは、どのクラスでも開始・記録ができる
            （GitHub Issue #437、2026-12-04 持ち主の判断）。そのほかの記録の作成・編集はできない。
            見られる範囲と書けない理由を、メインコンテンツの先頭に示す（図/画面詳細図 (1-1) 注記、
            基本設計書「権限と利用可能機能」(6-1) ※1。GitHub Issue #127・#279）
          */}
          {user.role === '2' && !user.class_id && (
            <div style={{ marginBottom: 16 }}>
              <Alert soft>
                「フリー」です。担当クラスが割り当てられていないため、全クラスを閲覧できます。午睡チェックは開始・記録ができます（そのほかの記録の作成・編集はできません）。
                割り当てが誤りのときは、管理者へ依頼してください。
              </Alert>
            </div>
          )}
          <UnsavedInputContext.Provider value={unsaved.report}>
            {/* 画面の例外で真っ白にしない。画面を移ったら受け皿を作り直す */}
            <ScreenErrorBoundary key={pathname}>
              <Outlet />
            </ScreenErrorBoundary>
          </UnsavedInputContext.Provider>
        </main>
        <ToastHost />
        {/*
          自動ログアウトの予告と「続ける」。自動ログアウトは職員の画面に限る（基本設計書「ログイン」(4-3)）ので、
          保護者の共通レイアウトには置かない（GitHub Issue #210）
        */}
        <SessionTimeoutWarning />
      </div>

      {/*
        午睡チェックの実施中に押されたログアウト。ログアウトせずに止め、先に終了するよう示す（上の napRunning の典拠）。
        午睡チェック画面の外で押したときは、終了のボタンのある午睡チェック画面へ移る口を添える。
        【仮置き】題と文（設計に【仮置き】で入った。docs の基本設計書 第3.9版「メッセージ一覧」(4-12)。web/仮置き値.md）
      */}
      {napLogout && (
        <Modal title="午睡チェックの実施中です" onClose={() => setNapLogout(false)}
          footer={<>
            <button onClick={() => setNapLogout(false)}><CloseIcon />閉じる</button>
            {!pathname.startsWith('/staff/nap') && (
              <button className="btn-primary" onClick={() => void openOwnNap()}><NapIcon />午睡チェック画面へ</button>
            )}
          </>}>
          <p>午睡チェックの実施中は、ログアウトできません。先に午睡チェックを終了してから、ログアウトしてください。</p>
          <p className="muted">担当を交代するときは、午睡チェックを終了し、ログアウトしてから、次の職員がログインして開始します。</p>
        </Modal>
      )}

      {confirmLogout && (
        <ConfirmDialog title="保存していない入力があります" confirmLabel="破棄してログアウトする" confirmIcon={<LogoutIcon />} danger
          onConfirm={() => { setConfirmLogout(false); void doLogout(); }} onCancel={() => setConfirmLogout(false)}>
          <p>入力した内容を送信・保存していません。このままログアウトすると、入力した内容は破棄されます。</p>
          <p className="muted">残すときは、「やめる」を押してから送信・保存してください。</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
