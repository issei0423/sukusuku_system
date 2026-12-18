/*
 * 保護者ホーム
 * 典拠：基本設計書.md「画面の一覧」(3-2)「自児の情報とチャットへの導線」、
 *      詳細設計書「保護者ホーム（「きょう」）」(2-5)、基本設計書「保護者ホームの『きょう』」(3-5)
 *
 * 紐づく園児（有効・猶予中）ごとの「きょう」の区画（日付・園児名・連絡帳の要約と未読。contact/TodayCard.tsx）を、
 * 上の子（年上）から縦に並べて同時に見せる。きょうだいを切り替える操作は置かない（図/画面詳細図「保護者ホーム」(2-7) 項目1、
 * 基本設計書「画面体系図」(3-3)。切り替え式だと、いま誰の情報を見ているのかを取り違える）。
 * 下のタブの「連絡帳」「成長」の行き先は、いま見ているお子さま（連絡帳・成長の記録を開いた子。まだなら上の子。layouts/GuardianLayout.tsx）。
 * 「ねた」「おきた」などは、園が記録した時点で知らせ（contact）を受けて読み直す。
 * 日誌は園内の記録で、保護者へ共有しない。以前の「共有された記録」（日誌へのリンク）の区画は外した
 * （詳細設計書「日誌の画面（作り直し）」(2-13 (1))）。保護者へは連絡帳の「きょう」で届ける。
 *
 * 連絡帳・成長の記録への入口の行は置かず、画面の下のタブから行く（layouts/GuardianLayout.tsx）。
 * 個人チャットの入口（〇〇の園とのやりとり）は園児の区画の中に、「チャット・お知らせ」（未読の合計）と「園からの配布物を見る」は
 * 区画の下に置く（詳細設計書「保護者ホーム（「きょう」）」(2-5 (2))、図/画面詳細図「保護者ホーム」(2-7) 項目10・13・17）。
 * 2026-11-26 に、入口の行ごと外していた（仮置きの判断）のを、設計どおりに戻した（Issue #454）。
 * 園からの配布物は、チャットツールの一部なので（要件定義書「チャットツール」(4-4)）、職員がチャット画面から配布物を開くのと同じく、
 * チャット・お知らせの区画から開く。
 *
 * 【仮置き】見た目は紙の連絡帳に寄せ、箱で囲まず罫線で区切る。上の小さい見出し（「保護者ページ」「お子さま」など）と
 * 「こんにちは」の前置きは置かない（web/仮置き値.md「保護者の画面の見た目」）。
 */
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAsync, AUTO_REFRESH_MS } from '../../hooks';
import { onLive } from '../../live';
import { useSession } from '../../session';
import { api } from '../../api/client';
import { Loading, ErrorBox, Empty, Alert } from '../../components/ui';
import { ACCOUNT_CHANGED_TEXT } from '../../messages';
import { formatAge, today } from '../../api/util';
import TodayCard from '../contact/TodayCard';
import { ForwardIcon } from '../../components/icons';
import { useGuardianChild } from '../../guardianChild';
import type { GuardianHomeRow } from '../../api/shapes';

