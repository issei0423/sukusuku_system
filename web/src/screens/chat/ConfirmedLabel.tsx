/*
 * 「園が確認しました（9:10）」。保護者のメッセージに職員が「確認しました」を付けたあと、メッセージの下に出す。
 * 職員の画面では「（9:10 宮城）」と、押した職員の名字を添える。保護者の画面には職員の名前を出さない
 * （詳細設計書「チャット画面（職員・保護者）」(2-9 (2)・(6))、基本設計書「確認しました」(4-7)。GitHub Issue #454）。
 * 取り消したメッセージには出さない（呼ぶ側が取り消したメッセージでは描かない）。
 */
import { formatHM } from '../../api/util';

/** 押した職員の名字（姓と名の間の空白の前）。空白が無ければ全部 */
const family = (name: string) => name.split(/[\s\u3000]/)[0];

export default function ConfirmedLabel({ at, staffName }: {
  /** 確認した時刻（confirmed_at） */
  at: string;
  /** 押した職員の名前。職員の画面でだけ渡す */
  staffName?: string;
}) {
  return (
    <div className="read confirmed">
      園が確認しました（{formatHM(at)}{staffName ? ` ${family(staffName)}` : ''}）
    </div>
  );
}
