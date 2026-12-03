/*
 * 連絡帳（クラス）画面（職員・タブレット横向き）
 * 典拠：詳細設計書「連絡帳（クラス）画面」(2-2)・「食事の列の画面の中の状態」(3-2)、図/画面詳細図「連絡帳（クラス）画面」(8-1)、
 *      基本設計書「家庭からの確認」「食事の記録」「排せつ・体温の記録」(4-5)
 *
 * 行＝園児、列＝項目の表。園児名の列を左に止め、表の中だけを横に送る。
 * よく使う記録と「確認しました」は行の上で終える（段1。確認のダイアログを挟まない。1件3タップ以内）。
 *   - 家庭から：内容の全部をセルに出し、読んでから「確認しました」（1タップ）。外す操作は持たない
 *   - 食事：行の量を押すとその場で記録（1タップ）。記録のある行で別の量を押すと訂正（1タップ）。
 *     「全員ぜんぶ」は、その回の記録が無い行に「ぜんぶ」を仮に入れ（保存しない）、違う子・お休みの子を行で直してから「記録する」
 *   - 排せつ：選択肢のボタンを押すと記録（1タップ）。体温：「＋体温」→ 値（2タップ）
 *   - 記録した値を押すと「直す」「取り消す」（その日はその園児のクラスの担任、管理者はいつでも。取り消しは確認のダイアログ）
 * 午睡は表示だけ（記録は午睡チェック画面の行で行う）。押したらサーバの応答を待って結果を出す（楽観的更新をしない。決めたこと D-3）。
 * ひとこと・園からは、連絡帳（園児）画面で書いて送る（段2。宛先を大きく示し、他児の名前を照合する）。この表は件数と
 * 「欠席」（午睡で欠席にした子。未送信に数えない）「送った 17:05」を出し、押すとその園児の画面へ移る。
 * ひとこと・写真が無いセルと園からを送っていないセルは、文字のボタン「書く」をセルいっぱいに出す（GitHub Issue #215）。
 * 体温に判定の色や言葉を付けない（平熱は比べる材料として並べてよい）。
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, settingText } from '../../api/client';
import type { ContactClassRow, ContactClassView, ContactEvent, ContactEventInput, HomeState, MealAmount } from '../../api/shapes';
import { useSession } from '../../session';
import { useAsync, AUTO_REFRESH_MS } from '../../hooks';
import { onContactClass } from '../../live';
import { addDays, formatHM, today } from '../../api/util';
import { Alert, Empty, ErrorBox, Loading } from '../../components/ui';
import { notify } from '../../components/feedback';
import { useReachable } from '../../api/reachability';
import { useUnsavedInput } from '../../unsavedInput';
import { useStickyInset } from '../../stickyInset';
import { focusAfter, focusedNow } from '../../focusAfter';
import TemperaturePicker from '../../components/TemperaturePicker';
import { MEAL_AMOUNT_STAFF_TEXT, MEAL_KIND_TEXT, TEXT } from '../../messages';
import { dayLabel, eventText, homeLines, latestSleepText } from './contactText';
import FixDialog, { cancelAction, toiletChoices, toiletLabel } from './FixDialog';
import type { FixTarget } from './FixDialog';
import PhotoSendDialog from './PhotoSendDialog';
import ClassPhotoStrip from './ClassPhotoStrip';
import HomeArrivalStatus from './HomeArrival';
import { useHomeArrival } from './useHomeArrival';
import { PrevIcon, ForwardIcon, PhotoIcon, SaveIcon, RefreshIcon, CloseIcon, BackIcon } from '../../components/icons';

const HOME_STATE_TEXT: Record<HomeState, string> = { none: 'まだ', unconfirmed: '未確認', revised: '更新', confirmed: '確認済み' };
/** sort=home の並び：「更新」「未確認」「まだ」「確認済み」（詳細設計書 (2-2 (2))） */
const HOME_ORDER: Record<HomeState, number> = { revised: 0, unconfirmed: 1, none: 2, confirmed: 3 };
const AMOUNTS = ['1', '2', '3', '4'] as const;

/** 食事の区分と回（給食・おやつ・おやつ（2回目）。決めたこと D-5） */
type MealSlot = { kind: '1' | '2'; round: 1 | 2 };
/*
 * 保護者へ出さない設定の項目（contact.show_items で外した項目）の列は、見出しに「保護者には出していません」と添える。
 * 典拠：図/画面詳細図「連絡帳（クラス）画面」(8-1)（保護者へ出さない設定にした項目も、職員は記録でき、この画面に出る）
 * 「ひとこと・写真」の列は、ひとことと写真の両方を外したときに添える（片方だけのときは外したほうの名前を添える）。
 */
