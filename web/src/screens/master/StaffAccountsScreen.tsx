/*
 * 職員アカウント管理画面（管理者）
 * 典拠：基本設計書.md「画面の一覧」(3-2)
 *      「職員アカウントの発行・停止、一時パスワードの再発行、ロックの解除」
 *
 * 職員アカウントは管理者が発行する。自己登録の導線は職員側に置かない
 * （画面詳細図 2-1、要件定義書「アカウントの管理」(4-1-2)）。
 *
 * アカウントの操作は、保存前に確認ダイアログを挟む（基本設計書「画面の洗い出しの考え方」(3-1)）。
 * 停止・再開・一時パスワードの再発行を1回押すだけで確定させない（GitHub Issue #107）。
 */
import { useState } from 'react';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api, selectableClasses } from '../../api/client';
import { Loading, ErrorBox, Field, Alert, Modal, Tag } from '../../components/ui';
import { ConfirmDialog, notify } from '../../components/feedback';
import { ROLE, ACCOUNT_STATUS } from '../../api/codes';
import { validateStaffAccountInput } from '../../api/util';
import type { Role } from '../../api/types';
import { around, focusAfter, focusedNow } from '../../focusAfter';
import { AddIcon, CloseIcon, SaveIcon, SuspendIcon, StartIcon, ResetPasswordIcon } from '../../components/icons';

type Row = Awaited<ReturnType<typeof api.staffAccounts>>[number];
type Pending = { kind: 'stop' | 'resume' | 'reissue'; row: Row };

const EMPTY_FORM = { staff_id: '', staff_name: '', email: '', role: '2' as Role, class_id: '' as number | '' };

/** 使われている職員IDの次の番号。S001 の形だけを数える */
function nextStaffId(rows: Row[]): string {
  const max = rows.reduce((m, r) => {
    const hit = /^S(\d+)$/.exec(r.staff.staff_id);
    return hit ? Math.max(m, Number(hit[1])) : m;
  }, 0);
  return `S${String(max + 1).padStart(3, '0')}`;
}

/** メールアドレスを「@」の前で折れるようにする。表が箱に収まらないときだけ折れる（見直し m7a-06） */
function breakAtSign(email: string) {
  const at = email.indexOf('@');
  return at < 0 ? email : <>{email.slice(0, at)}<wbr />{email.slice(at)}</>;
}

