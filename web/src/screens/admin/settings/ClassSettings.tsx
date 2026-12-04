/*
 * 設定画面の「クラス」の区画
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (6))・「クラス」(4-10 (6))、基本設計書「クラスと紐づけ」(5-3)。GitHub Issue #302
 *
 * 年度（今年度・来年度・過年度）を選び、クラス名・年齢児・担任・在籍の人数を表で出す。
 * 今年度と来年度は「＋ クラスを作る」「直す」「担任を割り当てる」。過年度は読むだけ（参照範囲の判定に使うため）。
 * クラスを消す操作は置かない（園児・担任・記録が結び付くため。誤って作ったクラスは名前を直して使う）。
 * 【要決定】1人の職員が複数クラスの担任を兼ねる扱い。決まるまで、ほかのクラスの担任を選ぶと
 * 「〇〇さんは△△組の担任です。こちらへ移しますか。」で確かめてから移す（1人1クラス）。
 */
import { useState } from 'react';
import { api, selectableClasses } from '../../../api/client';
import type { ClassAdminRow } from '../../../api/types';
import { useSession } from '../../../session';
import { useAsync } from '../../../hooks';
import { ErrorBox, Loading, Modal } from '../../../components/ui';
import { notify } from '../../../components/feedback';
import { AddIcon, CloseIcon, EditIcon, SaveIcon } from '../../../components/icons';
import { today } from '../../../api/util';

const AGES = [0, 1, 2, 3, 4, 5];
const NAME_MAX = 50;
const ageLabel = (age: number) => `${age}歳児`;

/** 文言（詳細設計書「クラス」(2-14 (6))・(4-10 (6))） */
export const CLASS_TEXT = {
  pastReadOnly: '過年度のクラスは読むだけです。名前・年齢児・担任は変えられません。',
  ageChangeNote: '年齢児を変えると、午睡チェックの間隔（園児ごとに決めていない子）が変わります。',
  moveConfirm: (staff: string, cls: string) => `${staff}さんは${cls}の担任です。こちらへ移しますか。`,
  // 【仮置き】web/仮置き値.md「設定画面のクラスの担任にいる停止した職員の注記」
  stoppedDropped: (names: string) => `停止した職員（${names}さん）は担任から外れます。`,
} as const;

