/*
 * 保護者ホームの「きょう」（園児1人の区画）
 * 典拠：詳細設計書「保護者ホーム（「きょう」）」(2-5)、基本設計書「保護者ホームの『きょう』」(3-5)、図/画面詳細図「保護者ホーム」(2-7)
 *
 * きょうだいがいるときは、保護者ホームが区画を上の子から縦に並べて同時に見せる（切り替えは置かない。図/画面詳細図「保護者ホーム」(2-7) 項目1）。
 * 日付の見出し（h1）は画面に1つだけにするため、先頭の区画だけが h1 にし、ほかは同じ見た目の段落にする。
 * 「家庭からを書く」を下に止めるのは園児1人のときだけ（並べた区画ごとに止めると、どの子のボタンか取り違える）。2人以上は各区画の末尾に置く。
 *
 * 上から：日付と園児名（顔写真は出さない）→ きょうのようす（時刻の順の並び）→ 園から → 家庭から → 〇〇の園とのやりとり →
 * 下に固定した「家庭からを書く」。入口の行は、その園児の個人チャット（〇〇の園とのやりとり）だけを置く。連絡帳・成長の記録の行は置かず、
 * 画面の下のタブから行く（layouts/GuardianLayout.tsx。web/仮置き値.md「保護者ホームの並び」）。
 * 午睡の確認の回数や間隔・既読の状態・判定の言葉は出さない。
 *
 * 【仮置き】見た目は紙の連絡帳に寄せた（web/仮置き値.md「保護者の画面の見た目」）。きょうのようすは、
 * 午睡の行（その日のいちばん新しい組）と新しい3件を、時刻の順に並べる。設計は「午睡を先頭に」としていたが、
 * 時刻の順に並べるほうが、1日の流れとして読める（午睡の行の内容と、新しい3件の選び方は変えていない）。
 * 時刻のある項目だけで並べ、時刻の無い項目（園から・家庭から）は並べない。
 */
import { Link } from 'react-router-dom';
import type { GuardianToday } from '../../api/shapes';
import { formatHM, jstMs } from '../../api/util';
import { monthDay } from '../growth/growthText';
import { TEXT } from '../../messages';
import { dayLabel, latestSleepRow } from './contactText';
import ContactPhotoImage from './ContactPhotoImage';
import { EditIcon, ForwardIcon } from '../../components/icons';
import { useStickyInset } from '../../stickyInset';

interface Row { key: string; at: string; text: string; isNap: boolean; photoId: number | null }

