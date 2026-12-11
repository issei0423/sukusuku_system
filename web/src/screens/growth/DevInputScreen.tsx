/*
 * 発達チェック入力画面
 * 典拠：図/画面詳細図.md「発達チェック入力画面」(6-1)
 *
 * 免責表示を保存操作の直上に固定する。比較を見ながら入力する画面であり、
 * 判断と取り違えられやすいため。文言は基本設計書「メッセージ一覧」(4-12) の「発達チェックの比較表示」。
 * 「未入力」と「未確認」は別の状態。未確認は結果として保持し、未入力はチェック漏れの対象となる。
 * 区分は月齢から自動で表示するが、項目はマスタから読む。園が調整できるため。
 */
import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api, staffName } from '../../api/client';
import { Loading, ErrorBox, Empty, Field, Alert, Disclaimer, Modal } from '../../components/ui';
import PhraseMenu from '../../components/PhraseMenu';
import RecipientBadge from '../../components/RecipientBadge';
import { DEVELOPMENT_RESULT } from '../../api/codes';
import { ageInMonths, charsLeft, clipChars, formatAge, formatHM, formatYMD, today } from '../../api/util';
import type { DevelopmentResult } from '../../api/types';
import type { NameMatch } from '../../api/shapes';
import NameCheckDialog from '../../components/NameCheckDialog';
import { notify } from '../../components/feedback';
import { MSG, TEXT } from '../../messages';
import { BackIcon, SaveIcon, ConfirmIcon } from '../../components/icons';

// 基本設計書「メッセージ一覧」(4-12) の免責表示（発達チェックの比較表示）。図/画面詳細図「発達チェック入力画面」(6-2) 項目9
const DISCLAIMER = '本表示は記録の比較であり、発達の判定・診断を行うものではありません。';