export default function GuardianHome() {
  const { user } = useSession();
  const { reportContactNew } = useGuardianChild();
  const accountChanged = (useLocation().state as { accountChanged?: boolean } | null)?.accountChanged === true;
  /*
   * 開いたままでも、連絡帳（家庭からの確認・ねた・おきた・きょうのようす）・チャットの未読・発達と身体測定が
   * すぐに表れるよう、知らせ（live.ts）を受けて読み直す（詳細設計書「画面ごとの読み直し」(6-5)）。
   * 午睡（nap）・日誌（diary）の知らせは保護者へ届かない（詳細設計書「PR #196 からの変更」(6-1)）
   */
  const { data, error, loading } = useAsync(() => api.guardianHome(user!), [user?.account_id],
    { refreshMs: AUTO_REFRESH_MS, live: onLive('contact', 'chat', 'development', 'physical') });

  /*
   * 画面を開いたとき（表示した最初と、タブを前に出したとき）に、表示している園児ごとに、今日のページを開いた時刻を残す
   * （図/画面詳細図「保護者ホーム」(2-7) の「この区画を表示したときに、…開いた時刻を書き換える」）。
   * 知らせを受けた読み直しでは残さない（決めたこと D-23）。開く前からの新しいものの数を持っておき、
   * 開いている間に届いたものと足して「新しく n 件」に出す。あとから足したお子さまは、その区画が出たときに残す
   */
  const before = useRef<Record<string, number>>({});
  /** 開いた時刻を残したときに出していた応答（園児ごと）。これより後の応答は、残したあとに届いたものだけを数える */
  const markedData = useRef<Record<string, unknown>>({});
  const latestData = useRef(data);
  latestData.current = data;
  const newCount = (shown: unknown, childId: string, current: number) => {
    const base = before.current[childId];
    if (base === undefined) return current;
    return shown === markedData.current[childId] ? base : base + current;
  };
  // 園児ごとの「新しく n 件」を、下のタブの「連絡帳」に字で添えるため、レイアウトへ知らせる
  const counts = (data ?? []).map((x) => [x.child.child_id, newCount(data, x.child.child_id, x.today.unread_contact)] as const);
  const countsKey = counts.map(([id, n]) => `${id}:${n}`).join('|');
  useEffect(() => {
    for (const [id, n] of counts) reportContactNew(id, n);
    // 数が変わったときだけ知らせる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countsKey, reportContactNew]);
  const childKey = (data ?? []).map((x) => x.child.child_id).join('|');
  useEffect(() => {
    if (!user || !data || !childKey) return;
    // 区画がまだ開いた印を持たない園児（最初・あとから足した園児）だけを残す。force のときは全員
    const mark = (force: boolean) => {
      const shown = latestData.current;
      if (!shown) return;
      for (const h of shown) {
        const id = h.child.child_id;
        if (!force && before.current[id] !== undefined) continue;
        before.current[id] = newCount(shown, id, h.today.unread_contact);
        void api.markContactRead(user, id, today()).catch(() => undefined);
        markedData.current[id] = shown;
      }
    };
    mark(false);
    const onVisible = () => { if (document.visibilityState === 'visible') mark(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // 園児の顔ぶれが変わったときだけ付け直す（読み直しのたびに付け直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.account_id, childKey]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox text={error} />;
  if (!data) return null;

  if (data.length === 0) {
    return <Empty text="お子さまの紐づけがありません。園へお問い合わせください。" />;
  }

  // 園児ごとの区画。2人以上は、年上の子から縦に並べる（サーバが年上の子から返す。server/contact_scope.go の guardianContactChildren）
  const card = (h: GuardianHomeRow, place: 'only' | 'first' | 'next') => (
    <TodayCard key={h.child.child_id} today={h.today} ageText={formatAge(h.child.birth_date, today())} place={place} />
  );

  return (
    <div className="guardian-home">
      {/* 別のタブで別のアカウントにログインし直されたため、このタブも切り替えたとき（App.tsx） */}
      {accountChanged && <Alert soft>{ACCOUNT_CHANGED_TEXT}</Alert>}
      {/* 園児ごとの「きょう」（詳細設計書 (2-5)）。連絡帳・成長の記録へは画面の下のタブから。個人チャットの入口は区画の中（TodayCard） */}
      {data.length === 1
        ? card(data[0], 'only')
        : <div className="guardian-home-children">{data.map((h, i) => card(h, i === 0 ? 'first' : 'next'))}</div>}

      {/*
        チャット・お知らせの区画（図/画面詳細図「保護者ホーム」(2-7) 項目13・17）。参照できる全チャンネルの未読の合計を1つ出し、
        チャンネル一覧へ移る。園からの配布物は、チャットツールの一部なのでこの区画に置く（詳細設計書 (2-5 (2))）。
        何の数かは字で書く（「未読 n」）。未読の合計は、どの園児の行にも同じ値が入っている（server/api_dashboard.go の保護者ホーム）
      */}
      <section className="guardian-chat-entry" aria-labelledby="guardian-chat-entry-heading">
        <div className="guardian-chat-entry-head">
          <h2 id="guardian-chat-entry-heading">チャット・お知らせ</h2>
          {data[0].unread > 0 && <span className="guardian-link-note">未読 {data[0].unread}</span>}
        </div>
        <Link className="guardian-panel-link" to="/guardian/chat" aria-label="チャット・お知らせを開く">
          <span>開く</span><ForwardIcon />
        </Link>
        {/* 園だより・献立表など、あとから見返すもの */}
        <Link className="guardian-panel-link" to="/guardian/handouts">
          <span>園からの配布物を見る</span><ForwardIcon />
        </Link>
      </section>

      {/* 緊急の連絡は電話で行う。通知の到達性には限界がある（利用規約 第4条） */}
      <p className="guardian-contact-note">
        急なご連絡は、チャットではなくお電話でお願いします。
        チャットの通知は、端末の設定や通信の状況により届かない場合があります。
      </p>
    </div>
  );
}