const HIDDEN_FROM_GUARDIAN = '保護者には出していません';
function hiddenItems(): string[] {
  const shown = settingText('contact.show_items', 'nap,meal,toilet,temperature,comment,photo,class').split(',').map((v) => v.trim());
  return ['nap', 'meal', 'toilet', 'temperature', 'comment', 'photo'].filter((i) => !shown.includes(i));
}
function HiddenTag({ text }: { text?: string }) {
  return <span className="tag tag-plain contact-hidden">{text ?? HIDDEN_FROM_GUARDIAN}</span>;
}

const slotLabel = (s: MealSlot) => `${MEAL_KIND_TEXT[s.kind]}${s.round === 2 ? '（2回目）' : ''}`;
/** 仮に入れた量。'off' は仮を外した（お休み）。保存していない（詳細設計書「食事の列の画面の中の状態」(3-2)） */
type Tentative = Map<string, MealAmount | 'off'>;

/** その行の、その区分・回の記録（回は記録の順で数える） */
function mealOf(row: ContactClassRow, slot: MealSlot): ContactEvent | undefined {
  return row.events.filter((e) => e.event_type === '1' && e.meal_kind === slot.kind)[slot.round - 1];
}

/**
 * 表を横に送っているか（data-scrolled）と、まだ右に送れるか（data-more）。左に止めた園児名の列の右端と、枠の右端に
 * 影を出すのに使う（styles/screens.css の .contact-table-wrap）
 */
function markScrolled(wrap: HTMLElement) {
  wrap.dataset.scrolled = wrap.scrollLeft > 1 ? 'true' : 'false';
  wrap.dataset.more = wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 1 ? 'true' : 'false';
}

function HomeCell({ row, canConfirm, busy, onConfirm }: {
  row: ContactClassRow; canConfirm: boolean; busy: boolean; onConfirm: () => void;
}) {
  const h = row.home;
  if (!h) return <span className="muted">{HOME_STATE_TEXT.none}</span>;
  return (
    <div className={`contact-home-cell is-${row.home_state}`}>
      {/* 未確認・更新の札は「申請中」と同じ青にする。差し戻しの色（赤紫）は日誌の差し戻しだけに使う（見直し 2026-10-31。【仮置き】web/仮置き値.md） */}
      <p className="contact-home-state">
        <span className={`tag ${row.home_state === 'confirmed' ? 'tag-approved' : 'tag-applied'}`}>{HOME_STATE_TEXT[row.home_state]}</span>
        {' '}{h.guardian_relationship || h.guardian_name} {formatHM(h.submitted_at)}
      </p>
      <dl className="contact-home-lines">
        {homeLines(h).map((l) => (
          <div key={l.label} className={l.mark ? 'is-marked' : undefined}>
            <dt>{l.mark && <span aria-hidden="true">● </span>}{l.label}</dt><dd>{l.text}</dd>
          </div>
        ))}
      </dl>
      {h.confirmed_at
        // 「確認しました」を押したあとのフォーカスの移し先（tabIndex -1。Tab では止まらない。GitHub Issue #213）
        ? <p className="contact-confirmed" tabIndex={-1} data-confirmed-home={h.contact_home_id}>園が確認しました {formatHM(h.confirmed_at)} {h.confirmed_staff_name}</p>
        : canConfirm && (
          // 行でする作業なのでトーナル（連絡帳（園児）と同じ。塗りは使わない。見直し m7c-08）
          <button type="button" className="btn-tonal contact-confirm-button" onClick={onConfirm} disabled={busy} aria-busy={busy}
            aria-label={`${row.child.child_name}の家庭からを確認しました`}>
            {busy ? TEXT.sending : '確認しました'}
          </button>
        )}
    </div>
  );
}

