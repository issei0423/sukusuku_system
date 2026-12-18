/*
 * チャット画面（職員・タブレット／PC）
 * 典拠：図/画面詳細図.md「チャット画面（職員・タブレット／PC）」(4-1)
 *
 * チャンネルの切替は画面遷移ではない。メッセージ領域が入れ替わるだけ。
 * 未読はチャンネル一覧に件数で示す。既読はメッセージ側に人数で示す。
 * 園全体は一般には投稿欄を表示しない（閲覧のみ）。
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAsync, useFollowLatest, AUTO_REFRESH_MS } from '../../hooks';
import { onLive, onRoom } from '../../live';
import { useSession } from '../../session';
import { api, accountName, className } from '../../api/client';
import { Loading, ErrorBox, Empty, Alert, Tag } from '../../components/ui';
import { ConfirmDialog, notify } from '../../components/feedback';
import type { ToastAction } from '../../components/feedback';
import RecipientBadge from '../../components/RecipientBadge';
import { TEXT } from '../../messages';
import type { SessionUser } from '../../api/types';
import Reactions from '../../components/Reactions';
import { useSecondaryAction, keepInViewport, closeOnUserScroll, MENU_OPENED_TEXT } from '../../secondaryAction';
import type { MenuAt, SecondaryActionHandlers } from '../../secondaryAction';
import { CHAT_ROOM_TYPE, THREAD_STATUS, REACTION, GUARDIAN_ROOM_TYPES, SENDER_KIND, HANDOUT_TYPE } from '../../api/codes';
import { charsLeft, formatHM, formatMD } from '../../api/util';
import type { ChatMessage } from '../../api/types';
import type { NameMatch } from '../../api/shapes';
import NameCheckDialog from '../../components/NameCheckDialog';
import IncomingLog from './IncomingLog';
import QuoteChip, { QUOTE_RETRACTED_TEXT, contactQuoteText } from './QuoteChip';
import UnreadFamiliesDialog from './UnreadFamiliesDialog';
import ConfirmedLabel from './ConfirmedLabel';
import { useIncomingMessages } from './useIncomingMessages';
import { matchesRoomQuery } from './roomSearch';
import { focusAfter, focusedNow } from '../../focusAfter';
import { useUnsavedInput } from '../../unsavedInput';
import { AttachIcon, SendIcon, UndoIcon, DeleteIcon } from '../../components/icons';

// 詳細設計書「チャット」(2-9)。DB 上の部屋名は既存の「園児名の保護者」のままにする（同「園児の登録と個人チャット」(4-9)）。
const roomLabel = (room: { room_type: string; room_name: string }) =>
  room.room_type === '4' ? room.room_name.replace(/の保護者$/, 'の園とのやりとり') : room.room_name;

export default function StaffChatScreen() {
  const { user } = useSession();
  // 右クリック・長押しの判定（secondaryAction.ts）。保護者のチャット画面と同じ扱い
  const secondary = useSecondaryAction();
  // 操作の一覧を開いているメッセージ。同時に開くのは1件だけ
  const [menuId, setMenuId] = useState<number | null>(null);
  /*
   * チャンネルの一覧（未読の件数・未対応の印）とメッセージは、開いたままでも読み直す。
   * 保護者からの送信・リアクション・既読が、すぐに表れるようにするため。知らせ（live.ts）を受けて読み直し、
   * 知らせが切れている間は数秒ごとに読み直す。一覧はどのチャンネルの知らせでも、メッセージは開いているチャンネルの
   * 知らせで読み直す。読み直しでは読み込み中の表示を出さず、入力中の文字・開いている操作の一覧・編集中の本文は残す
   */
  const rooms = useAsync(() => api.rooms(user!), [user?.account_id],
    { refreshMs: AUTO_REFRESH_MS, live: onLive('chat') });
  const [roomId, setRoomId] = useState<number | null>(null);
  /*
   * 書きかけの本文は、チャンネルごとに持つ。画面全体で1つだけ持つと、チャンネルを切り替えても
   * 入力欄に残り、ある家庭へ書いた園児の体調などを、そのまま別の家庭へ送れてしまう
   * （基本設計書「誤送信への対応」(4-6) が最も重く扱う事故。GitHub Issue #172）。
   * 消さずにチャンネルごとに残すのは、切り替えて確かめてから戻って送る、という使い方を妨げないため
   */
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const text = roomId !== null ? drafts[roomId] ?? '' : '';
  /*
   * 書きかけのメッセージは、ログアウトの前に確かめる（基本設計書「ログアウト」(4-3)。GitHub Issue #304）。
   * 書きかけはチャンネルごとに持つので、いま開いていないチャンネルの書きかけも数える（保護者のチャットと同じ）
   */
  useUnsavedInput(Object.values(drafts).some((d) => d.trim() !== ''));
  const setText = (value: string) => {
    if (roomId !== null) setDrafts((d) => ({ ...d, [roomId]: value }));
  };
  const [error, setError] = useState<string | null>(null);
  // 取消（自分のメッセージ）・削除（管理者が他者のメッセージを）を確かめている対象
  const [retracting, setRetracting] = useState<ChatMessage | null>(null);
  const [retractBusy, setRetractBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  /*
   * 他児の名前の注意。保護者が参加するチャンネルへ送るとき、サーバが本文を照合して当たると開く。
   * 「このまま送る」で承諾を付けて送り直す（詳細設計書「チャット画面（職員・保護者）」(2-9 (5))、GitHub Issue #299）
   */
  const [nameCheck, setNameCheck] = useState<{ names: string[]; matches: NameMatch[]; text: string } | null>(null);
  // ダッシュボードの「未対応の個人チャット」から来たときは、そのチャンネルを開いた状態で始める（?room=）。
  // 異常時記録画面の「この園児の個人チャット」から来たときは、その園児の個人チャットを開いた状態で始める
  // （?child=。図/画面詳細図「異常時記録画面」(5-2) 項目16）。どちらも無ければ先頭のチャンネル
  const [searchParams] = useSearchParams();
  /*
   * 園児を指定して来たのに、その園児の個人チャットが一覧に無い（参加していない・部屋が無い）ときは、別のチャンネルを黙って開かない。
   * 先頭の別の家庭のチャンネルが開くと、気づかずにほかの園児のことを書いて送るおそれがある（基本設計書「誤送信への対応」(4-6)）。
   * チャンネルを選ばない形で始め、その旨を出す。【仮置き】文は設計に無い（web/仮置き値.md）
   */
  const [childRoomMissing, setChildRoomMissing] = useState(false);
  /*
   * 「保護者との個人チャット」の欄を、園児の名前で絞り込む文字（図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目24）。
   * 管理者は全クラスの家庭の個人チャットが並び、一覧があふれるため。画面の中だけで絞り、開いているチャンネルは閉じない。
   * 【仮置き】欄の置き方・文言・件数の読み上げ・消し方（web/仮置き値.md「個人チャットの絞り込み」）。一致のしかたは roomSearch.ts
   */
  const [roomQuery, setRoomQuery] = useState('');
  const roomSearchId = useId();
  const roomSearchInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (roomId !== null || !rooms.data || rooms.data.length === 0) return;
    const wanted = Number(searchParams.get('room'));
    const child = searchParams.get('child');
    const ofChild = child ? rooms.data.filter((r) => r.room.room_type === '4' && r.room.child_id === child) : [];
    const hit = rooms.data.find((r) => r.room.chat_room_id === wanted) ?? ofChild.find((r) => !r.left) ?? ofChild[0];
    if (!hit && child) {
      setChildRoomMissing(true);
      return;
    }
    setRoomId((hit ?? rooms.data[0]).room.chat_room_id);
  }, [rooms.data]);

  const messages = useAsync(
    async () => (roomId ? api.messages(user!, roomId) : []),
    [roomId],
    { refreshMs: AUTO_REFRESH_MS, live: onRoom(roomId) },
  );
  // 保護者・ほかの職員から届いた新しいメッセージだけを読み上げへ伝える（詳細設計書 (2-0) の (6) の①、GitHub Issue #209）
  const incoming = useIncomingMessages(messages.data, messages.loading, roomId, user!.account_id);
  /*
   * 外れたチャンネル（left）は閲覧のみ。外れるまでの過去ログだけが返り、投稿・リアクション・編集・取消・
   * 未対応の切り替えはできない。いまの参加者も返らないので、メンバーは問い合わせない
   * （図/画面詳細図.md「グループ編成画面」(4-3) No.8、GitHub Issue #161・#162）
   */
  const leftRoom = rooms.data?.find((r) => r.room.chat_room_id === roomId)?.left ?? false;
  const members = useAsync(async () => (roomId && !leftRoom ? api.members(roomId, user!) : []), [roomId, leftRoom]);

  /*
   * 開いたチャンネルは既読にする。開いている間に届いたメッセージも、届いたときに既読にする
   * （見ている画面に出たものを、未読として数え続けないため）。タブが隠れている間は読み直しが
   * 止まるので、見ていないあいだに届いたものは既読にならない
   */
  const shownRoom = messages.data?.[0]?.chat_room_id ?? null;
  const lastMessageId = messages.data?.at(-1)?.chat_message_id ?? null;
  useEffect(() => {
    if (roomId) api.markRead(user!, roomId).then(() => rooms.refresh(), () => {});
  }, [roomId, lastMessageId]);

  // 開いたチャンネルは、いちばん下（最新）から見せる（GitHub Issue #172）。いちばん下を読んでいるときに届いた
  // メッセージは、見える位置まで送る。上へ戻って読んでいるときは動かさない
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useFollowLatest(scrollRef, shownRoom, lastMessageId);
  const input = useRef<HTMLTextAreaElement | null>(null);

  const current = rooms.data?.find((r) => r.room.chat_room_id === roomId);
  // 保護者が参加するチャンネルか。既読の人数は保護者の既読だけを数え、吹き出しに職員・保護者の印を添える
  const guardianRoom = !!current && GUARDIAN_ROOM_TYPES.includes(current.room.room_type);

  /*
   * 園チャット（room_type=1）だけは、管理者同士なら互いのメッセージを編集できる
   * （基本設計書「メッセージの編集」(4-6)）。園全体への発信は園としての意思表示であり、
   * 発信者個人のものではないため。他のチャンネルは送信者本人だけが編集できる
   */
  const schoolWideAdmin = current?.room.room_type === '1' && user!.role === '1';

  // チャンネルを切り替えたら、前のチャンネルの知らせと操作の一覧を持ち越さない
  const selectRoom = (id: number) => {
    setRoomId(id);
    setError(null);
    setMenuId(null);
  };

  /*
   * 引用（園にたずねる）を押して、元のチャンネルのそのメッセージへ移る（同じ画面の中でチャンネルを切り替え、そのメッセージまで送る）。
   * メッセージが出そろってから送る（開き直したチャンネルは、いちばん下から見せる動きのあとで）
   * （詳細設計書「チャット画面（職員・保護者）」(2-9 (4))）
   */
  const [jumpTo, setJumpTo] = useState<number | null>(null);
  // 「保護者の既読 n／m 名」を押して開いている、まだ読んでいない家庭の窓（メッセージの ID）
  const [unreadFor, setUnreadFor] = useState<number | null>(null);
  const navigate = useNavigate();
  // 連絡帳の引用を押して、その園児の連絡帳（園児）画面のその日へ移る（詳細設計書「チャット画面（職員・保護者）」(2-9 (4))）
  const openContact = (date: string) => {
    const child = current?.room.child_id;
    if (child) navigate(`/staff/contact/${child}?date=${date}`);
  };
  const openQuoted = (quoteRoomId: number, messageId: number) => {
    if (quoteRoomId !== roomId) selectRoom(quoteRoomId);
    setJumpTo(messageId);
  };
  useEffect(() => {
    if (jumpTo === null || !messages.data || messages.loading) return;
    if (!messages.data.some((m) => m.chat_message_id === jumpTo)) {
      if (shownRoom !== null && shownRoom === roomId) setJumpTo(null);
      return;
    }
    if (shownRoom !== roomId) return;
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-message-row="${jumpTo}"]`);
    row?.scrollIntoView?.({ block: 'center' });
    setJumpTo(null);
  }, [jumpTo, messages.data, messages.loading, shownRoom, roomId]);

  /*
   * 送れると欄が空になって「送信」が押せなくなり、押したボタンからフォーカスが外れて body に落ちる。
   * 空になった入力欄へ移す（連絡帳の「送る」と同じ。src/focusAfter.ts、WCAG 2.4.3、GitHub Issue #213）。
   * 送れなかったときは文が残り、「送信」も押せるままなので動かさない。
   * 送っている間は「送信」を押せなくし、続けて押しても2件にしない（GitHub Issue #303。
   * 詳細設計書「押したときの処理の型」(2-0 (2))）。押せなくなるのは描き直しのあとなので、その前に届いた2回目は sending で止める
   */
  const send = async (acknowledged: string[] = []) => {
    if (!roomId || !text.trim() || sending.current) return;
    sending.current = true;
    setBusy(true);
    const pressed = focusedNow();
    // 送った先のチャンネルの書きかけだけを消す。送っている間に書き足されたら消さない
    const target = roomId;
    const body = text;
    setError(null);
    try {
      const saved = await api.send(user!, target, body, acknowledged);
      setNameCheck(null);
      setDrafts((d) => (d[target] === body ? { ...d, [target]: '' } : d));
      messages.refresh();
      /*
       * 保護者が参加するチャンネルへ送ったら、結果を画面の下端に出し、「取り消す」を添える（図/画面詳細図「全画面に共通する規定」(0-2)
       * 完了の表示、基本設計書「メッセージ一覧」(4-12) の「送ったあと」「保護者が未登録」）。保護者がまだ登録していない個人チャットは
       * 「保護者が登録すると読めます」。職員だけのチャンネルには出さない
       */
      const recipient = rooms.data?.find((r) => r.room.chat_room_id === target)?.recipient;
      if (recipient) {
        const unregistered = recipient.kind === 'child' && recipient.relationships.length === 0;
        notify(unregistered ? TEXT.sentUnregistered : TEXT.sentToGuardian, retractAction(user!, saved.chat_message_id));
      }
      focusAfter(pressed, () => input.current);
    } catch (e) {
      const err = e as Error & { kind?: string; names?: string[]; matches?: NameMatch[] };
      if (err.kind === 'other_child_names' && err.names) {
        // 入力は残す。注意の窓がフォーカスを受け取るので動かさない
        setNameCheck({ names: err.names, matches: err.matches ?? [], text: body });
      } else {
        setNameCheck(null);
        setError(err.message);
      }
    } finally { sending.current = false; setBusy(false); }
  };

  /*
   * 取消・削除は、確かめてから行う。元に戻せず、取り消すと誤送信への対応の記録が要るため
   * （GitHub Issue #141・#107）。取り消せなかったとき（別の画面で先に取り消されていたなど）は知らせる（#171）
   */
  const retract = async () => {
    if (!retracting) return;
    setRetractBusy(true);
    setError(null);
    try {
      await api.retract(user!, retracting.chat_message_id);
      notify(retracting.sender_account_id === user!.account_id ? 'メッセージを取り消しました' : 'メッセージを削除しました');
      messages.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRetractBusy(false);
      setRetracting(null);
    }
  };

  /*
   * 個人チャットのスレッドを「未対応／対応済み」に切り替える（要件定義書「チャットツール」(4-3)）。
   * 保護者から新しく受信すると、サーバ側で自動的に未対応へ戻る
   */
  const setThread = async (status: '1' | '2') => {
    if (!roomId) return;
    setError(null);
    try { await api.setThreadStatus(user!, roomId, status); rooms.refresh(); }
    catch (e) { setError((e as Error).message); }
  };

  /*
   * 保護者のメッセージに「確認しました」を付ける（詳細設計書「チャット画面（職員・保護者）」(2-9 (2))）。
   * 確認のダイアログを挟まない（段1）。楽観的に表示を変えず、サーバの応答のあとに読み直す。外す操作は持たない
   */
  const confirm = async (messageId: number) => {
    setError(null);
    try {
      await api.confirmMessage(user!, messageId);
      notify('確認しました。保護者の画面に「園が確認しました」が出ます。');
      messages.refresh();
    } catch (e) { setError((e as Error).message); }
  };

  const react = async (messageId: number, type: string) => {
    setError(null);
    try { await api.toggleReaction(user!, messageId, type); messages.refresh(); }
    catch (e) { setError((e as Error).message); }
  };

  // チャンネルを開いたままでも一覧は最初の取得のものを使い続けるため、読み込み中の判定は初回だけにする
  if (rooms.loading && !rooms.data) return <Loading />;
  if (rooms.error) return <ErrorBox text={rooms.error} />;

  // 外れた個人チャットは数えない。返信も状態の切り替えもできないため（server/api_dashboard.go と同じ）
  const unhandled = rooms.data?.filter((r) => r.room.room_type === '4' && r.room.thread_status === '1' && !r.left).length ?? 0;
  const staffMembers = members.data?.filter((m) => m.role !== '3') ?? [];
  const guardianMembers = members.data?.filter((m) => m.role === '3') ?? [];

  // 外れたチャンネルは最後にまとめる。担任を付け替えたあとの前のクラスなどが、いまのチャンネルに混ざらないようにする
  // 名前で絞り込めるのは「保護者との個人チャット」の欄だけ（search）。ほかの欄はいつもすべて並べる
  const grouped = [
    { label: '園・職員', types: ['1', '5'], left: false, search: false },
    { label: 'クラス・グループ', types: ['2', '3'], left: false, search: false },
    { label: '保護者との個人チャット', types: ['4'], left: false, search: true },
    { label: '外れたチャンネル（閲覧のみ）', types: ['1', '2', '3', '4', '5'], left: true, search: false },
  ];
  // Esc で入れた文字を消す。変換の途中の Esc は変換の取り消しなので、消さない
  const onRoomSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || roomQuery === '') return;
    e.preventDefault();
    setRoomQuery('');
  };
  // 「消す」を押すとボタンが消え、フォーカスが body に落ちる。入力欄へ戻す（src/focusAfter.ts と同じ考え。WCAG 2.4.3）
  const clearRoomSearch = () => {
    roomSearchInput.current?.focus();
    setRoomQuery('');
  };

  return (
    <div>
      <div className="page-head">
        <h1>チャット</h1>
        {/* 未対応は、連絡帳の「未確認」と同じ青の札。差し戻しの色（赤紫の塗り）は日誌の差し戻しだけ（見直し 2026-10-31 の r2c-02） */}
        {unhandled > 0 && <Tag label={`未対応 ${unhandled} 件`} className="tag-applied" />}
        <div className="spacer" />
        {/* 園だより・献立表など、保護者があとから見返すものはこちらに掲載する */}
        <Link className="btn btn-sm" to="/staff/handouts">園からの配布物</Link>
        <Link className="btn btn-sm" to="/staff/chat/groups">グループ編成</Link>
      </div>

      <div className="chat3">
        {/* チャンネル一覧 */}
        <div className="chat-pane">
          <h2>チャンネル</h2>
          <div className="chat-scroll" style={{ padding: 0 }}>
            {grouped.map((g) => {
              const list = rooms.data!.filter((r) => g.types.includes(r.room.room_type) && r.left === g.left);
              if (list.length === 0) return null;
              // 絞り込みで当たらなくなった行は並べないだけ。開いているチャンネル（roomId）は変えない
              const searching = g.search && roomQuery.trim() !== '';
              const shown = searching ? list.filter((r) => matchesRoomQuery(r.room, roomQuery)) : list;
              return (
                <div key={g.label}>
                  <div className="channel-group">{g.label}</div>
                  {g.search && (
                    <div className="channel-search">
                      <label htmlFor={roomSearchId}>園児の名前で探す</label>
                      <div className="channel-search-box">
                        <input ref={roomSearchInput} id={roomSearchId} type="search" autoComplete="off"
                          value={roomQuery} onChange={(e) => setRoomQuery(e.target.value)} onKeyDown={onRoomSearchKey} />
                        {/* 絵だけのボタンは作らない（components/icons.tsx の決まり）。読み上げの名前は見える字「消す」を含める */}
                        {roomQuery !== '' && (
                          <button type="button" className="btn-sm btn-quiet channel-search-clear"
                            aria-label="入れた文字を消す" onClick={clearRoomSearch}>消す</button>
                        )}
                      </div>
                      {/* 当たった件数を読み上げへ伝える。0 件のときだけ、見える文にもする */}
                      <p role="status" className={searching && shown.length === 0 ? 'channel-search-empty' : 'sr-only'}>
                        {searching ? (shown.length > 0 ? `${shown.length} 件` : '見つかりません') : ''}
                      </p>
                    </div>
                  )}
                  {shown.map((r) => (
                    <button key={r.room.chat_room_id}
                      className={`channel${r.room.chat_room_id === roomId ? ' current' : ''}`}
                      onClick={() => selectRoom(r.room.chat_room_id)}>
                      <span>
                        {roomLabel(r.room)}
                        {/* 保護者も読むチャンネルは、職員だけのチャンネルと見分けられるようにする */}
                        {r.room.room_type !== '4' && r.guardianCount > 0 && <span className="mark">保護者も参加</span>}
                        {r.room.room_type === '4' && r.room.thread_status === '1' && <span className="mark">未対応</span>}
                      </span>
                      {/* 未読の数は件数の札（.badge）と同じ形。読み上げは「未読 n」（見直し m7a-15・m7b-13） */}
                      {r.unread > 0 && <span className="badge channel-unread"><span className="sr-only">未読 </span>{r.unread}</span>}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* メッセージ */}
        <div className="chat-pane">
          <h2>
            {current ? roomLabel(current.room) : 'チャンネルを選んでください'}
            {current && <span className="muted">（{CHAT_ROOM_TYPE[current.room.room_type]}）</span>}
            {/* 未対応スレッドの切り替えは個人チャットだけが持つ */}
            {current?.room.room_type === '4' && !current.left && (
              <span className="chat-room-actions">
                <Tag label={THREAD_STATUS[current.room.thread_status ?? '2'] ?? '対応済み'}
                  className={current.room.thread_status === '1' ? 'tag-applied' : 'tag-approved'} />
                {' '}
                {current.room.thread_status === '1'
                  ? <button className="btn-sm" onClick={() => setThread('2')}>対応済みにする</button>
                  : <button className="btn-sm" onClick={() => setThread('1')}>未対応に戻す</button>}
              </span>
            )}
          </h2>
          <div className="chat-scroll" ref={scrollRef}>
            {messages.loading && <Loading />}
            {messages.error && <ErrorBox text={messages.error} />}
            {childRoomMissing && roomId === null ? (
              <Alert soft>
                この園児の個人チャットは、チャンネルの一覧にありません。左の一覧からチャンネルを選んでください。
              </Alert>
            ) : messages.data?.length === 0 && <Empty text="まだメッセージはありません。" />}
            {/* 右クリックと長押しは、見ただけでは気づけない。先頭で知らせる（GitHub Issue #103） */}
            {(messages.data?.length ?? 0) > 0 && !current?.left && (
              <p id="staff-message-hint" className="message-hint">
                メッセージを右クリック（タブレットでは長押し）すると、リアクション・編集・取消ができます。
              </p>
            )}
            {messages.data?.map((m) => (
              <MessageRow key={m.chat_message_id} message={m} mine={m.sender_account_id === user!.account_id}
                canEdit={m.sender_account_id === user!.account_id || schoolWideAdmin}
                canDelete={user!.role === '1' && m.sender_account_id !== user!.account_id}
                showRole={guardianRoom}
                readOnly={!!current?.left}
                canConfirm={current?.room.room_type === '4' && m.sender_role === '3' && !m.confirmed_at}
                onConfirm={() => confirm(m.chat_message_id)}
                menuOpen={menuId === m.chat_message_id}
                bindPress={secondary}
                onMenu={(open) => setMenuId((cur) => (open ? m.chat_message_id : cur === m.chat_message_id ? null : cur))}
                onReact={(type) => react(m.chat_message_id, type)}
                onRetract={() => setRetracting(m)}
                canOpenRoom={(id) => !!rooms.data?.some((r) => r.room.chat_room_id === id)}
                onOpenQuote={openQuoted}
                onOpenContact={current?.room.child_id ? openContact : undefined}
                onShowUnread={() => setUnreadFor(m.chat_message_id)}
                onEdit={async (body, acknowledged) => { await api.edit(user!, m.chat_message_id, body, acknowledged); messages.refresh(); }} />
            ))}
          </div>
          <IncomingLog entries={incoming} />
          {/* 操作の一覧を開いたことを読み上げへ伝える（secondaryAction.ts） */}
          <div className="sr-only" role="status">{menuId !== null ? MENU_OPENED_TEXT : ''}</div>
          <div className="chat-compose">
            {error && <ErrorBox text={error} />}
            {/*
              誰に届くかを入力欄のすぐ上に出す。メンバー一覧を見なくても、
              保護者が読むチャンネルだと送る前に気づけるようにする
            */}
            {/*
              保護者が参加するチャンネルは、宛先の表示（RecipientBadge）を出す。個人チャットは園児名とクラス・届く保護者の続柄
              （いなければ「まだ保護者が登録していません（登録すると読めます）」）、クラスグループ・園チャットは「さくら組の n 家庭に届きます」
              （図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目19・25。値は GET /api/chat/rooms の recipient）。
              recipient を持たないチャンネル（目的別グループなど）で保護者が読めるときだけ、人数の知らせを出す
            */}
            {current?.canPost && current.recipient && (
              <RecipientBadge recipient={current.recipient}
                className={current.room.class_id ? className(current.room.class_id) : null} />
            )}
            {current?.canPost && !current.recipient && current.guardianCount > 0 && (
              <Alert reach>この投稿は、保護者 {current.guardianCount} 名にも届きます。</Alert>
            )}
            {/* 【仮置き】停止中の保護者は再開後に過去の投稿を読める。web/仮置き値.md */}
            {current?.canPost && !current.recipient && current.guardianRegisteredCount === 0 && current.room.room_type === '4' && (
              <Alert soft>まだ保護者が登録していません（登録すると読めます）</Alert>
            )}
            {current?.canPost && current.guardianCount === 0 && current.guardianRegisteredCount > 0 && current.room.room_type === '4' && (
              <Alert soft>現在、この家庭で読める保護者はいません。停止中の保護者が再開すると、この投稿を読めます。</Alert>
            )}
            {current?.canPost && !current.recipient && current.guardianCount === 0 && current.room.room_type !== '4' && (
              <div className="muted">このチャンネルは職員だけが読みます。</div>
            )}
            {current?.canPost ? (
              <>
                {/* 文字数は符号位置で数える（maxLength は UTF-16 で数えるので付けない）。上限を超えたら送れない。GitHub Issue #310 */}
                <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder="メッセージを入力" style={{ minHeight: 70 }} />
                {/* 残りの文字数を入力欄に示す（基本設計書「入力項目の制約値」(4-9)。GitHub Issue #310） */}
                <div className="muted">残り {charsLeft(text, 1000)} 文字</div>
                {[...text].length > 1000 && <div className="weak" role="alert">本文は1,000文字以内で入力してください。</div>}
                <div className="row-end">
                  <button onClick={() => alert('添付はモックでは未実装です')}><AttachIcon />添付</button>
                  <button className="btn-primary" onClick={() => send()} disabled={busy || !text.trim() || [...text].length > 1000} aria-busy={busy}><SendIcon />送信</button>
                </div>
                {nameCheck && (
                  <NameCheckDialog names={nameCheck.names} matches={nameCheck.matches} text={nameCheck.text} busy={busy}
                    onFix={() => { setNameCheck(null); input.current?.focus(); }} onSend={() => { const names = nameCheck.names; setNameCheck(null); send(names); }} />
                )}
              </>
            ) : (
              <div className="muted">
                {current?.left
                  ? 'このチャンネルからは外れているため、閲覧のみです。外れるまでのやりとりだけを表示しています。'
                  : current?.room.room_type === '1'
                    ? 'このチャンネルは閲覧のみです。園全体への投稿は管理者が行います。'
                    : 'このチャンネルへは投稿できません。'}
              </div>
            )}
          </div>
        </div>

        {/* メンバー */}
        <div className="chat-pane">
          <h2>メンバー</h2>
          <div className="chat-scroll">
            {current?.left && <div className="muted">外れたチャンネルの、いまのメンバーは表示しません。</div>}
            {/* 職員と保護者を分けて並べる。保護者が入っているかをひと目で分かるようにするため */}
            {!current?.left && <div className="member-group">職員 {staffMembers.length} 名</div>}
            {staffMembers.map((m) => <div key={m.account_id} className="chat-member">{m.name}</div>)}
            {guardianMembers.length > 0 && (
              <>
                <div className="member-group">保護者 {guardianMembers.length} 名</div>
                {/* 続柄を添える。お迎えに来る人が誰なのかを職員が確かめられるようにするため */}
                {guardianMembers.map((m) => (
                  <div key={m.account_id} className="chat-member">{m.name}{m.relationship ? `（${m.relationship}）` : ''}</div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>

      {unreadFor !== null && <UnreadFamiliesDialog messageId={unreadFor} onClose={() => setUnreadFor(null)} />}

      {retracting && (
        <RetractDialog user={user!} message={retracting} mine={retracting.sender_account_id === user!.account_id}
          isAdmin={user!.role === '1'} guardianRoom={guardianRoom} busy={retractBusy}
          targetName={current?.recipient?.kind === 'child' ? current.recipient.child_name : current?.room.room_name ?? ''}
          onConfirm={retract} onCancel={() => setRetracting(null)} />
      )}
    </div>
  );
}

/**
 * 送ったあとの結果の表示に添える「取り消す」（送った本人の取消）。押すと、確認のダイアログにいま読んでいる家庭の数を出す
 * （詳細設計書「押したときの処理の型」(2-0 (2))・「チャット」(4-14 (7))）。取り消したあとの文は設計に無いので【仮置き】（web/仮置き値.md）
 */
function retractAction(user: SessionUser, messageId: number): ToastAction {
  return {
    label: '取り消す',
    confirmTitle: 'このメッセージを取り消しますか',
    describe: async () => {
      const r = await api.chatReaders(user, messageId);
      return TEXT.cancelReaders(r.family_count, r.guardian_count);
    },
    run: async () => {
      await api.retract(user, messageId);
      return '取り消しました。保護者の画面からも消えました。';
    },
  };
}

/*
 * 取消・削除を確かめるダイアログ。
 * 管理者が他者のメッセージを消すのは「誤送信への対応」の削除である（基本設計書「誤送信への対応」(4-6) 1
 * 「管理者がチャット画面で対象のメッセージを削除する」、要件定義書「チャットツール」(4-3)「メッセージの削除」）。
 * そのとき既読が付いていたかを示す（同 (4-6) 2「当該メッセージが既読になっていたかを表示する」）。
 * 誤送信対応の記録は管理者が行う（図/画面詳細図.md「誤送信対応記録画面」(4-4)）。一般の職員には、
 * 誤って送ったときは管理者へ知らせるよう添える（GitHub Issue #141 の 3）。
 *
 * 確認には、対象の要約（時刻・内容・園児名）と、いま読んでいる家庭の数（保護者が参加するチャンネル）を出す
 * （図/画面詳細図「共通のダイアログと部品」(1-3) (4) 項目1・2。数えるのはサーバ：GET /api/chat/messages/{id}/readers。
 * GitHub Issue #454、受け入れテスト 03-028・03-030）。保護者のいないチャンネルは、これまでどおり職員の既読の人数を出す
 */
function RetractDialog({ user, message, mine, isAdmin, guardianRoom, targetName, busy, onConfirm, onCancel }: {
  user: SessionUser; message: ChatMessage; mine: boolean; isAdmin: boolean; guardianRoom: boolean;
  /** 対象の園児名（個人チャット）、なければチャンネル名 */
  targetName: string; busy: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  const readCount = message.read_count ?? 0;
  // いま読んでいる家庭の数。数えられるまでは null、数えられなかったときは false（取り消し自体は止めない）
  const [readers, setReaders] = useState<{ family_count: number; guardian_count: number } | null | false>(null);
  const showReaders = guardianRoom && message.sender_role !== '3';
  useEffect(() => {
    if (!showReaders) return;
    let alive = true;
    api.chatReaders(user, message.chat_message_id).then((r) => { if (alive) setReaders(r); }, () => { if (alive) setReaders(false); });
    return () => { alive = false; };
  }, [message.chat_message_id, showReaders]);
  // 【仮置き】要約の内容は先頭 40 文字（引用の抜粋と同じ長さ。web/仮置き値.md）
  const chars = [...message.body];
  const excerpt = chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : message.body;
  /*
   * 保護者が送ったものは、誤送信対応の対象にしない（server/api_chat.go の handleRetractedWithoutRecord）。
   * 管理者が保護者の発言を消すときは誤送信への対応ではなく、既読（保護者が開いたか）も判断の材料にならないため出さない
   */
  const fromGuardian = message.sender_role === '3';
  const title = mine ? 'メッセージを取り消します'
    : fromGuardian ? '保護者のメッセージを削除します' : 'メッセージを削除します（誤送信への対応）';
  return (
    <ConfirmDialog title={title}
      confirmLabel={mine ? '取り消す' : '削除する'} confirmIcon={mine ? <UndoIcon /> : <DeleteIcon />} danger busy={busy}
      confirmDisabled={showReaders && readers === null} onConfirm={onConfirm} onCancel={onCancel}>
      <div className="stack">
        <p>
          <strong>{formatMD(message.sent_at.slice(0, 10))} {formatHM(message.sent_at)} {excerpt}{targetName && `（${targetName}）`}</strong>
        </p>
        <p>
          このメッセージを{mine ? '取り消します' : '削除します'}。
          元に戻せません。相手の画面には「このメッセージは取り消されました」と出ます。
        </p>
        {!fromGuardian && (showReaders ? (
          <p>
            <strong>
              {readers === null ? '読んでいる家庭を確かめています…'
                : readers === false ? '読んでいる家庭の数を確かめられませんでした。'
                  : TEXT.cancelReaders(readers.family_count, readers.guardian_count)}
            </strong>
          </p>
        ) : (
          <p><strong>{`既読：${readCount} 名`}</strong></p>
        ))}
        {!fromGuardian && (isAdmin ? (
          <p>削除したあと、<Link to="/staff/admin/misdelivery">誤送信対応の記録</Link>で、読んでいた家庭の数ととった対応を記録してください。</p>
        ) : (
          <p>誤って別の家庭やチャンネルへ送ったときは、管理者へ知らせてください。誤送信対応の記録は管理者が残します。</p>
        ))}
      </div>
    </ConfirmDialog>
  );
}

/** 1件のメッセージ。既読は人数で示す（画面詳細図 4-1） */
function MessageRow({ message, mine, canEdit, canDelete, showRole, readOnly, canConfirm, onConfirm, onRetract, onEdit, onReact, menuOpen, onMenu, bindPress, canOpenRoom, onOpenQuote, onOpenContact, onShowUnread }: {
  message: ChatMessage; mine: boolean; canEdit: boolean;
  /** 管理者が他者のメッセージを削除できるか（誤送信への対応。基本設計書「誤送信への対応」(4-6)） */
  canDelete: boolean;
  /** 送信者が職員か保護者かを添えるか。保護者が参加するチャンネルで添える（GitHub Issue #141） */
  showRole: boolean;
  /** 外れたチャンネルの過去ログ。操作の一覧（リアクション・編集・取消）を出さない */
  readOnly: boolean;
  /**
   * 「確認しました」を出すか。保護者が送った、まだ確認していないメッセージ（個人チャット）。
   * 出す人の判定（その園児の個人チャットに書ける職員）は利便で、担保はサーバ（詳細設計書「チャット」(4-14 (5))）。
   * 外れたチャンネルの過去ログ（readOnly）には出さない。外す操作は置かない
   */
  canConfirm: boolean; onConfirm: () => void;
  onRetract: () => void; onEdit: (body: string, acknowledged?: string[]) => Promise<void>; onReact: (reactionType: string) => void;
  /** 引用の元のチャンネルが、いまの一覧にあるか（あれば引用を押して移れる） */
  canOpenRoom: (roomId: number) => boolean;
  /** 引用を押して、元のチャンネルのそのメッセージへ移る */
  onOpenQuote: (roomId: number, messageId: number) => void;
  /** 連絡帳の引用を押して、その園児の連絡帳（園児）画面のその日へ移る。個人チャットでないときは渡さない */
  onOpenContact?: (date: string) => void;
  /** 「保護者の既読 n／m 名」を押して、まだ読んでいない家庭を開く */
  onShowUnread: () => void;
  menuOpen: boolean; onMenu: (open: boolean) => void;
  /** 右クリック・長押しで一覧を開く扱い（secondaryAction.ts）。画面に1つ置いたものを受け取る */
  bindPress: (open: (el: HTMLElement, at?: MenuAt) => void) => SecondaryActionHandlers;
}) {
  /*
   * 既読の人数はメッセージと一緒に受け取る（read_count）。1件ずつ問い合わせると往復が増えるうえ、
   * メッセージを読み直しても人数が古いまま残るため。Go サーバ（api_chat.go）は read_count だけを
   * 返し、api.readCount は 0 を返すので、これまでの1件ずつの問い合わせでは常に「既読 0」だった
   */
  const readCount = message.read_count ?? 0;
  const sender = message.sender_name ?? accountName(message.sender_account_id);
  const roleMark = showRole && message.sender_role
    ? <span className="sender-role">{SENDER_KIND[message.sender_role]}</span> : null;
  /*
   * リアクション・編集・取消は、メッセージを右クリック（タブレットでは長押し）して開く一覧に置く。
   * 各メッセージの下へ常に並べると、やりとりが続いたときに本文が読みにくくなる（GitHub Issue #103）。
   * キーボードと読み上げからは、メッセージの「操作」ボタンで同じ一覧を開ける。
   */
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // 一覧を出す向き。メッセージが画面の中央より下にあれば上へ出し、画面の外へ出ないようにする
  const [above, setAbove] = useState(false);
  // PC の右クリックで開いたときの位置（カーソルの所）。長押し・キーボードでは無い
  const [at, setAt] = useState<MenuAt | undefined>(undefined);

  // 吹き出しの位置から、一覧を上下どちらへ出すかを決めて開く。PC の右クリックではカーソルの位置に出す
  const openMenu = (bubble: HTMLElement | null, cursor?: MenuAt) => {
    const r = bubble?.getBoundingClientRect();
    setAbove(!!r && r.top + r.height / 2 > window.innerHeight / 2);
    setAt(cursor);
    onMenu(true);
  };
  // カーソルの位置に出したときは、画面の外へはみ出さないよう寄せる
  useLayoutEffect(() => {
    if (menuOpen && at) keepInViewport(menuRef.current?.parentElement ?? null, at);
  }, [menuOpen, at]);

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true });
    const onDown = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) onMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onMenu(false);
      bubbleRef.current?.focus({ preventScroll: true });
    };
    // カーソルの位置に出した一覧は、人が画面を送るとメッセージから離れるので閉じる（新着での自動の送りでは閉じない）
    const offScroll = at ? closeOnUserScroll(() => onMenu(false)) : () => {};
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      offScroll();
    };
  }, [menuOpen, at]);
  /*
   * 編集は送信者本人のみ。園チャットに限り管理者同士でも編集できる
   * （基本設計書「メッセージの編集」(4-6)）。可否の判定は canEdit で受け取る。
   * 回数と期限の制限は設けず、既読が付いたあとも編集できる。
   * 編集前の本文はサーバ側で操作ログへ記録する。
   */
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const [editError, setEditError] = useState('');
  // 他児の名前の注意（保護者が参加するチャンネルで職員が直すとき。基本設計書「メッセージの編集」(4-7) 処理5。GitHub Issue #299）
  const [editCheck, setEditCheck] = useState<{ names: string[]; matches: NameMatch[]; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const editor = useRef<HTMLTextAreaElement | null>(null);
  // 保存していない編集も、ログアウトの前に確かめる（GitHub Issue #304）
  useUnsavedInput(editing && draft !== message.body);

  /*
   * 保存する・やめると編集の欄とボタンが消え、押したボタンからフォーカスが外れて body に落ちる。吹き出しへ戻す
   * （一覧を閉じたとき・Esc と同じ先。src/focusAfter.ts、WCAG 2.4.3、GitHub Issue #213）。
   * 吹き出しは編集の欄が消えてからフォーカスを受け取れる（tabIndex が付く）ので、それまで待つ
   */
  const bubbleWhenReady = () => (bubbleRef.current && bubbleRef.current.tabIndex >= 0 ? bubbleRef.current : null);
  const cancelEdit = () => {
    const pressed = focusedNow();
    setDraft(message.body); setEditing(false);
    focusAfter(pressed, bubbleWhenReady);
  };
  const save = async (acknowledged: string[] = []) => {
    if (saving) return;
    const pressed = focusedNow();
    setEditError('');
    setSaving(true);
    try {
      await onEdit(draft, acknowledged);
      setEditCheck(null);
      setEditing(false);
      focusAfter(pressed, bubbleWhenReady);
    } catch (e) {
      const err = e as Error & { kind?: string; names?: string[]; matches?: NameMatch[] };
      if (err.kind === 'other_child_names' && err.names) {
        // 編集中の本文は残す。注意の窓がフォーカスを受け取るので動かさない
        setEditCheck({ names: err.names, matches: err.matches ?? [], text: draft });
      } else {
        setEditCheck(null);
        setEditError(e instanceof Error ? e.message : '編集できませんでした');
      }
    } finally {
      setSaving(false);
    }
  };

  // 一覧を閉じたら、開いた吹き出しへ戻す。キーボードで画面の先頭からやり直さずに済むように（GitHub Issue #172）
  const closeMenu = () => {
    bubbleRef.current?.focus({ preventScroll: true });
    onMenu(false);
  };

  if (message.is_deleted) {
    // ほかのメッセージと同じく日付まで出す。日をまたぐといつのものか分からないため（GitHub Issue #141 の 5）
    return (
      <div className={`msg${mine ? ' mine' : ''}`} data-message-row={message.chat_message_id}>
        <div className="meta">{sender}{roleMark} {formatMD(message.sent_at.slice(0, 10))} {formatHM(message.sent_at)}</div>
        <div className="bubble retracted">このメッセージは取り消されました</div>
      </div>
    );
  }

  return (
    <div className={`msg${mine ? ' mine' : ''}`} data-message-row={message.chat_message_id}>
      <div className="meta">
        {sender}{roleMark} {formatMD(message.sent_at.slice(0, 10))} {formatHM(message.sent_at)}
        {message.edited_at && <span className="weak">（編集済み）</span>}
      </div>
      {/*
        引用（園にたずねる）。「〇〇（チャンネル名）のお知らせについて」と元の本文の冒頭（取り消されていれば「取り消されたメッセージ」）。
        押すと元のチャンネルのそのメッセージへ移る。元のチャンネルを読めない職員には、冒頭を出さず「園からのお知らせについて」だけ
        （詳細設計書「チャット画面（職員・保護者）」(2-9 (4))）
      */}
      {message.quote_message_id != null && (
        <QuoteChip label={message.quote_room_name ? `${message.quote_room_name}のお知らせについて` : '園からのお知らせについて'}
          text={message.quote_deleted ? QUOTE_RETRACTED_TEXT : message.quote_excerpt ?? null}
          onOpen={message.quote_room_id != null && canOpenRoom(message.quote_room_id)
            ? () => onOpenQuote(message.quote_room_id!, message.quote_message_id!) : undefined} />
      )}
      {/* 連絡帳の引用（「10月17日の連絡帳について」）。その園児の連絡帳を読めない職員には押せない形で出す */}
      {message.quote_contact_date != null && (
        <QuoteChip label={contactQuoteText(message.quote_contact_date)} text={null}
          onOpen={message.quote_contact_readable && onOpenContact ? () => onOpenContact(message.quote_contact_date!) : undefined} />
      )}
      <div ref={bubbleRef} className={`bubble${editing || readOnly ? '' : ' has-menu'}`}
        aria-describedby={editing || readOnly ? undefined : 'staff-message-hint'}
        aria-controls={menuOpen ? `message-actions-${message.chat_message_id}` : undefined}
        {...(editing || readOnly ? {} : bindPress(openMenu))}>
        {editing ? (
          <>
            {/* 文字数は符号位置で数える（maxLength は UTF-16 で数えるので付けない）。上限を超えたら保存できない。GitHub Issue #310 */}
            <textarea ref={editor} value={draft} onChange={(e) => setDraft(e.target.value)}
              rows={4} style={{ width: '100%', boxSizing: 'border-box' }} />
            <div className="muted">残り {charsLeft(draft, 1000)} 文字</div>
            {[...draft].length > 1000 && <div className="weak" role="alert">本文は1,000文字以内で入力してください。</div>}
            {editError && <div className="weak">{editError}</div>}
            <div className="row-end" style={{ marginTop: 4 }}>
              <button className="btn-sm" onClick={cancelEdit}>やめる</button>
              <button className="btn-sm btn-tonal" onClick={() => save()} disabled={!draft.trim() || [...draft].length > 1000 || saving} aria-busy={saving}>保存</button>
            </div>
          </>
        ) : (
          message.body
        )}
        {/*
          * 配布物の掲載の知らせ（source_type=4）は、本文ではなく配布物の一覧へのリンクとして出す。
          * 編集できるのは添え書きの本文だけで、リンク先は変わらない（基本設計書 4-6）。そのため編集中もリンクは出したままにする。
          * 日誌の共有の知らせ（source_type=2）のカードは出さない（詳細設計書「日誌の画面（作り直し）」(2-13 (1))）
          */}
        {message.source_type === '4' && (
          <>
            {/* 知らせに配布物の種類を添える（図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目20、保護者の画面 (4-2) 項目19と同じ） */}
            {message.handout_type && <Tag label={HANDOUT_TYPE[message.handout_type] ?? 'その他'} />}
            <Link className="shared-card" to="/staff/handouts">園からの配布物を開く</Link>
          </>
        )}
      </div>
      {/*
        リアクションは編集の影響を受けない（基本設計書「メッセージの編集」(4-6)）。
        付いているものだけを並べる。付けるためのボタンは、操作の一覧の中に置く
      */}
      <Reactions reactions={message.reactions ?? []} onToggle={onReact} showAdd={false} />
      {/* 「確認しました」を付けたあとの印。押した職員の名字を添える（保護者の画面には添えない） */}
      {message.confirmed_at && !editing && <ConfirmedLabel at={message.confirmed_at} staffName={message.confirmed_staff_name} />}
      {/*
        既読は自分の発言にだけ出す。保護者が参加するチャンネルでは、保護者の既読だけを数える
        （要件定義書「チャットツール」(4-3)「既読確認」。server/api_chat.go の readCountRoles。GitHub Issue #171）
      */}
      {/*
        保護者が参加するチャンネルでは、職員が送ったメッセージに「保護者の既読 n／m 名」を、そのチャンネルの職員全員に出す
        （送った本人に限らない。職員の既読は数えない。図/画面詳細図「チャット画面（職員）」(4-1) 項目4、基本設計書「既読確認」(4-7)）。
        職員だけのチャンネルでは、自分が送ったメッセージに職員の既読の人数を添える。
        押すと「まだ読んでいない家庭」を開く（項目22。詳細設計書「チャット画面（職員・保護者）」(2-9 (3))）
      */}
      {!editing && message.guardian_total !== undefined && (
        <div className="read" title="そのメッセージを読める保護者のうち、開いた人数">
          <button type="button" className="read-button" onClick={onShowUnread}>
            保護者の既読 {message.guardian_read_count ?? 0}／{message.guardian_total} 名
          </button>
        </div>
      )}
      {mine && !editing && message.guardian_total === undefined && (
        <div className="read" title={showRole ? '保護者のうち、読んだ人数' : undefined}>既読 {readCount}</div>
      )}

      {menuOpen && !editing && (
        <div className={`msg-menu-wrap${at ? ' at-cursor' : ''}`}
          style={at ? { left: at.x, top: at.y } : above ? { bottom: '100%' } : { top: '100%' }}>
          <div ref={menuRef} id={`message-actions-${message.chat_message_id}`} className="msg-menu"
            role="group" aria-label="メッセージの操作">
            <div className="msg-menu-row">
              {Object.entries(REACTION).map(([type, def]) => (
                <button key={type} type="button" className="reaction pick"
                  aria-label={def.label} title={def.label}
                  onClick={() => { onReact(type); closeMenu(); }}>
                  <span aria-hidden="true">{def.emoji}</span>
                </button>
              ))}
            </div>
            <div className="msg-menu-row">
              {/*
                編集は送信者本人。園チャットに限り管理者同士でもできる。取消は自分の発言だけ（画面詳細図 4-1 No.14・15）。
                管理者には、他者の発言の「削除」を出す。誤送信への対応で、管理者がチャット画面から削除する
                （基本設計書「誤送信への対応」(4-6)、要件定義書「チャットツール」(4-3)「メッセージの削除｜他者が送信した
                メッセージを削除する｜管理者」。GitHub Issue #171）。どちらも確かめてから行う
              */}
              {canConfirm && !readOnly && (
                <button type="button" className="btn-sm"
                  onClick={() => { closeMenu(); onConfirm(); }}>確認しました</button>
              )}
              {canEdit && (
                <button type="button" className="btn-sm"
                  onClick={() => { setDraft(message.body); setEditing(true); onMenu(false); }}>編集</button>
              )}
              {mine && (
                <button type="button" className="btn-sm"
                  onClick={() => { closeMenu(); onRetract(); }}>取消</button>
              )}
              {canDelete && (
                <button type="button" className="btn-sm"
                  onClick={() => { closeMenu(); onRetract(); }}>削除</button>
              )}
              <button type="button" className="btn-sm btn-quiet" onClick={closeMenu}>
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 注意の窓は吹き出しの外に置く。吹き出しの右クリック・長押しの扱いに、窓の中の操作を拾わせないため */}
      {editCheck && (
        <NameCheckDialog names={editCheck.names} matches={editCheck.matches} text={editCheck.text} busy={saving}
          onFix={() => { setEditCheck(null); editor.current?.focus(); }} onSend={() => { const names = editCheck.names; setEditCheck(null); save(names); }} />
      )}
    </div>
  );
}
