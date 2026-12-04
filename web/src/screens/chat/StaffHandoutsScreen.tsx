/*
 * 配布物管理画面（職員・タブレット／PC）
 * 典拠：図/画面詳細図.md「配布物管理画面」
 *
 * 掲載は職員（管理者・一般）が行える。あて先は、管理者は園全体とどのクラスでも、一般は園全体と自分の担任クラスだけ
 * （担任クラスの無い一般は園全体だけ）。取り下げられるのは、掲載した本人と管理者。
 * 経緯：当初は管理者だけとしていたが、効率化のために広げた（Issue #436。2026-12-04 持ち主の判断）。
 * 掲載すると、園全体向けは園チャット、クラス向けはそのクラスグループへ知らせが流れる。
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsync } from '../../hooks';
import { onLive } from '../../live';
import { useSession } from '../../session';
import { api, selectableClasses, settingNumber, settingText } from '../../api/client';
import { Loading, ErrorBox, Empty, Field, Alert, Modal, Tag } from '../../components/ui';
import HandoutViewer from '../../components/HandoutViewer';
import { notify } from '../../components/feedback';
import { HANDOUT_TYPE } from '../../api/codes';
import { formatFileSize, formatMonth, formatMDHM, today } from '../../api/util';
import type { Handout } from '../../api/types';
import { BackIcon, AddIcon, CloseIcon, UndoIcon, ForwardIcon } from '../../components/icons';

export default function StaffHandoutsScreen() {
  const { user } = useSession();
  const isAdmin = user!.role === '1';
  // 掲載のあて先にできるクラス。一般は自分の担任クラスだけ（selectableClasses はフリーに全クラスを返すため絞る）
  const classesForUser = selectableClasses(user!).filter((c) => isAdmin || c.class_id === user!.class_id);
  // 取り下げられるのは、掲載した本人と管理者
  const canWithdraw = (h: Handout) => isAdmin || h.posted_staff_id === user!.staff_id;

  const [type, setType] = useState('');
  const [tick, setTick] = useState(0);
  // ほかの管理者の掲載・取り下げも、開いたままで読み直す（live.ts）
  const { data, error: loadError, loading } = useAsync(() => api.handouts(user!, { type }), [type, tick],
    { live: onLive('handout') });

  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Handout | null>(null);
  const [withdrawing, setWithdrawing] = useState<Handout | null>(null);

  // 掲載の入力
  const [formOpen, setFormOpen] = useState(false);
  const [fType, setFType] = useState('1');
  const [fTitle, setFTitle] = useState('');
  const [fMonth, setFMonth] = useState(today().slice(0, 7));
  const [fClass, setFClass] = useState<number | ''>('');
  const [file, setFile] = useState<{ name: string; type: string; size: number } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const allowed = settingText('handout.allowed_types', 'application/pdf,image/jpeg,image/png').split(',');
  const maxMB = settingNumber('attachment.max_size_mb', 10);

  const openForm = () => {
    setFType('1'); setFTitle(''); setFMonth(today().slice(0, 7)); setFClass(''); setFile(null);
    setFormError(null); setFormOpen(true);
  };

  const post = async () => {
    setFormError(null);
    if (!file) { setFormError('ファイルを選んでください'); return; }
    setBusy(true);
    try {
      await api.postHandout(user!, {
        handout_type: fType, title: fTitle, target_month: fMonth, class_id: fClass === '' ? null : fClass,
        file_name: file.name, file_type: file.type, file_size: file.size,
      });
      setFormOpen(false);
      setTick((n) => n + 1);
      // 操作が通ったことを画面の下端に出す（図/画面詳細図.md「全画面に共通する規定」(0-2)「完了の表示」。GitHub Issue #175 の 5）
      notify(`「${fTitle.trim()}」を掲載しました`);
    } catch (e) { setFormError((e as Error).message); } finally { setBusy(false); }
  };

  const withdraw = async () => {
    if (!withdrawing) return;
    setError(null);
    try {
      await api.withdrawHandout(user!, withdrawing.handout_id);
      setWithdrawing(null);
      setTick((n) => n + 1);
      notify(`「${withdrawing.title}」を取り下げました`);
    } catch (e) { setError((e as Error).message); setWithdrawing(null); }
  };

  return (
    <div style={{ maxWidth: 1000 }}>
      <div className="page-head">
        <Link className="btn btn-quiet btn-sm" to="/staff/chat"><BackIcon />チャットへ</Link>
        <h1>園からの配布物</h1>
        <div className="spacer" />
        <button className="btn-primary" onClick={openForm}><AddIcon />配布物を掲載する</button>
      </div>

      {error && <div style={{ marginBottom: 16 }}><Alert>{error}</Alert></div>}

      <section className="chat-sheet">
        <div className="filterbar">
          <Field label="種類">
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">すべて</option>
              {Object.entries(HANDOUT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>
      </section>

      <section className="chat-sheet">
        {loading && <Loading />}
        {loadError && <ErrorBox text={loadError} />}
        {data?.length === 0 && <Empty text="掲載中の配布物はありません。" />}
        {data && data.length > 0 && (
          <table className="list list-dense">
            <thead>
              <tr><th scope="col">対象の月</th><th scope="col">種類</th><th scope="col">題名</th><th scope="col">対象</th><th scope="col">ファイル</th><th scope="col">掲載</th><th scope="col">操作</th></tr>
            </thead>
            <tbody>
              {data.map((h) => (
                <tr key={h.handout_id}>
                  <td className="nowrap">{formatMonth(h.target_month)}</td>
                  {/* 配布物の種類は状態でないので plain（まだ済んでいないものの青にしない。見直し m7a-08） */}
                  <td className="nowrap"><Tag label={HANDOUT_TYPE[h.handout_type] ?? 'その他'} /></td>
                  <td className="list-title">{h.title}</td>
                  <td className="nowrap">{h.class_name ?? '園全体'}</td>
                  <td className="nowrap">
                    {h.file_type === 'application/pdf' ? 'PDF' : '画像'}・{formatFileSize(h.file_size)}
                  </td>
                  <td className="list-wrap"><span className="nowrap">{formatMDHM(h.posted_at)}</span> <span className="nowrap">{h.posted_staff_name}</span></td>
                  <td>
                    {/* 行から開くだけの「開く」はテキストと進む印、取り下げは確かめの窓を挟む危ない操作なので警告のテキスト（見直し m7a-05・m7a-17） */}
                    <div className="list-actions">
                      <button className="btn-sm btn-quiet" onClick={() => setOpened(h)}>開く<ForwardIcon /></button>
                      {canWithdraw(h) && <button className="btn-sm btn-quiet btn-danger" onClick={() => setWithdrawing(h)}>取り下げ</button>}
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
          園だより・献立表など、保護者があとから見返すものを掲載します。保護者は「チャット・お知らせ」の「園からの配布物」から、月ごとに見られます。
          <br />
          園全体向けはすべての保護者に、クラス向けはそのクラスに在籍する園児の保護者にだけ表示されます。
          {!isAdmin && <><br />取り下げられるのは、掲載した本人と管理者です。</>}
        </div>
      </section>

      {formOpen && (
        <Modal title="配布物の掲載" onClose={() => setFormOpen(false)}
          footer={<>
            <button onClick={() => setFormOpen(false)} disabled={busy}><CloseIcon />やめる</button>
            <button className="btn-primary" onClick={post} disabled={busy || !fTitle.trim() || !file}><AddIcon />掲載する</button>
          </>}>
          <div className="stack">
            {formError && <Alert>{formError}</Alert>}
            <Field label="種類" required>
              <select value={fType} onChange={(e) => setFType(e.target.value)}>
                {Object.entries(HANDOUT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="題名" required>
              <input type="text" value={fTitle} maxLength={50} placeholder="例：10月の献立表"
                onChange={(e) => setFTitle(e.target.value)} />
              <div className="muted">残り {50 - [...fTitle].length} 文字</div>
            </Field>
            <Field label="対象の月" required>
              <input type="month" value={fMonth} onChange={(e) => setFMonth(e.target.value)} style={{ maxWidth: 200 }} />
            </Field>
            <Field label="対象" required>
              <select value={fClass} onChange={(e) => setFClass(e.target.value ? Number(e.target.value) : '')}>
                <option value="">園全体</option>
                {classesForUser.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_name}</option>)}
              </select>
            </Field>
            <Field label="ファイル" required>
              <input type="file" accept={allowed.join(',')} aria-label="ファイル"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  setFile(f ? { name: f.name, type: f.type, size: f.size } : null);
                }} />
              <div className="muted">PDF・JPEG・PNG、{maxMB}MB まで</div>
            </Field>
            {/* 誰に届くかを、掲載する前に示す（保護者に届く知らせの帯。見直し m7c-02） */}
            <Alert reach>
              {fClass === ''
                ? 'すべての保護者に表示され、園チャットへ掲載の知らせが流れます。'
                : `${classesForUser.find((c) => c.class_id === fClass)?.class_name} の保護者に表示され、クラスグループへ掲載の知らせが流れます。`}
            </Alert>
          </div>
        </Modal>
      )}

      {withdrawing && (
        /* 取り下げると、開いた行が一覧から消える。同じ一覧の押せる最初のもの、なければ本文へ（GitHub Issue #213） */
        <Modal title="配布物の取り下げ" onClose={() => setWithdrawing(null)} returnWithin={['tr', 'section']}
          footer={<>
            <button onClick={() => setWithdrawing(null)}><CloseIcon />やめる</button>
            {/* 取り下げは保護者から見えなくする危ない操作なので、ほかの確認の窓と同じく警告の塗り（見直し m7a-17） */}
            <button className="btn-danger" onClick={withdraw}><UndoIcon />取り下げる</button>
          </>}>
          <div className="stack">
            <div>「{withdrawing.title}」を取り下げます。</div>
            <div className="muted">
              保護者の一覧から消え、チャットに流れた掲載の知らせも取り消されます。
              すでに開いて読んだ保護者がいても、読んだこと自体は取り消せません。
            </div>
          </div>
        </Modal>
      )}

      {opened && <HandoutViewer handout={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}