/** 食事の列の1行。記録が無い行は押すと記録、記録のある行は別の量を押すと訂正。仮に入れた行は点線の枠 */
function MealCell({ row, slot, canRecord, tentative, busy, onRecord, onCorrect, onFix, onTentative }: {
  row: ContactClassRow; slot: MealSlot; canRecord: boolean; tentative: MealAmount | 'off' | undefined; busy: boolean;
  onRecord: (amount: MealAmount) => void; onCorrect: (e: ContactEvent, amount: MealAmount) => void;
  onFix: (e: ContactEvent) => void; onTentative: (value: MealAmount | 'off') => void;
}) {
  const name = row.child.child_name;
  const recorded = mealOf(row, slot);
  if (!canRecord) {
    return recorded ? <span>{MEAL_AMOUNT_STAFF_TEXT[recorded.meal_amount ?? '1']}{recorded.corrected_at && <span className="muted">（訂正）</span>}</span>
      : <span className="muted">―</span>;
  }
  return (
    <div className="contact-picks is-meal" role="group" aria-label={`${name}の${slotLabel(slot)}`}>
      {AMOUNTS.map((v) => {
        const chosen = recorded ? recorded.meal_amount === v : tentative === v;
        const press = () => {
          if (recorded) return v === recorded.meal_amount ? onFix(recorded) : onCorrect(recorded, v);
          // 仮に入れている間は、行で直す（仮の「ぜんぶ」をもう一度押すとお休み＝仮を外す）
          if (tentative !== undefined) return onTentative(tentative === v ? 'off' : v);
          return onRecord(v);
        };
        return (
          <button key={v} type="button" onClick={press} disabled={busy} aria-pressed={chosen}
            className={`contact-pick${!recorded && tentative === v ? ' is-tentative' : ''}`}
            aria-label={`${name}の${slotLabel(slot)}を${MEAL_AMOUNT_STAFF_TEXT[v]}${!recorded && tentative === v ? '（仮）' : ''}`}>
            {MEAL_AMOUNT_STAFF_TEXT[v]}
          </button>
        );
      })}
      {!recorded && tentative === 'off' && <span className="muted contact-pick-note">お休み（記録しない）</span>}
      {recorded?.corrected_at && <span className="muted contact-pick-note">訂正しました（{formatHM(recorded.corrected_at)}）</span>}
    </div>
  );
}

