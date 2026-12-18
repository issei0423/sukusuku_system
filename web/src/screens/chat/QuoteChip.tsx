/*
 * 引用の表示（「園にたずねる」で付けた、元のお知らせ）
 * 典拠：詳細設計書「チャット画面（職員・保護者）」(2-9 (1)・(4)・(6)・(7))、図/画面詳細図「チャット画面（職員）」(4-1) 項目27・
 *      同「チャット画面（保護者）」(4-2) 項目18、基本設計書「園にたずねる（閲覧のみの場から）」(4-7)
 *
 * 入力欄の上（送る前。onRemove を渡す＝「引用を外す」を添える）と、メッセージの上（送ったあと）で使う。
 * 職員の画面では「〇〇（チャンネル名）のお知らせについて」を見出しにし、押すと元のチャンネルのそのメッセージへ移る（onOpen）。
 * 元が取り消されていれば本文の代わりに「取り消されたメッセージ」を出す。連絡帳の引用（「10月17日の連絡帳について」）は、同じ部品に足す。
 * 【仮置き】枠の形・置き方（設計は「メッセージの上」とするだけ。web/仮置き値.md「チャットの引用（QuoteChip）の見た目」）
 */
import { CloseIcon } from '../../components/icons';

/** 連絡帳の引用の表示（「10月17日の連絡帳について」。詳細設計書「チャット画面」(2-9 (4)・(7))）。date は YYYY-MM-DD */
export function contactQuoteText(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m}月${d}日の連絡帳について`;
}

/** 元のお知らせが取り消されているときの表示（基本設計書「園にたずねる（閲覧のみの場から）」(4-7)） */
export const QUOTE_RETRACTED_TEXT = '取り消されたメッセージ';

export default function QuoteChip({ label, text, onOpen, onRemove }: {
  /** 見出し（職員の画面の「〇〇のお知らせについて」）。保護者の画面は本文だけ */
  label?: string;
  /** 元のお知らせの冒頭（取り消されていれば「取り消されたメッセージ」）。読めないときは無し */
  text: string | null;
  /** 押すと元のチャンネルのそのメッセージへ移る（職員の画面。移れないときは渡さない） */
  onOpen?: () => void;
  /** 入力欄の上で、引用を外す */
  onRemove?: () => void;
}) {
  const body = (
    <>
      {label && <span className="quote-chip-label">{label}</span>}
      {text && <span className="quote-chip-text">{text}</span>}
    </>
  );
  return (
    <div className="quote-chip">
      {onOpen
        ? <button type="button" className="quote-chip-main" onClick={onOpen}>{body}</button>
        : <div className="quote-chip-main">{body}</div>}
      {onRemove && (
        <button type="button" className="btn-sm btn-quiet quote-chip-remove" onClick={onRemove}><CloseIcon />引用を外す</button>
      )}
    </div>
  );
}