export default function TodayCard({ today: t, ageText, place = 'only' }: {
  today: GuardianToday;
  /** 「2歳3か月」。園児名の下に、クラスと並べて出す */
  ageText: string;
  /** 園児が1人（only）か、2人以上の先頭（first）・2番目以降（next）か。first と only だけが日付を h1 にし、only だけが「家庭からを書く」を下に止める */
  place?: 'only' | 'first' | 'next';
}) {
  // 下に止めた「家庭からを書く」の高さを --guardian-cta-h として渡す。Tab で下へ進んだときに、フォーカスが止めたボタンの下に隠れないようにする
  // （WCAG 2.4.11、GitHub Issue #212。使う CSS は styles/guardian.css）
  const ctaRef = useStickyInset(':root', '--guardian-cta-h');
  const contactPath = `/guardian/contact/${encodeURIComponent(t.child_id)}`;
  const nap = latestSleepRow(t.nap, true);
  const rows: Row[] = [
    ...(nap && t.nap ? [{ key: 'nap', at: nap.at, text: nap.text, isNap: true, photoId: null }] : []),
    ...t.latest.map((item) => ({
      key: `${item.kind}-${item.recorded_at}-${item.text}`,
      at: item.recorded_at,
      text: item.kind === 'class_note' ? `クラスのようす：${item.text}` : item.text,
      isNap: false,
      photoId: item.contact_photo_id,
    })),
  ].sort((a, b) => jstMs(a.at) - jstMs(b.at));
  const writeHome = !t.home && t.can_write_home;
  return (
    <section className="contact-today-card" aria-label={`${t.child_name}さんのきょう`}>
      <header className="guardian-day-head">
        {/* 画面でいちばん目立たせるのは日付だけ。件数は区画の頭に出さず、下のタブの字（「新着 n」「未読 n」）で示す（見直し m7a-16） */}
        {place === 'next'
          ? <p className="guardian-date"><span>{dayLabel(t.contact_date)}</span></p>
          : <h1 className="guardian-date"><span>{dayLabel(t.contact_date)}</span></h1>}
        <div className="guardian-child-line">
          <h2>{t.child_name}<span className="guardian-san">さん</span></h2>
          <p>{t.class_name}<span aria-hidden="true">　</span>{ageText}</p>
        </div>
        {t.grace_ends_on && <p className="muted">{monthDay(t.grace_ends_on)}まで読むことができます</p>}
      </header>

      <div className="guardian-day-main">
        <div className="contact-today-block">
          <h3>きょうのようす</h3>
          {rows.length === 0 && <p className="empty">{TEXT.noRecordToday}</p>}
          {rows.length > 0 && (
            <ol className="contact-latest guardian-timeline">
              {rows.map((r) => (
                <li key={r.key} className={r.isNap ? 'contact-nap' : undefined}>
                  <time dateTime={r.at}>{formatHM(r.at)}</time>
                  <span className="guardian-time-text">
                    {r.text}
                    {/* 写真は 56px の小さな絵（詳細設計書「保護者ホーム」(2-5 (2))） */}
                    {r.photoId !== null && (
                      <span className="contact-latest-photo">
                        <ContactPhotoImage photoId={r.photoId} label={`${formatHM(r.at)} の写真`} size="thumb" />
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {/* 保護者ホームの「きょう」は、園の記録で書き換わっても読み上げへ伝えない（詳細設計書 (2-0) の (6)「読まないもの」、GitHub Issue #209） */}
          {nap && <p className="muted contact-nap-note">{TEXT.napAlwaysNote}</p>}
        </div>

        {t.facility && (
          <div className="contact-today-block">
            <h3>園から</h3>
            <p className="guardian-ruled">{t.facility.excerpt}</p>
            <Link to={contactPath}>続きを読む</Link>
          </div>
        )}

        <div className="contact-today-block">
          <h3>家庭から</h3>
          {t.home ? (
            <>
              <p>{formatHM(t.home.submitted_at)} 送りました</p>
              <p className={t.home.confirmed_at ? 'contact-confirmed' : 'contact-call'}>
                {t.home.confirmed_at ? `園が確認しました（${formatHM(t.home.confirmed_at)}）` : TEXT.callIfUrgent}
              </p>
            </>
          ) : (
            <p className="muted">{TEXT.noHomeYetOnGuardianHome}</p>
          )}
        </div>

        {/*
          入口の行（図/画面詳細図「保護者ホーム」(2-7) 項目10）。その園児の個人チャットを開いた状態でチャット画面へ行く。
          未読の数は、字で何の数かを添える（「未読 n」）。きょうだいは区画ごとに自分の子の行を持つ（取り違えを防ぐ）
        */}
        {t.personal_room_id !== null && (
          <div className="contact-today-links">
            <Link className="guardian-panel-link" to={`/guardian/chat?room=${t.personal_room_id}`}>
              <span>{t.child_name}の園とのやりとり{t.unread_chat > 0 && <>{' '}<span className="guardian-link-note">未読 {t.unread_chat}</span></>}</span>
              <ForwardIcon />
            </Link>
          </div>
        )}
      </div>

      {/* 朝にまず押すのはこれ。親指の届く下に止め、画面に塗りのボタンはこの1つだけにする（見直し 2026-10-31 の r2b-06） */}
      {writeHome && (
        <div className={place === 'only' ? 'guardian-cta' : 'guardian-cta-inline'} ref={place === 'only' ? ctaRef : undefined}>
          <Link className="btn btn-primary contact-wide-button" to={contactPath}><EditIcon />家庭からを書く</Link>
        </div>
      )}
    </section>
  );
}

