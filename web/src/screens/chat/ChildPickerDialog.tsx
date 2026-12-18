/*
 * どの子のチャットで聞くかを選ぶ（保護者の「この連絡について園にたずねる」。きょうだいがいるとき）
 * 典拠：詳細設計書「チャット画面（職員・保護者）」(2-9 (1)・(7))、同「本書で決めたこと」(10) D-36、
 *      基本設計書「園にたずねる（閲覧のみの場から）」(4-7)「どの子のチャットで聞くかを園児名で選ばせる」
 *
 * 園児名のボタンを並べる。選ぶと、その子の個人チャットへ移る。【仮置き】窓の題の文言は詳細設計書の表のとおり、ほかは仮置き（web/仮置き値.md）
 */
import { Modal } from '../../components/ui';
import { CloseIcon } from '../../components/icons';
import type { AskRoom } from '../../api/shapes';

export default function ChildPickerDialog({ rooms, onPick, onClose }: {
  rooms: AskRoom[];
  onPick: (room: AskRoom) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="どのお子さまのことでたずねますか" onClose={onClose}
      footer={<button type="button" onClick={onClose}><CloseIcon />やめる</button>}>
      <div className="child-picker" role="group" aria-label="お子さま">
        {rooms.map((r) => (
          <button key={r.chat_room_id} type="button" className="btn-primary child-picker-button" onClick={() => onPick(r)}>{r.child_name}</button>
        ))}
      </div>
    </Modal>
  );
}
