/*
 * 職員用トップ／保護者用トップ
 * 典拠：図/画面詳細図.md「職員用トップ／保護者用トップ」(2-1)・「ログイン中に入口を開いたとき」(2-2)
 *
 * 職員用と保護者用は同じ様式で、入口だけが異なる。
 * 新規登録の導線は保護者用トップにのみ置く（職員アカウントは管理者が発行するため）。
 */
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import PublicLayout from '../../layouts/PublicLayout';
import { Field, Alert } from '../../components/ui';
import { useSession } from '../../session';
import { api } from '../../api/client';
import { authMessages } from '../../api/authMessages';
import type { LoginError } from '../../api/client';
import DemoAccounts from './DemoAccounts';
import QuickLogin from './QuickLogin';
import { LoginIcon, SignUpIcon, LogoutIcon, BackIcon } from '../../components/icons';

export default function TopScreen({ entrance }: { entrance: 'staff' | 'guardian' }) {
  const { user, setUser, setEntrance, logout } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // 初期値は、職員用トップはオフ（共有端末のため）、保護者用トップはオン（図/画面詳細図 (2-1) 項目4）
  const [remember, setRemember] = useState(entrance === 'guardian');
  const [error, setError] = useState<LoginError | null>(null);
  const [busy, setBusy] = useState(false);
  // ログイン中にサーバがセッションを切ったため、ここへ戻されたとき（App.tsx。GitHub Issue #159）
  const sessionEnded = (useLocation().state as { sessionEnded?: boolean } | null)?.sessionEnded === true;

  /*
   * ログイン中はログインフォームを表示しない。
   * 系統・アカウントを問わず新しいログインを成立させないため（要件定義書「同時ログインの扱い」(4-1-1)）。
   * 案内にログイン中の氏名・ロールを出さない。共有端末で前の利用者を第三者に示さないため。
   */
  if (user) return <LoggedInNotice />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await login(email, password);
  };

  const login = async (loginId: string, pass: string) => {
    setBusy(true);
    setError(null);
    try {
      const u = await api.login(loginId, pass, entrance);
      setEntrance(entrance);
      setUser(u);
      // 一時パスワード中と規約の再同意が必要なときは、完了するまで他の画面へ進めない（基本設計書 3-4）
      if (u.is_temp_password) navigate('/password-change');
      else if (!u.terms_agreed) navigate('/terms-agree');
      else navigate(u.role === '3' ? '/guardian' : '/staff');
    } catch (err) {
      try { setError(JSON.parse((err as Error).message) as LoginError); }
      catch { setError({ kind: 'credential' }); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout>
      <h1 className="public-title">
        {entrance === 'staff' ? '職員用の入口' : '保護者用の入口'}
      </h1>

      <form className="stack" onSubmit={submit}>
        <Field label="ログインID" required>
          <input type="email" value={email} autoComplete="username" maxLength={254}
            placeholder="example@hoiku.example.jp"
            onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="パスワード" required>
          <input type="password" value={password} autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <label>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          ログイン状態を保持する
        </label>

        {sessionEnded && !error && <Alert soft>ログインの状態が切れました。もう一度ログインしてください。</Alert>}
        {error && <LoginErrorView error={error}
          onLogout={() => { setError(null); void logout(); }} />}

        <button className="btn-primary btn-block" type="submit" disabled={busy}>
          <LoginIcon />{busy ? 'ログインしています…' : 'ログイン'}
        </button>
      </form>

      {/* 新規登録の導線は保護者用トップにのみ置く（画面詳細図 2-1） */}
      {entrance === 'guardian' && (
        <div className="public-signup">
          <span className="muted">はじめての方</span>
          <Link className="btn" to="/signup"><SignUpIcon />招待コードで新規登録</Link>
        </div>
      )}

      <div className="public-switch">
        <Link className="btn btn-quiet btn-sm" to={entrance === 'staff' ? '/' : '/staff-top'}>
          {entrance === 'staff' ? '保護者の方はこちら' : '職員の方はこちら'}
        </Link>
      </div>

      {/* デモ用のビルド（npm run build:demo）でだけ置く。本番のビルドには入れない（QuickLogin.tsx） */}
      {import.meta.env.VITE_DEMO_QUICK_LOGIN === '1' && (
        <QuickLogin entrance={entrance} onLogin={(m, p) => { void login(m, p); }} />
      )}

      {/* 手元の開発サーバでだけ出す。本番のビルドには入れない（DemoAccounts.tsx） */}
      {import.meta.env.DEV && (
        <DemoAccounts entrance={entrance} onPick={(m, p) => { setEmail(m); setPassword(p); }} />
      )}
    </PublicLayout>
  );
}

/**
 * ログイン中に入口・新規登録を開いたときの案内（画面詳細図 2-2）。
 * 新規登録画面（SignUpScreen）も使う。登録が成立するとセッションが新しい保護者に置き換わり、
 * 上書きログインと同じことになるため（基本設計書「ログイン」(4-3)。GitHub Issue #159）
 */
export function LoggedInNotice({ onLoggedOut }: { onLoggedOut?: () => void }) {
  const { logout } = useSession();
  const navigate = useNavigate();
  return (
    <PublicLayout>
      <h1>ログイン中</h1>
      <p>すでにログインしています。</p>
      <p>別のアカウントでログインするには、先にログアウトしてください。</p>
      <div className="stack">
        <button className="btn-primary btn-block" onClick={() => { void logout().then(onLoggedOut); }}><LogoutIcon />ログアウトする</button>
        <button className="btn-block" onClick={() => navigate(-1)}><BackIcon />前の画面へ戻る</button>
      </div>
    </PublicLayout>
  );
}

/** 誤った系統でのログインは成立させず、正しい入口を案内する（画面詳細図 2-1） */
function LoginErrorView({ error, onLogout }: {
  error: LoginError; onLogout: () => void;
}) {
  if (error.kind === 'wrong_entrance') {
    return (
      <Alert>
        {authMessages.wrongEntrance}
        {' '}
        <Link to={error.correct === 'staff' ? '/staff-top' : '/'}>
          {error.correct === 'staff' ? '職員用トップへ' : '保護者用トップへ'}
        </Link>
      </Alert>
    );
  }
  if (error.kind === 'locked') {
    return <Alert>{authMessages.locked}</Alert>;
  }
  if (error.kind === 'suspended') {
    return <Alert>{authMessages.suspended}</Alert>;
  }
  // 文言は基本設計書「メッセージ一覧」(4-12)「一時パスワードの期限切れ」による（GitHub Issue #159）
  if (error.kind === 'temp_expired') {
    return <Alert>{authMessages.tempExpired}</Alert>;
  }
  /*
   * ログインより前に開いておいた別のタブから送ったとき。サーバは新しいログインを成立させず、
   * ログイン中のセッションをそのまま残す（基本設計書「ログイン」(4-3)。GitHub Issue #159）。
   * 上のログイン中の案内と同じく、ログイン中の氏名・ロールは出さない
   */
  if (error.kind === 'already_logged_in') {
    // 誤りではないので知らせの帯にする。押したログインの答えなので、ほかの答えと同じく alert で読み上げる（見直し m7a-02）
    return (
      <Alert soft role="alert">
        すでにログインしています。別のアカウントでログインするには、先にログアウトしてください。
        {' '}
        <button type="button" className="btn-sm" onClick={onLogout}>ログアウトする</button>
      </Alert>
    );
  }
  // 送信元の失敗が続いたとき（server/attempts.go。GitHub Issue #236 の 6）
  if (error.kind === 'too_many_attempts') {
    return <Alert>失敗が続いたため、しばらく受け付けを止めています。時間をおいてからお試しください。</Alert>;
  }
  // 残りの試行回数は示さない（authMessages.ts）
  // ログインIDが空のときは、認証の失敗とは別の文で必須の旨を示す（サーバ・モックが返す。図/画面詳細図 (2-1) 項目2「入力：必須」。【仮置き】文言は web/仮置き値.md。GitHub Issue #454）
  if (error.kind === 'login_id_required') return <Alert>{authMessages.loginIdRequired}</Alert>;
  return <Alert>{authMessages.loginFailed}</Alert>;
}
