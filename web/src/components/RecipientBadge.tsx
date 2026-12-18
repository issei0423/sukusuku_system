/*
 * 宛先を大きく示す（段2を送る画面の「送る」のすぐ上。職員の画面だけ）
 * 典拠：詳細設計書「共通の部品」(2-0 (1)) の RecipientBadge、図/画面詳細図「宛先の表示」(1-3 (1))、
 *      基本設計書「送る時点の守り」(4-2) の 1
 *
 * 園児1人あて：園児名とクラスを大きく、顔写真（無ければ名前の1文字目の丸）、届く保護者の続柄（「父・祖母に届きます」）。
 * 保護者がまだ登録していない園児は「まだ保護者が登録していません（登録すると読めます）」。
 * クラスあて（クラスグループ）・園全体あて（園チャット）：「さくら組の4家庭に届きます」「園全体の4家庭に届きます」。
 * 家庭の数は、有効な紐づけの保護者が1人以上いる在籍園児の数（決めたこと D-27。職員のチャット画面は GET /api/chat/rooms の recipient）。
 * この表示が確認を兼ねる（別の確認のダイアログは挟まない）。
 */
import type { ChatRecipient, ContactRecipient } from '../api/shapes';
import { TEXT } from '../messages';
import ChildAvatar from './ChildAvatar';

export default function RecipientBadge({ recipient, className }: { recipient: ContactRecipient | ChatRecipient; className?: string | null }) {
  if ('kind' in recipient && recipient.kind !== 'child') {
    const target = recipient.kind === 'class' ? recipient.class_name : '園全体';
    return (
      <div className="recipient-badge" role="note" aria-label="宛先">
        <span className="recipient-label">宛先</span>
        <strong className="recipient-name">{`${target}の${recipient.family_count}家庭に届きます`}</strong>
      </div>
    );
  }
  const unregistered = recipient.relationships.length === 0;
  return (
    <div className={`recipient-badge${unregistered ? ' is-unregistered' : ''}`} role="note" aria-label="宛先">
      <span className="recipient-label">宛先</span>
      <ChildAvatar name={recipient.child_name} />
      <strong className="recipient-name">{recipient.child_name}{className ? `（${className}）` : ''}</strong>
      <span className="recipient-to">
        {unregistered ? TEXT.recipientUnregistered : `${[...new Set(recipient.relationships)].join('・')}に届きます`}
      </span>
    </div>
  );
}