export default function ContactClassScreen() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const classes = useAsync(() => api.contactClasses(user!), [user?.account_id]);
  const classId = Number(params.get('class') ?? user?.class_id ?? classes.data?.[0]?.class_id ?? 0);
  const date = params.get('date') ?? today();
  const sort = params.get('sort') === 'home' ? 'home' : params.get('sort') === 'facility' ? 'facility' : 'kana';
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slot, setSlot] = useState<MealSlot>({ kind: '1', round: 1 });
  const [tentative, setTentative] = useState<Tentative | null>(null);
  const [pendingSlot, setPendingSlot] = useState<MealSlot | null>(null);
  const [failed, setFailed] = useState(false);
  const [fix, setFix] = useState<{ target: FixTarget; normal: number | null } | null>(null);
  const [tempFor, setTempFor] = useState<ContactClassRow | null>(null);
  // 写真を送る（詳細設計書「写真を送る」(2-2 (7))。中身は PhotoSendDialog.tsx。送った写真は ClassPhotoStrip.tsx で表の上に出す）
  const [photoOpen, setPhotoOpen] = useState(false);
  const reachable = useReachable();
  // 仮に入れた食事は保存していない。ログアウトの前に、破棄されることを確かめさせる
  useUnsavedInput(tentative !== null);
  // 知らせは、このクラスか、このクラスの園児のものだけで読み直す（詳細設計書「画面ごとの読み直し」(6-5)）
  const childIds = useRef<string[]>([]);
  const view = useAsync(async (): Promise<ContactClassView | null> => (classId ? api.contactClass(user!, classId, date) : null),
    [user?.account_id, classId, date], { refreshMs: AUTO_REFRESH_MS, live: (e) => onContactClass(classId, childIds.current)(e) });
  const data = view.data;
  // 表を描いた直後（useLayoutEffect）に入れる。useEffect だと、表が出てから effect が走るまでの間に届いた
  // 園児の知らせを、空の一覧で捨ててしまう（GitHub Issue #246）
  useLayoutEffect(() => { childIds.current = data?.rows.map((r) => r.child.child_id) ?? []; }, [data]);
  // 「家庭から」の届いた園児が増えたときだけ、読み上げへ伝える（詳細設計書 (2-0) の (6) の②、GitHub Issue #209）。
  // 範囲は応答のクラスと日付で決める（クラス・日付を替えて読み込んでいる間は、前の応答のまま）
  const arrival = useHomeArrival(data ? `${data.class_id}:${data.contact_date}` : null,
    data ? data.rows.filter((r) => r.home).map((r) => ({ id: r.child.child_id, name: r.child.child_name })) : null);
  /*
   * 左に止めた園児名の列の幅を、表を横に送る枠（.contact-table-wrap）へ --contact-col-child-w として渡す。
   * 枠はその幅ぶんを scroll-padding-left に取り、キーボードで表の中を移ったとき（iPad の横向き 1024px など、表が横に送られる幅）に、
   * フォーカスした部品が園児名の列の下に隠れないようにする（WCAG 2.4.11 フォーカスの非隠蔽、GitHub Issue #212）
   */
  const childColumn = useStickyInset('.contact-table-wrap', '--contact-col-child-w', 'width');
  const fillAllButton = useRef<HTMLButtonElement>(null);
  /*
   * 「園からを送っていない園児を上に」（sort=facility。ダッシュボードの「園からのひとことを送っていない園児 → 開く」で来る形）で
   * 開いたときは、表を「園から」の列が見えるところまで横に送る。列の順は設計の並びのまま（詳細設計書 (2-2)、画面詳細図 8-1）。
   * クラス・日付ごとに、描いたあとに1回だけ送り、読み直しのたびには送らない（どのクラス・日付の表かは応答で見る。読み込んでいる間は前の応答のまま）。
   * 送れない（表が枠に収まっている）ときは何もしない（見直し 2026-10-31 の r2b-01）
   */
  const tableWrap = useRef<HTMLDivElement>(null);
  const facilityShown = useRef<string | null>(null);
  const shownKey = data ? `${data.class_id}:${data.contact_date}` : null;
  useLayoutEffect(() => {
    if (sort !== 'facility') { facilityShown.current = null; return; }
    const wrap = tableWrap.current;
    const column = wrap?.querySelector<HTMLElement>('th.contact-col-facility');
    if (!shownKey || facilityShown.current === shownKey || !wrap || !column) return;
    facilityShown.current = shownKey;
    const target = column.offsetLeft + column.offsetWidth - wrap.clientWidth;
    if (target > 0) wrap.scrollLeft = target;
    markScrolled(wrap);
  }, [sort, shownKey]);
  // 表を描いたとき・枠の幅が変わったときに、影を出すかを決め直す（送ったときは onScroll で決め直す）
  useLayoutEffect(() => {
    const wrap = tableWrap.current;
    if (!wrap) return undefined;
    markScrolled(wrap);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => markScrolled(wrap));
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [data]);

  const go = (next: { class?: number; date?: string; sort?: string }) => {
    const p: Record<string, string> = {};
    const c = next.class ?? classId;
    const d = next.date ?? date;
    const s = next.sort ?? sort;
    if (c) p.class = String(c);
    if (d !== today()) p.date = d;
    if (s === 'home' || s === 'facility') p.sort = s;
    setError(null); setTentative(null); setPendingSlot(null);
    setParams(p);
  };

  /**
   * 押したら応答を待つ。成功でも失敗でも、今の状態を読み直す。
   * 送っている間は表のボタンがすべて押せなくなり、押したボタンからフォーカスが外れる。応答のあと、押したボタンへ戻す。
   * 押したボタンが消えるもの（確認しました）は、成功したときに movedTo の場所へ移す（src/focusAfter.ts、GitHub Issue #213）。
   * 窓の中で押して窓ごと消えるもの（体温の一覧の値）は、成功・失敗とも back の場所（窓を開いた「＋体温」）へ移す
   */
  const act = async (key: string, name: string, work: () => Promise<void>, movedTo?: () => HTMLElement | null, back?: () => HTMLElement | null) => {
    if (busyKey !== null) return;
    const pressed = focusedNow();
    let done = false;
    setBusyKey(key); setError(null);
    try {
      await work();
      setFailed(false);
      done = true;
    } catch (e) {
      const message = (e as Error).message;
      setError(`${name}さん：${message}`);
      notify(message);
      setFailed(true);
    } finally {
      setBusyKey(null);
      view.refresh();
      focusAfter(pressed, (done ? movedTo : undefined) ?? back);
    }
  };

  const confirm = (row: ContactClassRow) => {
    if (!row.home) return;
    const home = row.home;
    // 読んだあとに保護者が直していたら 409。読み直して、新しい内容を読んでから押してもらう（ボタンが残るので、ボタンへ戻す）
    return act(`home-${home.contact_home_id}`, row.child.child_name, async () => {
      await api.confirmHome(user!, home.contact_home_id, home.updated_at);
      notify(`${row.child.child_name}さんの家庭からを確認しました。保護者に「園が確認しました」と出ます。`);
    }, () => document.querySelector<HTMLElement>(`[data-confirmed-home="${home.contact_home_id}"]`));
  };

  /** 1件を記録する（段1。その場で保存）。結果の表示に「取り消す」を添える。back は act と同じ */
  const recordOne = (row: ContactClassRow, key: string, input: ContactEventInput, back?: () => HTMLElement | null) =>
    act(key, row.child.child_name, async () => {
      const res = await api.recordEvents(user!, [input]);
      const saved = res.events[0];
      if (!saved) {
        // ほかの職員が先に同じ回を記録していた（上書きしない）
        notify(`${row.child.child_name}さんの${slotLabel(slot)}は、すでに記録されていました。表を読み直しました。`);
        return;
      }
      // 【仮置き】記録したときの結果の文。園児名と記録したものを足した（web/仮置き値.md）
      notify(`${row.child.child_name}さんの「${eventText(saved)}」を記録しました。保護者が見られる状態です。`,
        cancelAction(user!, { kind: 'event', event: saved, childName: row.child.child_name }));
    }, undefined, back);

  const correctMeal = (row: ContactClassRow, e: ContactEvent, amount: MealAmount) =>
    act(`meal-${row.child.child_id}`, row.child.child_name, async () => {
      await api.correctEvent(user!, e.contact_event_id, { meal_amount: amount, updated_at: e.updated_at ?? '' });
      notify(`${row.child.child_name}さんの${slotLabel(slot)}を「${MEAL_AMOUNT_STAFF_TEXT[amount]}」に直しました。保護者の画面に「訂正しました」と出ます。`);
    });

  /** 全員ぜんぶ：その回の記録が無い行に「ぜんぶ」を仮に入れる（保存しない。確認のダイアログは出さない） */
  const fillAll = () => {
    const next: Tentative = new Map();
    for (const row of data?.rows ?? []) if (!mealOf(row, slot)) next.set(row.child.child_id, '1');
    setTentative(next); setError(null);
  };
  const saveTentative = () => {
    if (!tentative) return;
    const items: ContactEventInput[] = [...tentative].filter(([, v]) => v !== 'off')
      .map(([childId, v]) => ({ child_id: childId, event_type: '1', meal_kind: slot.kind, meal_amount: v as MealAmount, meal_round: slot.round }));
    if (items.length === 0) { setTentative(null); return; }
    void act('meal-all', 'クラス', async () => {
      const res = await api.recordEvents(user!, items);
      setTentative(null);
      const skipped = res.skipped.length > 0 ? `${res.skipped.length}人はすでに記録されていたため飛ばしました。` : '';
      notify(`${res.events.length}人の${slotLabel(slot)}を記録しました。保護者が見られる状態です。${skipped}`);
    // 記録すると「記録する」は消え、同じ場所に「全員ぜんぶ」が戻る
    }, () => fillAllButton.current);
  };
  /** 区分を替える。仮に入れていれば、捨ててよいかを確かめる */
  const chooseSlot = (next: MealSlot) => {
    if (tentative && (next.kind !== slot.kind || next.round !== slot.round)) { setPendingSlot(next); return; }
    setSlot(next);
  };

  if (classes.loading) return <Loading />;
  if (classes.error) return <ErrorBox text={classes.error} />;
  if (!classes.data || classes.data.length === 0) {
    return <div><div className="page-head"><h1>連絡帳</h1></div><section className="card"><Empty text={TEXT.noClass} /></section></div>;
  }

  const rows = [...(data?.rows ?? [])];
  if (sort === 'home') rows.sort((a, b) => HOME_ORDER[a.home_state] - HOME_ORDER[b.home_state]);
  // 園からを送っていない園児を上に（欠席は未送信に数えない。詳細設計書 (2-2 (2))）
  const unsent = (r: ContactClassRow) => !r.facility && r.exclusion?.reason !== '1';
  if (sort === 'facility') rows.sort((a, b) => Number(unsent(b)) - Number(unsent(a)));
  const isToday = date === today();
  const canRecord = isToday && !!data?.can_write;
  // おやつを2回出す園のために、その日におやつの記録が1人でもあれば「おやつ（2回目）」を足す（決めたこと D-5）
  const hasSnack = rows.some((r) => r.events.some((e) => e.event_type === '1' && e.meal_kind === '2'));
  const slots: MealSlot[] = [{ kind: '1', round: 1 }, { kind: '2', round: 1 }, ...(hasSnack ? [{ kind: '2', round: 2 } as MealSlot] : [])];
  const tentativeCount = tentative ? [...tentative.values()].filter((v) => v !== 'off').length : 0;
  const choices = toiletChoices();
  const hidden = hiddenItems();
  // 選択肢が5つを超える園では、よく使う3つを並べて残りを「ほか」にまとめる（詳細設計書 (2-2 (5))）
  const [shownChoices, moreChoices] = choices.length > 5 ? [choices.slice(0, 3), choices.slice(3)] : [choices, []];
  const openFix = (row: ContactClassRow, e: ContactEvent) =>
    setFix({ target: { kind: 'event', event: e, childName: row.child.child_name }, normal: row.child.normal_temperature });

  return (
    <div className="contact-class">
      <HomeArrivalStatus said={arrival} />
      <div className="page-head contact-class-head">
        <h1>連絡帳</h1>
        <label className="contact-inline-field">
          <span>クラス</span>
          <select value={classId} onChange={(e) => go({ class: Number(e.target.value) })}>
            {classes.data.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_name}</option>)}
          </select>
        </label>
        <nav className="contact-date" aria-label="連絡帳の日付">
          <button type="button" onClick={() => go({ date: addDays(date, -1) })}><PrevIcon />前の日</button>
          <strong>{dayLabel(date)}</strong>
          <button type="button" onClick={() => go({ date: addDays(date, 1) })} disabled={isToday}>次の日<ForwardIcon /></button>
          {!isToday && <button type="button" onClick={() => go({ date: today() })}>今日</button>}
        </nav>
        <label className="contact-inline-field">
          <span>並べ方</span>
          <select value={sort} onChange={(e) => go({ sort: e.target.value })}>
            <option value="kana">よみの順</option>
            <option value="home">家庭からの未確認を上に</option>
            <option value="facility">園からを送っていない園児を上に</option>
          </select>
        </label>
        {canRecord && <button type="button" onClick={() => setPhotoOpen(true)}><PhotoIcon />写真を送る</button>}
      </div>

      {!isToday && (
        <Alert soft>{TEXT.pastDayPage}{user?.role === '1' && ' 直す・取り消すは各園児のページから行えます。'}</Alert>
      )}
      {error && <div className="contact-class-error" role="alert"><Alert>{error}</Alert></div>}
      {!reachable && <p className="muted">サーバにつながると、もう一度押せます。</p>}
      {view.loading && <Loading />}
      {view.error && <ErrorBox text={view.error} />}
      {data && (
        <>
          <p className="muted">
            {data.class_name}：家庭 {data.family_count}
            {data.unregistered_count > 0 && `（まだ登録していない ${data.unregistered_count} 家庭は、登録すると読めます）`}
            {!data.can_write && '。このクラスは読むだけです'}
          </p>
          <ClassPhotoStrip rows={rows} />
          {canRecord && rows.length > 0 && (
            <section className="contact-meal-bar" aria-label="食事を記録する">
              <div className="contact-picks" role="group" aria-label="食事の区分">
                {slots.map((s) => (
                  <button key={`${s.kind}-${s.round}`} type="button" className="contact-pick"
                    aria-pressed={s.kind === slot.kind && s.round === slot.round} onClick={() => chooseSlot(s)}>{slotLabel(s)}</button>
                ))}
              </div>
              {!tentative ? (
                <button ref={fillAllButton} type="button" onClick={fillAll} disabled={busyKey !== null}>全員ぜんぶ</button>
              ) : (
                <>
                  <p className="contact-meal-tentative" role="status">{TEXT.mealTentative(tentativeCount)}</p>
                  <button type="button" className="btn-primary" onClick={saveTentative} disabled={busyKey !== null} aria-busy={busyKey === 'meal-all'}>
                    {failed && !reachable && busyKey !== 'meal-all' ? <RefreshIcon /> : <SaveIcon />}
                    {busyKey === 'meal-all' ? TEXT.sending : failed && !reachable ? TEXT.resend : '記録する'}
                  </button>
                  <button type="button" onClick={() => setTentative(null)} disabled={busyKey !== null}><CloseIcon />やめる</button>
                </>
              )}
              {pendingSlot && (
                <div className="contact-meal-confirm" role="alertdialog" aria-label="仮に入れた値を捨てるか">
                  <span>仮に入れた「ぜんぶ」は保存していません。捨てて{slotLabel(pendingSlot)}に切り替えますか。</span>
                  <button type="button" onClick={() => { setSlot(pendingSlot); setTentative(null); setPendingSlot(null); }}>捨てて切り替える</button>
                  <button type="button" onClick={() => setPendingSlot(null)}><BackIcon />戻る</button>
                </div>
              )}
            </section>
          )}
          {rows.length === 0 ? <Empty text={TEXT.noChildren} /> : (
            <div ref={tableWrap} className="contact-table-wrap" onScroll={(e) => markScrolled(e.currentTarget)}>
              <table className="list list-dense contact-class-table">
                <thead>
                  <tr>
                    <th ref={childColumn} scope="col" className="contact-col-child">園児</th>
                    <th scope="col" className="contact-col-home">家庭から</th>
                    <th scope="col" className="contact-col-meal">{slotLabel(slot)}{hidden.includes('meal') && <HiddenTag />}</th>
                    <th scope="col" className="contact-col-toilet">排せつ{hidden.includes('toilet') && <HiddenTag />}</th>
                    <th scope="col" className="contact-col-temp">体温{hidden.includes('temperature') && <HiddenTag />}</th>
                    <th scope="col">午睡{hidden.includes('nap') && <HiddenTag />}</th>
                    <th scope="col">
                      ひとこと・写真
                      {hidden.includes('comment') && hidden.includes('photo') ? <HiddenTag />
                        : hidden.includes('comment') ? <HiddenTag text={`ひとこと：${HIDDEN_FROM_GUARDIAN}`} />
                        : hidden.includes('photo') ? <HiddenTag text={`写真：${HIDDEN_FROM_GUARDIAN}`} /> : null}
                    </th>
                    <th scope="col" className="contact-col-facility">園から</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const id = row.child.child_id;
                    const name = row.child.child_name;
                    const childPath = `/staff/contact/${encodeURIComponent(id)}${isToday ? '' : `?date=${date}`}`;
                    const nap = row.exclusion
                      ? `対象外（${row.exclusion.reason === '1' ? '欠席' : '午睡なし'}）`
                      : latestSleepText(row.sleeps.at(-1), isToday, 'staff');
                    const comments = row.events.filter((e) => e.event_type === '4' || e.event_type === '5').length;
                    const toilets = row.events.filter((e) => e.event_type === '2');
                    const temps = row.events.filter((e) => e.event_type === '3');
                    const lastToilet = toilets.at(-1);
                    const lastTemp = temps.at(-1);
                    const rowBusy = busyKey !== null;
                    // 見えている文字は、読み上げの名前にもそのまま入れる（WCAG 2.5.3。声で「書く」「送った」と言って押せるように）
                    const toiletText = lastToilet ? `${toilets.length}回／${eventText(lastToilet)} ${formatHM(lastToilet.recorded_at)}` : '';
                    const tempText = lastTemp ? `${eventText(lastTemp)}（${formatHM(lastTemp.recorded_at)}）` : '';
                    const facilityText = row.facility ? `送った ${formatHM(row.facility.recorded_at)}`
                      : row.exclusion?.reason === '1' ? '欠席' : null;
                    return (
                      <tr key={id}>
                        <th scope="row" className="contact-col-child"><Link to={childPath}>{name}</Link></th>
                        <td className="contact-col-home">
                          <HomeCell row={row} canConfirm={data.can_write} busy={busyKey === `home-${row.home?.contact_home_id}`}
                            onConfirm={() => confirm(row)} />
                        </td>
                        <td className="contact-col-meal">
                          <MealCell row={row} slot={slot} canRecord={canRecord} tentative={tentative?.get(id)} busy={rowBusy}
                            onRecord={(amount) => recordOne(row, `meal-${id}`, { child_id: id, event_type: '1', meal_kind: slot.kind, meal_amount: amount, meal_round: slot.round })}
                            onCorrect={(e, amount) => correctMeal(row, e, amount)} onFix={(e) => openFix(row, e)}
                            onTentative={(v) => setTentative((t) => new Map(t ?? []).set(id, v))} />
                        </td>
                        <td className="contact-col-toilet">
                          {canRecord && (
                            <div className="contact-picks is-toilet" role="group" aria-label={`${name}の排せつ`}>
                              {shownChoices.map((label) => (
                                <button key={label} type="button" className="contact-pick" disabled={rowBusy}
                                  aria-label={`${name}の排せつ ${label}`}
                                  onClick={() => recordOne(row, `toilet-${id}`, { child_id: id, event_type: '2', toilet_label: label })}>{toiletLabel(label)}</button>
                              ))}
                              {moreChoices.length > 0 && (
                                <select aria-label={`${name}の排せつ（ほか）`} value="" disabled={rowBusy}
                                  onChange={(e) => e.target.value && recordOne(row, `toilet-${id}`, { child_id: id, event_type: '2', toilet_label: e.target.value })}>
                                  <option value="">ほか</option>
                                  {moreChoices.map((label) => <option key={label} value={label}>{label}</option>)}
                                </select>
                              )}
                            </div>
                          )}
                          {lastToilet ? (
                            canRecord
                              ? <button type="button" className="btn-quiet contact-last" onClick={() => openFix(row, lastToilet)}
                                aria-label={`${name}の排せつ ${toiletText} を直す・取り消す`}>
                                {toiletText}</button>
                              : <span>{toiletText}</span>
                          ) : !canRecord && <span className="muted">―</span>}
                        </td>
                        <td className="contact-col-temp">
                          {lastTemp && (
                            canRecord
                              ? <button type="button" className="btn-quiet contact-last" onClick={() => openFix(row, lastTemp)}
                                aria-label={`${name}の体温 ${tempText} を直す・取り消す`}>
                                {tempText}</button>
                              : <span>{tempText}</span>
                          )}
                          {canRecord && (
                            <button type="button" className="contact-pick contact-temp-add" onClick={() => setTempFor(row)} disabled={rowBusy}
                              data-temp-add={id} aria-label={`${name}の体温を記録する`}>＋体温</button>
                          )}
                          {!lastTemp && !canRecord && <span className="muted">―</span>}
                          {row.child.normal_temperature !== null && <div className="muted">平熱 {row.child.normal_temperature.toFixed(1)}</div>}
                        </td>
                        <td>{nap ? <Link to="/staff/nap">{nap}</Link> : <span className="muted">―</span>}</td>
                        {/*
                          * ひとこと・写真の件数。無ければ、園からを送っていないときと同じく文字のボタン「書く」（押すと連絡帳（園児）画面で書く）。
                          * 直す前は「―」「未送信」の小さなリンクで、押せると分かりにくかった。セルいっぱい・高さ 44px にする
                          * （「タッチの条件」(2-0 (4))、GitHub Issue #215。2026-10-19 に決めた）。行き先は画面の移動なので、ボタンの見た目のリンクにする。
                          * 同じ「書く」が表に並ぶので、読み上げの名前に園児名と列を入れる（WCAG 2.4.6。見えている「書く」も入れる。2.5.3）
                          * 【仮置き】文言「書く」（web/仮置き値.md）
                          */}
                        <td className="num">
                          {comments > 0
                            ? <Link to={childPath} aria-label={`${name}のひとこと・写真 ${comments} 件`}>{comments} 件</Link>
                            : <Link to={childPath} className="btn btn-sm contact-write" aria-label={`${name}のひとことを書く`}>書く</Link>}
                        </td>
                        {/* 園から：送った（時刻）・送っていなければ「書く」。午睡で欠席にした子は「欠席」（未送信に数えない）。押すと連絡帳（園児）画面の園から */}
                        <td>
                          {facilityText
                            ? <Link to={`${childPath}#facility`} aria-label={`${name}の園から ${facilityText}`}>{facilityText}</Link>
                            : <Link to={`${childPath}#facility`} className="btn btn-sm contact-write" aria-label={`${name}の園からを書く`}>書く</Link>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {tempFor && (
        <TemperaturePicker title={`${tempFor.child.child_name}の体温`} start={tempFor.child.normal_temperature}
          busy={busyKey !== null} error={null} onClose={() => setTempFor(null)}
          onSelect={(value) => {
            const row = tempFor;
            setTempFor(null);
            /*
             * 値を押すと窓が閉じて送る。窓の部品は開いた元の「＋体温」へフォーカスを戻すが、送っている間は押せないので戻らず、
             * 押した値も窓ごと消える。応答のあと、押せるようになった「＋体温」へ移す（WCAG 2.4.3、GitHub Issue #213）
             */
            void recordOne(row, `temp-${row.child.child_id}`, { child_id: row.child.child_id, event_type: '3', temperature: value },
              () => document.querySelector<HTMLElement>(`[data-temp-add="${row.child.child_id}"]`));
          }}>
          {/* 入力欄（体温の一覧）の近くに固定の文【仮置き】（図/画面詳細図「連絡帳（クラス）画面」(8-1) 項目13。web/仮置き値.md） */}
          <p className="contact-note">{TEXT.temperatureCallFirst}</p>
        </TemperaturePicker>
      )}
      {fix && (
        /* 取り消すと欄の「最後の記録」が消える。同じ欄、なければ同じ園児の行の押せる最初のものへ移す（GitHub Issue #213） */
        <FixDialog target={fix.target} normalTemperature={fix.normal} onClose={() => setFix(null)}
          onDone={(message) => { setFix(null); notify(message); view.refresh(); }} returnWithin={['td', 'tr']} />
      )}
      {photoOpen && classId > 0 && (
        <PhotoSendDialog classId={classId} date={date} onClose={() => setPhotoOpen(false)}
          onSent={() => { setPhotoOpen(false); view.refresh(); }} />
      )}
    </div>
  );
}