export default function ClassSettings() {
  const { user } = useSession();
  // 今年度は、管理者が選べるクラス（今年度のクラス）の年度。クラスが1つも無ければ、きょうの年（4月始まり）
  const current = selectableClasses(user!)[0]?.fiscal_year ?? fallbackFiscalYear();
  const [year, setYear] = useState(current);
  const list = useAsync(() => api.adminClasses(user!, year), [year]);
  const [editing, setEditing] = useState<ClassAdminRow | 'new' | null>(null);
  const [assigning, setAssigning] = useState<ClassAdminRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writable = year >= current;

  const save = async (action: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try {
      await action();
      notify('保存しました。');
      list.reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      list.reload();
      return false;
    } finally { setBusy(false); }
  };

  return (
    <section className="card settings-section" aria-labelledby="settings-classes-title">
      <h2 id="settings-classes-title">クラス</h2>
      <label className="settings-field">
        <span>年度</span>
        <select value={year} onChange={(e) => { setError(null); setYear(Number(e.target.value)); }}>
          <option value={current}>今年度（{current}年度）</option>
          <option value={current + 1}>来年度（{current + 1}年度）</option>
          <option value={current - 1}>過年度（{current - 1}年度）</option>
        </select>
      </label>
      {!writable && <p className="muted">{CLASS_TEXT.pastReadOnly}</p>}
      {error && <p className="weak" role="alert">{error}</p>}
      {list.error ? <ErrorBox text={list.error} /> : !list.data ? <Loading /> : (
        list.data.length === 0 ? <p className="muted">この年度のクラスはまだありません。</p> : (
          <table className="list list-dense">
            <thead>
              <tr>
                <th scope="col">クラス名</th>
                <th scope="col">年齢児</th>
                <th scope="col">担任</th>
                <th scope="col">在籍の人数</th>
                {writable && <th scope="col">操作</th>}
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.class_id}>
                  <th scope="row">{c.class_name}</th>
                  <td>{ageLabel(c.age_class)}</td>
                  <td>{c.staff.length === 0 ? 'なし' : c.staff.map((s) => s.staff_name).join('・')}</td>
                  <td>{c.child_count}</td>
                  {writable && (
                    <td>
                      <span className="settings-row-actions">
                        <button type="button" className="btn-sm btn-tonal" disabled={busy} aria-label={`${c.class_name}を直す`}
                          onClick={() => { setError(null); setEditing(c); }}><EditIcon />直す</button>
                        <button type="button" className="btn-sm btn-tonal" disabled={busy} aria-label={`${c.class_name}の担任を割り当てる`}
                          onClick={() => { setError(null); setAssigning(c); }}>担任を割り当てる</button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )
      )}
      {writable && (
        <button type="button" className="btn-sm" disabled={busy || !list.data} onClick={() => { setError(null); setEditing('new'); }}>
          <AddIcon />クラスを作る
        </button>
      )}

      {editing && (
        <ClassDialog target={editing === 'new' ? null : editing} busy={busy} onCancel={() => setEditing(null)}
          onSave={async (name, age) => {
            const t = editing;
            const ok = await save(() => api.saveClass(user!, t === 'new'
              ? { fiscal_year: year, class_name: name, age_class: age }
              : { class_id: t.class_id, fiscal_year: t.fiscal_year, class_name: name, age_class: age, updated_at: t.updated_at }));
            if (ok) setEditing(null);
          }} />
      )}
      {assigning && list.data && (
        <AssignDialog target={assigning} sameYear={list.data} busy={busy} onCancel={() => setAssigning(null)}
          onSave={async (staffIds) => {
            const t = assigning;
            const ok = await save(() => api.saveClass(user!, {
              class_id: t.class_id, fiscal_year: t.fiscal_year, class_name: t.class_name, age_class: t.age_class,
              staff_ids: staffIds, updated_at: t.updated_at,
            }));
            if (ok) setAssigning(null);
          }} />
      )}
    </section>
  );
}

/** クラスが1つも無いときの今年度（4月始まり）【仮置き】web/仮置き値.md */
function fallbackFiscalYear(): number {
  // 日付は JST の today() で作る（AGENTS.md「日付と時刻は JST に固定している」）
  const t = today();
  const y = Number(t.slice(0, 4));
  return Number(t.slice(5, 7)) >= 4 ? y : y - 1;
}

function ClassDialog({ target, busy, onSave, onCancel }: {
  target: ClassAdminRow | null; busy: boolean; onSave: (name: string, age: number) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(target?.class_name ?? '');
  const [age, setAge] = useState<number | null>(target?.age_class ?? null);
  const left = NAME_MAX - [...name.trim()].length;
  return (
    <Modal title={target ? `クラスを直す（${target.class_name}）` : 'クラスを作る'} onClose={onCancel}
      footer={<>
        <button type="button" onClick={onCancel} disabled={busy}><CloseIcon />やめる</button>
        <button type="button" className="btn-primary" disabled={busy || !name.trim() || left < 0 || age === null}
          onClick={() => onSave(name, age!)}><SaveIcon />保存する</button>
      </>}>
      <label className="settings-field">
        <span>クラス名</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="muted">{left < 0 ? `クラス名は${NAME_MAX}文字以内で入力してください。` : `残り ${left} 文字`}</p>
      <fieldset className="settings-field">
        <legend>年齢児</legend>
        <div className="settings-choices">
          {AGES.map((a) => (
            <label key={a} className="settings-choice">
              <input type="radio" name="age_class" checked={age === a} onChange={() => setAge(a)} />{ageLabel(a)}
            </label>
          ))}
        </div>
      </fieldset>
      {target && age !== null && age !== target.age_class && <p className="muted">{CLASS_TEXT.ageChangeNote}</p>}
    </Modal>
  );
}

function AssignDialog({ target, sameYear, busy, onSave, onCancel }: {
  target: ClassAdminRow; sameYear: ClassAdminRow[]; busy: boolean; onSave: (staffIds: string[]) => void; onCancel: () => void;
}) {
  const { user } = useSession();
  const staff = useAsync(() => api.staffAccounts(user!), []);
  const [confirming, setConfirming] = useState(false);
  // 停止した職員は出さない（詳細設計書「クラス」(2-14 (6))）
  const active = (staff.data ?? []).filter((r) => r.account.status === '1');
  // 担任の初期値は、停止していない職員だけ。停止した職員は選べず外せないので、残すとサーバが選べない値として断る（職員の停止では担任の割り当てが消えない）。
  // 職員の一覧を読み込む前は、担任の全員を仮に入れておき、読めたら停止した職員を外す
  const [picked, setPicked] = useState<string[] | null>(null);
  const activeIds = new Set(active.map((r) => r.staff.staff_id));
  const chosen = picked ?? target.staff.map((s) => s.staff_id).filter((id) => !staff.data || activeIds.has(id));
  const setChosen = (f: (cur: string[]) => string[]) => setPicked(f(chosen));
  const stopped = staff.data ? target.staff.filter((s) => !activeIds.has(s.staff_id)) : [];
  /** 同じ年度のほかのクラスの担任になっている職員と、そのクラス */
  const otherClassOf = (staffId: string) =>
    sameYear.find((c) => c.class_id !== target.class_id && c.staff.some((s) => s.staff_id === staffId));
  const moving = chosen.map((id) => ({ id, from: otherClassOf(id) })).filter((x) => x.from);
  const nameOf = (id: string) => active.find((r) => r.staff.staff_id === id)?.staff.staff_name ?? id;

  return (
    <Modal title={`担任を割り当てる（${target.class_name}）`} onClose={onCancel}
      footer={<>
        <button type="button" onClick={onCancel} disabled={busy}><CloseIcon />やめる</button>
        {confirming
          ? <button type="button" className="btn-primary" disabled={busy} onClick={() => onSave(chosen)}><SaveIcon />移す</button>
          : <button type="button" className="btn-primary" disabled={busy || !staff.data}
            onClick={() => (moving.length > 0 ? setConfirming(true) : onSave(chosen))}><SaveIcon />保存する</button>}
      </>}>
      {staff.error ? <ErrorBox text={staff.error} /> : !staff.data ? <Loading /> : confirming ? (
        <div role="alert">
          {moving.map((m) => <p key={m.id}>{CLASS_TEXT.moveConfirm(nameOf(m.id), m.from!.class_name)}</p>)}
        </div>
      ) : (
        <fieldset className="settings-field">
          <legend>担任にする職員</legend>
          {stopped.length > 0 && <p className="muted">{CLASS_TEXT.stoppedDropped(stopped.map((s) => s.staff_name).join('・'))}</p>}
          <div className="settings-choices">
            {active.map((r) => (
              <label key={r.staff.staff_id} className="settings-choice">
                <input type="checkbox" checked={chosen.includes(r.staff.staff_id)}
                  onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, r.staff.staff_id] : cur.filter((x) => x !== r.staff.staff_id)))} />
                {r.staff.staff_name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </Modal>
  );
}
