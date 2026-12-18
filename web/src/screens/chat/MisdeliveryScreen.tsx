/*
 * 誤送信対応記録画面（管理者）
 * 典拠：基本設計書.md「画面の一覧」(3-2)「誤送信の発生日時・対象・既読の有無・とった対応を記録する」
 *      基本設計書.md「誤送信への対応」(4-6)、5-5 t_misdelivery_record
 *
 * 取消済みで、まだ対応を記録していないメッセージを上に出す。
 * 「取り消した」だけで終わらせず、既読の有無と対応を残させるため。
 */
import { useRef, useState } from 'react';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api } from '../../api/client';
import { Loading, ErrorBox, Empty, Field, Alert, Modal, Radios } from '../../components/ui';
import { formatMDHM } from '../../api/util';
import { CloseIcon, SaveIcon } from '../../components/icons';
import { MSG } from '../../messages';
import { MISDELIVERY_TARGET_TYPE } from '../../api/codes';

export default function MisdeliveryScreen() {
  const { user } = useSession();
  const [tick, setTick] = useState(0);
  const records = useAsync(() => api.misdeliveryRecords(user!), [user?.account_id, tick]);
  const pending = useAsync(() => api.retractedWithoutRecord(user!), [tick]);

  const [target, setTarget] = useState<{ chat_message_id: number; room_name: string; sent_at: string } | null>(null);
  const [wasRead, setWasRead] = useState<'yes' | 'no' | null>(null);
  const [response, setResponse] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  /*
   * とった対応が空のときの誤り。「記録する」を押せなくするだけにせず、押したら欄の近くに文を出す
   * （要決定事項 285 を決めたこと。docs の ナレッジ/決定事項.md 2026-12-11。文は詳細設計書「本書で足す文言」(4-1 (6)) の
   * 「誤送信として記録するのに、とった対応が空」）
   */
  const [responseError, setResponseError] = useState<string | null>(null);
  const responseBox = useRef<HTMLTextAreaElement>(null);
  /*
   * 記録している間は「記録する」を押せなくし、続けて押しても2件にしない（GitHub Issue #303。詳細設計書「押したときの処理の型」(2-0 (2))）。
   * 押せなくなるのは描き直しのあとなので、その前に届いた2回目は saving で止める
   */
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  const open = (p: { chat_message_id: number; room_name: string; sent_at: string }) => {
    setTarget(p);
    setWasRead(null);
    setResponse('');
    setOccurredAt(p.sent_at.slice(0, 16));
    setError(null);
    setResponseError(null);
  };

  const save = async () => {
    if (!target || wasRead === null || !occurredAt || saving.current) return;
    if (!response.trim()) {
      setResponseError(MSG.misdeliveryResponseRequired);
      responseBox.current?.focus();
      return;
    }
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.addMisdeliveryRecord(user!, {
        chat_message_id: target.chat_message_id,
        // 発生日時は必須。空のときに記録した時刻で埋めない（画面詳細図「誤送信対応記録画面」(4-4) 項目3。GitHub Issue #178 の 1）。
        // 日時の入力欄は秒を持たないため、秒を 00 として送る
        occurred_at: occurredAt.length === 16 ? `${occurredAt}:00` : occurredAt,
        was_read: wasRead === 'yes',
        response,
      });
      setTarget(null);
      setTick((n) => n + 1);
    } catch (e) { setError((e as Error).message); } finally { saving.current = false; setBusy(false); }
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <div className="page-head"><h1>誤送信対応の記録</h1></div>

      {/* 未記録のもの */}
      <section className="chat-sheet">
        <h2>対応の記録がない取消メッセージ</h2>
        {pending.loading && <Loading />}
        {pending.data?.length === 0 && <Empty text="対応の記録がない取消メッセージはありません。" />}
        {pending.data && pending.data.length > 0 && (
          <>
            <Alert>
              取り消したメッセージのうち、対応を記録していないものがあります。
              既読の有無ととった対応を残してください。
            </Alert>
            <table className="list" style={{ marginTop: 12 }}>
              <thead><tr><th scope="col">送信</th><th scope="col">取消</th><th scope="col">種類</th><th scope="col">チャンネル</th><th scope="col">送信者</th><th scope="col">読んでいた家庭</th><th scope="col">操作</th></tr></thead>
              <tbody>
                {pending.data.map((p) => (
                  <tr key={p.chat_message_id}>
                    <td className="nowrap">{formatMDHM(p.sent_at)}</td>
                    <td className="nowrap">{p.deleted_at ? formatMDHM(p.deleted_at) : '―'}</td>
                    <td className="nowrap">{MISDELIVERY_TARGET_TYPE[p.target_type] ?? 'チャット'}</td>
                    <td>{p.room_name}</td>
                    <td className="nowrap">{p.sender_name}</td>
                    {/* 取り消した時点で読んでいた家庭の数。システムが数える（図/画面詳細図 (4-4) 項目9） */}
                    <td className="nowrap">{p.read_family_count} 家庭（{p.read_guardian_count} 名）</td>
                    <td className="nowrap">
                      <button className="btn-sm btn-tonal" onClick={() => open(p)}>対応を記録する</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {/* 記録済みのもの */}
      <section className="chat-sheet">
        <h2>記録済み</h2>
        {records.loading && <Loading />}
        {records.error && <ErrorBox text={records.error} />}
        {records.data?.length === 0 && <Empty text="記録はありません。" />}
        {records.data && records.data.length > 0 && (
          <table className="list">
            <thead><tr><th scope="col">発生日時</th><th scope="col">チャンネル</th><th scope="col">既読</th><th scope="col">とった対応</th><th scope="col">記録者</th></tr></thead>
            <tbody>
              {records.data.map((r) => (
                <tr key={r.misdelivery_record_id}>
                  <td className="nowrap">{formatMDHM(r.occurred_at)}</td>
                  <td className="nowrap">{r.room_name}</td>
                  <td className="nowrap">
                    {/* 誤って届いた先で読まれたものは期限・漏れ・誤りの札（.tag-warn）。安全の印（.tag-alert）とは分ける（見直し m7c-09） */}
                    <span className={`tag ${r.was_read ? 'tag-warn' : 'tag-plain'}`}>
                      {r.was_read ? '既読あり' : '既読なし'}
                    </span>
                  </td>
                  <td>{r.response}</td>
                  <td className="nowrap">{r.staff_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {target && (
        /* 記録すると、開いた行が「対応の記録がない」一覧から消える。同じ一覧の押せる最初のもの（次の行）、なければ本文へ（GitHub Issue #213） */
        <Modal title="誤送信への対応を記録する" onClose={() => setTarget(null)} returnWithin={['tr', 'section']}
          footer={<>
            <button onClick={() => setTarget(null)}><CloseIcon />やめる</button>
            <button className="btn-primary" onClick={save} disabled={busy || !occurredAt || wasRead === null} aria-busy={busy}><SaveIcon />記録する</button>
          </>}>
          <div className="stack">
            {error && <Alert>{error}</Alert>}
            <div className="muted">対象：{target.room_name}（{formatMDHM(target.sent_at)} 送信）</div>
            <Field label="発生日時" required>
              <input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
            </Field>
            <Field label="既読の有無" required>
              <Radios name="wasRead" value={wasRead}
                options={[{ value: 'no', label: '既読は付いていなかった' }, { value: 'yes', label: '既読が付いていた' }]}
                onChange={setWasRead} />
            </Field>
            {/*
              * 読まれていたときは、受け取った家庭と、情報が含まれていた園児の家庭の両方への連絡を含めて記録させる
              * （画面詳細図「誤送信対応記録画面（管理者）」(4-4) 項目5。要件定義書「チャットツール」(4-4) の
              * 誤送信の扱い「園の運用」）
              */}
            {wasRead === 'yes' && (
              <Alert>
                既読が付いている場合は、取消だけでは相手の目に触れた事実が消えません。
                受け取った家庭と、情報が含まれていた園児の家庭への連絡を含めて対応を記録してください。
              </Alert>
            )}
            <Field label="とった対応" required>
              <textarea ref={responseBox} value={response} maxLength={1000}
                onChange={(e) => { setResponse(e.target.value); setResponseError(null); }}
                aria-invalid={responseError ? true : undefined}
                placeholder="いつ取り消したか、相手へ何を連絡したか、送り直したかを書いてください" />
            </Field>
            {responseError && <Alert>{responseError}</Alert>}
            {/*
              * システムは判断をしない。連絡したことと、園が判断したことを、とった対応に書かせる
              * （画面詳細図「誤送信対応記録画面（管理者）」(4-4) 項目8。要件定義書「チャットツール」(4-4) の誤送信の扱い。
              * 要件定義書は、要配慮個人情報が含まれていた漏えい等を、件数によらず個人情報保護委員会への報告と
              * 本人への通知の対象とする（個人情報保護法 第26条、同施行規則 第7条第1号。公立の園は同法 第68条）。
              * 該当するかの判断は園が行うため、画面には法の条文を出さず、判断したことを書くよう促すだけにする）
              */}
            <div className="muted">
              この記録は、とった対応を残すためのものです。個人情報の漏えいにあたるかどうか、
              園の外への報告が要るかどうかを、システムは判断しません。
              受け取った家庭と、情報が含まれていた園児の家庭への連絡を含めて記録してください。
              漏えいにあたるかどうか・報告が要るかどうかを園で判断したことも、とった対応に書いてください。
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
