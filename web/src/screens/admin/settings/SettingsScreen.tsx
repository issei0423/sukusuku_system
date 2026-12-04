/*
 * 設定画面（管理者）
 * 典拠：詳細設計書「設定画面（管理者）」(2-14)・「設定」(4-10)、決めたこと D-15
 *
 * 経路は /staff/admin/settings（クエリ tab）。管理者だけ（一般がアドレスから開いたら職員ダッシュボードへ戻す。App.tsx の RequireAdmin）。
 * 区画は連絡帳・AI・そのほかの設定値（段14a）と、定型文・日誌の雛形（GitHub Issue #302）。クラスの区画は別の点で足す。通知の区画は、Web Push を作ると決まる
 * まで（push_available が偽のあいだ）出さない（2-14 (4)）。区画は1つの画面に並べ、「保存する」は1つ（SettingsForm）。
 * 定型文・雛形は1件ずつ保存する区画なので（2-14 (1) の表）、まとめて保存するフォームの外に置く（PhraseSettings・TemplateSettings）。
 *
 * 設定は GET /api/settings で読み、入力（SettingsForm）には読んだ値を渡す。保存したら応答（新しい値と read_at）に入れ替え、
 * ほかの管理者が先に変えていたら（409）読み直して、その旨を出す。
 */
import { useState } from 'react';
import { api } from '../../../api/client';
import type { SettingsView } from '../../../api/shapes';
import { useSession } from '../../../session';
import { useAsync } from '../../../hooks';
import { Alert, ErrorBox, Loading } from '../../../components/ui';
import { notify } from '../../../components/feedback';
import { AI_TEXT } from '../../../messages';
import SettingsForm from './SettingsForm';
import ClassSettings from './ClassSettings';
import PhraseSettings from './PhraseSettings';
import TemplateSettings from './TemplateSettings';

export default function SettingsScreen() {
  const { user } = useSession();
  const loaded = useAsync(() => api.settings(user!), [user?.account_id]);
  const [latest, setLatest] = useState<SettingsView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  /*
   * 区画は、新しい版を受け取るたびに描き直す（入力と「保存しています…」を捨てる）。読んだ時刻（read_at）は秒までなので、
   * 読んだのと同じ秒のうちに保存すると key が変わらず、確認の窓が「保存しています…」のまま残っていた（GitHub Issue #213 で見つけた）。
   * 受け取った回数を key に添える
   */
  const [version, setVersion] = useState(0);
  const view = latest ?? loaded.data;

  /** ほかの管理者が先に変えていた：読み直して、その旨を出す */
  const reload = async (message: string) => {
    setNotice(message); setSaved(false);
    try {
      setLatest(await api.settings(user!));
      setVersion((n) => n + 1);
    } catch (e) {
      setNotice(`${message}（${(e as Error).message}）`);
    }
  };

  return (
    <div className="adm settings-screen">
      <div className="page-head">
        <h1>設定</h1>
      </div>
      {notice && <Alert>{notice}</Alert>}
      {saved && <p className="settings-saved" role="status">{AI_TEXT.saved}</p>}
      {loaded.error && !latest ? <ErrorBox text={loaded.error} />
        : !view ? <Loading />
          : <SettingsForm key={`${view.read_at}#${version}`} view={view} onSaved={(v) => { setNotice(null); setSaved(true); setLatest(v); setVersion((n) => n + 1); notify(AI_TEXT.saved); }}
            onEdit={() => setSaved(false)} onConflict={(m) => void reload(m)} />}
      {/* クラスは1件ずつ保存する区画なので、まとめて保存するフォームの外に置く（詳細設計書 (2-14 (1))。GitHub Issue #302） */}
      <ClassSettings />
      <PhraseSettings />
      <TemplateSettings />
    </div>
  );
}