export default function DevInputScreen() {
  const { user } = useSession();
  const { childId } = useParams();
  const navigate = useNavigate();

  /*
   * 実施日の初期値は本日。ただし、その園児の下書きがあれば、いちばん新しい下書きの実施日で開く。
   * 本日で開くと、前の日に保存した下書きが出てこず、区分と項目も今日の月齢のものになる
   * （図/画面詳細図「発達チェック入力画面」(6-2) 項目3「実施日の時点の月齢で区分とチェック項目が決まる」。GitHub Issue #306）。
   * 利用者が実施日を選び直したあとは、その日を保つ
   */
  const [pickedOn, setPickedOn] = useState<string | null>(null);
  const entry = useAsync(() => api.entryFor(user!, childId!), [childId]);
  const checkedOn = pickedOn ?? entry.data?.draftCheckedOn ?? today();
  const setCheckedOn = setPickedOn;
  const child = useAsync(() => api.getChild(user!, childId!), [childId]);

  // 基準日は実施日。現在日ではない（基本設計書「月齢の算出」(4-8)）
  const ageM = child.data ? ageInMonths(child.data.birth_date, checkedOn) : 0;
  const category = api.categoryFor(ageM);

  const items = useAsync(() => api.itemsFor(ageM), [ageM]);
  const draft = useAsync(() => api.draftFor(user!, childId!, checkedOn), [childId, checkedOn]);
  const previous = useAsync(() => api.previousCheck(user!, childId!, checkedOn), [childId, checkedOn]);

  const [results, setResults] = useState<Record<number, DevelopmentResult | null>>({});
  const [note, setNote] = useState('');
  // 保護者へのひとこと。所見とは別の欄で、確定した時点で成長の記録に届く（詳細設計書 (2-12 (2))）
  const [guardianMessage, setGuardianMessage] = useState('');
  const messageId = useId();
  const [compare, setCompare] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // 他児の名前の注意（サーバが保護者へのひとことを照合して当たったとき。詳細設計書「発達チェック入力画面」(2-12)。GitHub Issue #270 の 1）
  const [nameCheck, setNameCheck] = useState<{ names: string[]; matches: NameMatch[]; text: string } | null>(null);
  const noteHintId = useId();

  // 下書きがあれば読み直す
  useEffect(() => {
    const d = draft.data;
    if (!d) { setResults({}); setNote(''); setGuardianMessage(''); return; }
    const map: Record<number, DevelopmentResult | null> = {};
    d.results.filter((r) => r.development_item_id !== 0).forEach((r) => { map[r.development_item_id] = r.result; });
    setResults(map);
    // 所見はチェックの側が持つ。結果（項目単位）の側には無い
    setNote(d.check.note ?? '');
    setGuardianMessage(d.check.guardian_message ?? '');
  }, [draft.data?.check.development_check_id, checkedOn]);

  const save = async (status: '1' | '2', acknowledged: string[] = []) => {
    setBusy(true); setError(null);
    try {
      const saved = await api.saveCheck(
        user!, childId!, checkedOn,
        (items.data ?? []).map((it) => ({
          development_item_id: it.development_item_id,
          result: results[it.development_item_id] ?? null,
        })),
        note, status, guardianMessage.trim() || null, acknowledged,
      );
      setNameCheck(null);
      /*
       * 結果の表示（詳細設計書「職員の画面から成長の記録へ届けるもの」(2-12 (2)) の文言）。
       * 届くものがあるか（共有する項目の「確認できた」・ひとこと）と、保護者が登録しているかは、サーバが応答の delivery で返す
       * （server/api_dev_write.go の developmentDelivery）。「取り消す」は添えない（確定は取り消せない）
       */
      notify(status === '1' ? TEXT.devDraftSaved
        : saved.delivery === 'shared' ? TEXT.devConfirmedShared
        : saved.delivery === 'unregistered' ? TEXT.devConfirmedUnregistered
        : TEXT.devConfirmed);
      navigate('/staff/growth');
    } catch (e) {
      const err = e as Error & { kind?: string; names?: string[]; matches?: NameMatch[] };
      if (err.kind === 'other_child_names' && err.names) {
        setNameCheck({ names: err.names, matches: err.matches ?? [], text: guardianMessage.trim() });
      } else {
        setNameCheck(null);
        setError(err.message);
      }
    } finally { setBusy(false); }
  };

  if (child.loading || entry.loading) return <Loading />;
  if (child.error) return <ErrorBox text={child.error} />;
  const c = child.data;
  if (!c) return null;

  // 領域ごとにまとめる
  const domains = Array.from(new Set((items.data ?? []).map((i) => i.domain)));
  const prevResults = previous.data?.results ?? [];
  const prevOf = (itemId: number) => prevResults.find((r) => r.development_item_id === itemId)?.result ?? null;

  const unfilled = (items.data ?? []).filter((it) => !results[it.development_item_id]).length;
  // 確定した記録は下書きに戻さない。直すときは「確定する」で保存する（GitHub Issue #164。web/仮置き値.md）
  const confirmed = draft.data?.check.status === '2';
  /*
   * 確定済みの保護者へのひとことを直せるのは、確定した日（finalized_at の日付）はその園児のクラスの担任、翌日以降は管理者だけ
   * （詳細設計書 (2-12 (2))、決めたこと D-51）。権限の担保はサーバ（server/api_dev_write.go）。
   * 【仮置き】直せない職員には欄を読むだけにして、断る文言を添える（web/仮置き値.md）
   */
  const finalizedDay = draft.data?.check.finalized_at?.slice(0, 10) ?? draft.data?.check.checked_on;
  const messageLocked = confirmed && user!.role !== '1' && finalizedDay !== today();

  return (
    <div className="care-page dev-input-page" style={{ maxWidth: 860 }}>
      <div className="page-head page-head-fields">
        <Link className="btn btn-quiet btn-sm" to="/staff/growth"><BackIcon />発達チェック一覧へ</Link>
        <h1>{c.child_name}（{formatAge(c.birth_date, checkedOn)}）</h1>
        <div className="spacer" />
        <Field label="実施日">
          <input type="date" value={checkedOn} max={today()} onChange={(e) => setCheckedOn(e.target.value)} />
        </Field>
      </div>

      {error && <div style={{ marginBottom: 16 }}><Alert>{error}</Alert></div>}

      <section className="card card-sub">
        <div>
          発達過程区分：<strong>{category?.category_name ?? '該当する区分がありません'}</strong>
          <span className="muted">（月齢 {ageM} か月・実施日を基準に算出）</span>
        </div>
      </section>

      {items.data?.length === 0 && <Empty text="この月齢に対応するチェック項目がマスタに登録されていません。" />}

      {domains.map((domain) => (
        <section className="card" key={domain}>
          <h2>{domain}</h2>
          {items.data!.filter((i) => i.domain === domain).map((it) => {
            const before = prevOf(it.development_item_id);
            const nowVal = results[it.development_item_id] ?? null;
            return (
              <div className="dev-item" key={it.development_item_id}>
                <div>
                  <div>{it.item_name}</div>
                  {/* 前回との比較。変化を示すだけで、良し悪しの判定はしない */}
                  {compare && before && (
                    <div className="dev-diff">
                      前回：{DEVELOPMENT_RESULT[before]}
                      {nowVal && nowVal !== before && <> → <span className="to">{DEVELOPMENT_RESULT[nowVal]}</span></>}
                    </div>
                  )}
                </div>
                <div className="choices" role="radiogroup" aria-label={it.item_name}>
                  {(Object.keys(DEVELOPMENT_RESULT) as DevelopmentResult[]).map((k) => (
                    <label key={k}>
                      <input type="radio" name={`item-${it.development_item_id}`}
                        checked={nowVal === k}
                        onChange={() => setResults({ ...results, [it.development_item_id]: k })} />
                      {DEVELOPMENT_RESULT[k]}
                    </label>
                  ))}
                  {nowVal && (
                    <button className="btn-sm btn-quiet"
                      onClick={() => setResults({ ...results, [it.development_item_id]: null })}>
                      未入力に戻す
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ))}

      <section className="card">
        <Field label="所見">
          <textarea value={note} onChange={(e) => setNote(clipChars(e.target.value, 1000))} aria-describedby={noteHintId}
            placeholder="気づいたことを記録してください（判定ではありません）" />
        </Field>
        {/* 残りの文字数を入力欄に示す。数え方は符号位置（基本設計書「入力項目の制約値」(4-9)。GitHub Issue #310） */}
        <div className="muted" id={`${noteHintId}-rest`} style={{ marginTop: 4 }}>残り {charsLeft(note, 1000)} 文字</div>
        {/*
          所見は園内限定であり、保護者へは共有しない（画面詳細図「発達チェック入力画面」(6-2) 項目6、
          基本設計書「発達チェック・身体測定」(5-7)）。書く前に分かるよう、欄に添える（GitHub Issue #178 の 8）。
          【仮置き】文言（web/仮置き値.md）
        */}
        <div className="muted" id={noteHintId} style={{ marginTop: 4 }}>
          所見は園内限定の記録です。保護者へは共有しません。
        </div>
        <label style={{ marginTop: 8 }}>
          <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
          前回の記録と並べて表示する
        </label>
        {/* 前回の記録の領域（前回の実施日・月齢と項目ごとの変化）。「並べて表示する」を外すと、実施日・月齢も含めて消える（画面詳細図 6-2 項目7・8） */}
        {compare && previous.data && (
          <div className="muted" style={{ marginTop: 4 }}>
            前回：{formatYMD(previous.data.check.checked_on)}
            （{formatAge(c.birth_date, previous.data.check.checked_on)}）
          </div>
        )}
      </section>

      {/*
        保護者へのひとこと。所見の下に別の欄として置く（詳細設計書 (2-12 (2))、図/画面詳細図「発達チェック入力画面」(6-2) の項目14〜16）。
        発達の記録は外部の AI へ送らないため、AI のボタンは置かない（基本設計書「文章の下書き（AI）」(4-11)）。
        定型文（PhraseMenu。使う場所は「園から」(1)の候補。決めたこと D-29）は欄の下に、宛先の表示（RecipientBadge）は
        ひとこと欄に文があるときに「確定する」の直前に置く（連絡帳の送る欄と同じ部品）
      */}
      <section className="card">
        <label htmlFor={messageId} className="field-title">{TEXT.guardianMessageLabel}</label>
        <textarea id={messageId} value={guardianMessage} onChange={(e) => setGuardianMessage(clipChars(e.target.value, 500))}
          readOnly={messageLocked} aria-describedby={confirmed ? `${messageId}-rest ${messageId}-fix` : `${messageId}-rest`} />
        <div className="contact-composer-tools" style={{ marginTop: 4 }}>
          <PhraseMenu scope="1" disabled={messageLocked}
            onPick={(body) => setGuardianMessage((t) => clipChars(t ? `${t}${body}` : body, 500))} />
          <span className="muted contact-count" id={`${messageId}-rest`}>残り {charsLeft(guardianMessage, 500)} 文字</span>
        </div>
        {confirmed && (
          <div className="muted" id={`${messageId}-fix`} style={{ marginTop: 4 }}>
            {messageLocked ? MSG.guardianMessageFixForbidden : TEXT.guardianMessageCorrectionNote}
          </div>
        )}
      </section>

      {/* 確定したときに保護者に届くものを示す文なので、保護者に届く知らせの帯で出す（見直し m7a-12・m7c-02）。読み上げの領域は付けない */}
      <section className="card">
        <Alert reach role={null}>{TEXT.guardianMessageGuide}</Alert>
      </section>

      {/* 残すと漏れになることを告げる文なので、補足の灰の字でなく知らせの帯で出す（見直し m7a-12）。読み上げの領域は付けない */}
      <section className="card">
        <Alert soft role={null}>
          {/* 「未確認」は結果として残す状態で、チェック漏れの対象にしない（基本設計書「発達チェック・身体測定」(5-7)） */}
          未入力の項目：{unfilled} 件。未入力のままにするとチェック漏れの対象になります。
          確認できなかった項目は「未確認」を選んで残してください。
        </Alert>
      </section>

      {/* 免責表示を保存操作の直上に固定する（画面詳細図 6-1） */}
      <Disclaimer text={DISCLAIMER} />

      {/*
        確定したあとに開き直したとき、確定済みであることと、誰が・いつ確定したか、「確定する」で何が起きるかを示す
        （GitHub Issue #143）。記録は園児と実施日で1件であり、「確定する」は同じ記録を書き換える。
        確定の前に確かめるダイアログは、未入力が残るときだけ出す（基本設計書「画面の洗い出しの考え方」(3-1)。
        連続入力を前提とする発達チェックには、1件ごとの確認を挟まない）
      */}
      {confirmed && draft.data && (
        <div className="muted" style={{ marginTop: 12 }}>
          <div>
            この日の記録は確定しています（確定した職員：{staffName(draft.data.check.staff_id)}
            {draft.data.confirmedAt && (
              <>、確定した日時：{formatYMD(draft.data.confirmedAt.slice(0, 10))} {formatHM(draft.data.confirmedAt)}</>
            )}）。
          </div>
          <div>
            直すときは、内容を変えて「確定する」を押すと、この記録を書き換えます（新しい記録は増えません。下書きには戻せません）。
          </div>
        </div>
      )}
      {/* 保護者へのひとこと欄に文があるときだけ、確定の前に宛先を示す。この表示が確認を兼ねる（画面詳細図 6-2 項目15） */}
      {guardianMessage.trim() && entry.data && (
        <div style={{ marginTop: 12 }}>
          <RecipientBadge recipient={entry.data.recipient} className={null} />
        </div>
      )}
      <div className="row-end" style={{ marginTop: 12 }}>
        {!confirmed && <button onClick={() => save('1')} disabled={busy}><SaveIcon />下書き保存</button>}
        {/* 未入力が残っているときは、確定の前に確かめる。確定そのものは妨げない */}
        <button className="btn-primary" disabled={busy}
          onClick={() => (unfilled > 0 ? setConfirming(true) : save('2'))}><ConfirmIcon />確定する</button>
      </div>

      {nameCheck && (
        <NameCheckDialog names={nameCheck.names} matches={nameCheck.matches} text={nameCheck.text} busy={busy}
          onFix={() => setNameCheck(null)} onSend={() => save('2', nameCheck.names)} />
      )}

      {confirming && (
        <Modal title="未入力の項目があります" onClose={() => setConfirming(false)}
          footer={<>
            <button onClick={() => setConfirming(false)} disabled={busy}><BackIcon />戻って入力する</button>
            <button className="btn-primary" disabled={busy}
              onClick={() => { setConfirming(false); save('2'); }}><ConfirmIcon />このまま確定する</button>
          </>}>
          <div className="stack">
            <div>未入力の項目が {unfilled} 件あります。</div>
            <div className="muted">
              未入力のまま確定すると、チェック漏れとして一覧に表示されます。
              確認できなかった項目は「未確認」を選んで残してください。
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