export default function StaffAccountsScreen() {
  const { user } = useSession();
  const [tick, setTick] = useState(0);
  const { data, error: loadError, loading } = useAsync(() => api.staffAccounts(user!), [tick]);
  const classesForUser = selectableClasses(user!);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 続けて発行しても、前の人の一時パスワードを消さない（GitHub Issue #123）
  const [issued, setIssued] = useState<{ name: string; password: string }[]>([]);
  const remember = (name: string, password: string) =>
    setIssued((list) => [...list.filter((x) => x.name !== name), { name, password }]);

  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  // ダイアログの中で起きた誤りは、ダイアログの中に出す。後ろに出すと隠れて読めない（GitHub Issue #123）
  const [formError, setFormError] = useState<string | null>(null);

  const [editing, setEditing] = useState<{ staffId: string; accountId: number; name: string; role: Role; classId: number | '' } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const reload = () => setTick((n) => n + 1);

  const openCreate = () => {
    setFormError(null);
    setForm({ ...EMPTY_FORM, staff_id: data ? nextStaffId(data) : '' });
    setCreating(true);
  };

  const create = async () => {
    setFormError(null);
    // 前後の空白を除いてから、必須・桁数・ログインIDの形式を確かめる。サーバも同じ規則で断る
    // （基本設計書「入力項目の制約値」(4-9)、GitHub Issue #167 の 1）
    const staffId = form.staff_id.trim();
    const staffName = form.staff_name.trim();
    const email = form.email.trim();
    const inputError = validateStaffAccountInput(staffId, staffName, email, form.role);
    if (inputError) { setFormError(inputError); return; }
    setBusy(true);
    try {
      const temp = await api.createStaffAccount(user!, {
        ...form, staff_id: staffId, staff_name: staffName, email,
        class_id: form.class_id === '' ? null : form.class_id,
      });
      remember(staffName, temp);
      setCreating(false);
      notify(`${staffName} さんのアカウントを発行しました`);
      reload();
    } catch (e) { setFormError((e as Error).message); } finally { setBusy(false); }
  };

  /*
   * 管理者が1名になる操作か。停止・ロールの変更のどちらにも警告を出す（要件定義書「管理者が1名になる操作（停止・削除・
   * ロールの変更）に対して、システムは警告を表示する」、画面詳細図「職員アカウント管理画面」(7-6)。GitHub Issue #167 の 2）。
   * 対象が有効な管理者で、有効な管理者が2名以下なら、操作のあとに1名以下になる
   */
  const leavesOneAdmin = (accountId: number) =>
    data?.find((r) => r.account.account_id === accountId)?.account.role === '1'
    && data.find((r) => r.account.account_id === accountId)?.account.status === '1'
    && data.filter((r) => r.account.role === '1' && r.account.status === '1').length <= 2;

  const openEdit = (r: Row) => {
    setEditError(null);
    setEditing({
      staffId: r.staff.staff_id, accountId: r.account.account_id, name: r.staff.staff_name, role: r.account.role,
      classId: classesForUser.find((c) => c.class_name === r.className)?.class_id ?? '',
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setEditError(null); setBusy(true);
    try {
      await api.updateStaffAccount(user!, editing.staffId, {
        staff_name: editing.name, role: editing.role, class_id: editing.classId === '' ? null : editing.classId,
      });
      notify(`${editing.name} さんの情報を変更しました`);
      setEditing(null);
      reload();
    } catch (e) { setEditError((e as Error).message); } finally { setBusy(false); }
  };

  const run = async () => {
    if (!pending) return;
    const { kind, row } = pending;
    const name = row.staff.staff_name;
    setError(null); setBusy(true);
    try {
      if (kind === 'reissue') {
        remember(name, await api.reissueTempPassword(user!, row.account.account_id));
        notify(`${name} さんの一時パスワードを再発行しました`);
      } else {
        await api.setAccountStatus(user!, row.account.account_id, kind === 'stop' ? '2' : '1');
        notify(kind === 'stop' ? `${name} さんのアカウントを停止しました` : `${name} さんのアカウントを再開しました`);
      }
      reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); setPending(null); }
  };

  /*
   * 押した「ロック解除」は、解除して読み直すと消え、フォーカスが body に落ちていた（WCAG 2.4.3、GitHub Issue #213）。
   * 消えたら、同じ行の押せる最初のもの（「変更」）→ 一覧 → 本文（main）へ移す（窓の部品の returnWithin と同じ順。src/focusAfter.ts）。
   * 解除できなかったときはボタンが残り、フォーカスも残るので動かさない
   */
  const unlock = async (r: Row) => {
    const pressed = focusedNow();
    const near = around(pressed, ['tr', 'section']);
    setError(null);
    try {
      await api.unlock(user!, r.account.account_id);
      notify(`${r.staff.staff_name} さんのロックを解除しました`);
      reload();
      focusAfter(pressed, () => (pressed?.isConnected ? null : near() ?? document.querySelector<HTMLElement>('main')));
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="adm">
      <div className="page-head">
        <h1>職員アカウント</h1>
        <div className="spacer" />
        <button className="btn-primary" onClick={openCreate}><AddIcon />アカウントを発行</button>
      </div>

      {error && <div style={{ marginBottom: 16 }}><Alert>{error}</Alert></div>}
      {issued.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Alert soft>
            一時パスワードを本人へ口頭または手渡しで伝えてください。この表示を閉じると再表示できません。
            <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
              {issued.map((x) => (
                <li key={x.name}>{x.name} さん：<strong style={{ fontFamily: 'monospace' }}>{x.password}</strong></li>
              ))}
            </ul>
            <button className="btn-sm btn-quiet" onClick={() => setIssued([])}>閉じる</button>
          </Alert>
        </div>
      )}

      <section className="card">
        {loading && <Loading />}
        {loadError && <ErrorBox text={loadError} />}
        {data && (
          <table className="list list-dense">
            <thead>
              <tr><th scope="col">職員ID</th><th scope="col">氏名</th><th scope="col">ログインID</th><th scope="col">ロール</th><th scope="col">担当クラス</th><th scope="col">状態</th><th scope="col">操作</th></tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.staff.staff_id}>
                  <td className="nowrap">{r.staff.staff_id}</td>
                  <td className="nowrap">{r.staff.staff_name}</td>
                  {/* ログインID（メールアドレス）は、表が箱に収まらないときだけ「@」の前で折る（見直し m7a-06） */}
                  <td className="list-wrap muted">{breakAtSign(r.account.email)}</td>
                  <td className="nowrap">{ROLE[r.account.role]}</td>
                  {/* 担当クラスの無い一般には「フリー」の印を付ける（図/画面詳細図「職員アカウント管理画面」(7-6) 項目4）。クラスが無いときの className は「―」 */}
                  <td className="nowrap">
                    {r.account.role === '2' && r.className === '―' ? <Tag label="フリー" className="tag-plain" /> : r.className}
                  </td>
                  <td className="list-wrap">
                    <Tag label={ACCOUNT_STATUS[r.account.status]}
                      className={r.account.status === '1' ? 'tag-plain' : 'tag-draft'} />
                    {/* 札の役割（web/仮置き値.md「職員の画面の札の色」）：ふつうの「有効」は plain、止まっている「停止」は draft、ロック中は期限・誤りの札（.tag-warn）、一時パスワードは状態でない属性なので plain */}
                    {r.locked && <> <Tag label="ロック中" className="tag-warn" /></>}
                    {r.account.is_temp_password && <> <Tag label="一時パスワード" /></>}
                  </td>
                  <td>
                    {/* 行でする作業（ロック解除・変更）はトーナル、ほかはテキストボタン（行ごとにくり返すので塗らない。r2c-03） */}
                    <div className="list-actions is-one-line-pc">
                      {r.locked && <button className="btn-sm btn-tonal" onClick={() => unlock(r)}>ロック解除</button>}
                      <button className="btn-sm btn-tonal" onClick={() => openEdit(r)}>変更</button>
                      {/* 一時パスワード再発行・停止は、確認の窓を挟む危ない操作なので警告のテキストボタン（.btn-quiet.btn-danger。見直し m7a-17）。再開はふつうのテキストボタン */}
                      <button className="btn-sm btn-quiet btn-danger" onClick={() => setPending({ kind: 'reissue', row: r })}>
                        一時パスワード再発行
                      </button>
                      {r.account.account_id !== user!.account_id && (
                        <button className={r.account.status === '1' ? 'btn-sm btn-quiet btn-danger' : 'btn-sm btn-quiet'}
                          onClick={() => setPending({ kind: r.account.status === '1' ? 'stop' : 'resume', row: r })}>
                          {r.account.status === '1' ? '停止' : '再開'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="note">
        <div className="muted">
          {/* ログインIDはロールをまたいで園内で一意（基本設計書「アカウント（m_account）」(5-2)） */}
          ログインIDのメールアドレスは、ロールをまたいで園内で一意です。
          停止したアカウントのログインIDも、別のアカウントには使えません。
          <br />
          氏名・ロール・担当クラスは「変更」から直せます。職員IDとログインIDは変えられません。
          <br />
          一時パスワードには有効期限があります。期限切れはロックとは別の状態として扱います。
        </div>
      </section>

      {creating && (
        <Modal title="職員アカウントの発行" onClose={() => setCreating(false)}
          footer={<>
            <button onClick={() => setCreating(false)} disabled={busy}><CloseIcon />やめる</button>
            <button className="btn-primary" onClick={create}
              disabled={busy || !form.staff_id || !form.staff_name || !form.email}><AddIcon />発行する</button>
          </>}>
          {formError && <Alert>{formError}</Alert>}
          <div className="stack">
            {/* 桁数は基本設計書「入力項目の制約値」(4-9)：職員ID 20文字・氏名 50文字・ログインID 254文字 */}
            <Field label="職員ID" required>
              <input type="text" value={form.staff_id} maxLength={20}
                onChange={(e) => setForm({ ...form, staff_id: e.target.value })} />
            </Field>
            <Field label="氏名" required>
              <input type="text" value={form.staff_name} maxLength={50}
                onChange={(e) => setForm({ ...form, staff_name: e.target.value })} />
            </Field>
            <Field label="ログインID（メールアドレス）" required>
              <input type="email" value={form.email} maxLength={254}
                onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="ロール" required>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                <option value="2">一般（保育士）</option>
                <option value="1">管理者（園長・主任）</option>
              </select>
            </Field>
            <Field label="担当クラス">
              <select value={form.class_id}
                onChange={(e) => setForm({ ...form, class_id: e.target.value ? Number(e.target.value) : '' })}>
                <option value="">割り当てない（フリー）</option>
                {classesForUser.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_name}</option>)}
              </select>
            </Field>
            {/*
              一般で担当クラスを割り当てないと「フリー」になる。発行の時点で、できることとできないことを知らせる
              （図/画面詳細図「職員アカウント管理画面」(7-6)「一般（保育士）で担当クラスを割り当てないときは「フリー」となり、
              全クラスを閲覧のみで見られ、記録の作成・編集はできない（午睡チェックの開始・記録を除く）ことを、入力領域に示す」。
              GitHub Issue #127）
            */}
            {form.role === '2' && form.class_id === '' && (
              <Alert soft>
                一般（保育士）で担当クラスを割り当てないと「フリー」になり、全クラスを閲覧のみで見られます。
                記録の作成・編集はできません（午睡チェックの開始・記録を除く）。
              </Alert>
            )}
            <div className="muted">
              職員IDには、使われている番号の次を入れてあります。
              発行すると一時パスワードが表示されます。本人が初回ログインで変更するまで、ほかの機能は使えません。
            </div>
          </div>
        </Modal>
      )}

      {editing && (
        <Modal title="職員の情報の変更" onClose={() => setEditing(null)}
          footer={<>
            <button onClick={() => setEditing(null)} disabled={busy}><CloseIcon />やめる</button>
            <button className="btn-primary" onClick={saveEdit} disabled={busy || !editing.name.trim()}><SaveIcon />変更する</button>
          </>}>
          {editError && <Alert>{editError}</Alert>}
          <div className="stack">
            <Field label="職員ID">
              <input type="text" value={editing.staffId} disabled />
            </Field>
            <Field label="氏名" required>
              <input type="text" value={editing.name} maxLength={50}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </Field>
            <Field label="ロール" required>
              <select value={editing.role} disabled={editing.accountId === user!.account_id}
                onChange={(e) => setEditing({ ...editing, role: e.target.value as Role })}>
                <option value="2">一般（保育士）</option>
                <option value="1">管理者（園長・主任）</option>
              </select>
            </Field>
            {editing.accountId === user!.account_id && (
              <div className="muted">自分のロールは変更できません。</div>
            )}
            {/* 管理者が1名になる操作には警告する（画面詳細図「職員アカウント管理画面」(7-6)） */}
            {editing.role === '2' && leavesOneAdmin(editing.accountId) && (
              <Alert>
                この変更で、管理者が1名になります。管理者がパスワードを忘れたときに、再発行できる人が居なくなります。
                管理者は2名以上にしておいてください。
              </Alert>
            )}
            <Field label="担当クラス">
              <select value={editing.classId}
                onChange={(e) => setEditing({ ...editing, classId: e.target.value ? Number(e.target.value) : '' })}>
                <option value="">割り当てない（フリー）</option>
                {classesForUser.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_name}</option>)}
              </select>
            </Field>
            <div className="muted">
              担当クラスを変えると、その職員が参照できる園児・日誌・チャットが切り替わります。
              変更の前後は操作ログに残ります。
            </div>
          </div>
        </Modal>
      )}

      {pending?.kind === 'stop' && (
        <ConfirmDialog title="アカウントの停止" confirmLabel="停止する" confirmIcon={<SuspendIcon />} danger busy={busy}
          onConfirm={run} onCancel={() => setPending(null)}>
          <p>{pending.row.staff.staff_name} さん（{ROLE[pending.row.account.role]}）のアカウントを停止します。</p>
          <p className="muted">停止すると、{pending.row.staff.staff_name} さんはログインできなくなります。「再開」で戻せます。</p>
          {pending.row.account.role === '1' && (leavesOneAdmin(pending.row.account.account_id) ? (
            <Alert>
              管理者のアカウントです。この停止で、管理者が1名になります。管理者がパスワードを忘れたときに、再発行できる人が居なくなります。
              管理者は2名以上にしておいてください。
            </Alert>
          ) : (
            <Alert soft>管理者のアカウントです。停止すると、承認やアカウント管理を行える人が1人減ります。</Alert>
          ))}
        </ConfirmDialog>
      )}
      {pending?.kind === 'resume' && (
        <ConfirmDialog title="アカウントの再開" confirmLabel="再開する" confirmIcon={<StartIcon />} busy={busy}
          onConfirm={run} onCancel={() => setPending(null)}>
          <p>{pending.row.staff.staff_name} さんのアカウントを再開します。再開すると、ふたたびログインできるようになります。</p>
        </ConfirmDialog>
      )}
      {pending?.kind === 'reissue' && (
        <ConfirmDialog title="一時パスワードの再発行" confirmLabel="再発行する" confirmIcon={<ResetPasswordIcon />} danger busy={busy}
          onConfirm={run} onCancel={() => setPending(null)}>
          <p>{pending.row.staff.staff_name} さんの一時パスワードを再発行します。</p>
          <p className="muted">
            いまのパスワードは、再発行した時点で使えなくなります。元には戻せません。
            本人が次にログインするときに、パスワードの変更が必要になります。
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
