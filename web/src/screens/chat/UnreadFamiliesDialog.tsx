/*
 * まだ読んでいない家庭（職員の画面の「保護者の既読 n／m 名」を押すと開く）
 * 典拠：基本設計書「既読確認」(4-7)、詳細設計書「チャット画面（職員・保護者）」(2-9 (3))・「チャット」(4-14 (6))、
 *      図/画面詳細図「チャット画面（職員）」(4-1) 項目22、要件定義書「緊急連絡先の保持」(4-1-1)・「緊急連絡の扱い」(4-4)
 *
 * その園児に紐づく保護者の誰も読んでいない家庭を、園児名・クラス・保護者の氏名・続柄・連絡先（連絡順）で並べる。
 * 連絡先は押すと電話をかけられるリンク。一般には自クラスの園児の家庭だけが返り、ほかのクラスの家庭があれば案内を添える。
 * 再送・催促・通知の操作は置かない（電話するかどうかは職員が決める）。開いたときの中身を出し、「読み直す」で取り直す。
 * 【仮置き】窓の中の並べ方・「読み直す」のボタン（web/仮置き値.md「まだ読んでいない家庭の窓」）
 */
import { api } from '../../api/client';
import { useSession } from '../../session';
import { useAsync } from '../../hooks';
import { Modal, Loading, ErrorBox } from '../../components/ui';
import { CloseIcon, RefreshIcon } from '../../components/icons';
import { MSG } from '../../messages';
import type { UnreadGuardian } from '../../api/shapes';

/** 電話をかけるリンクの宛先（数字・＋・ハイフン以外は除く） */
function telHref(n: string): string {
  return `tel:${n.replace(/[^\d+-]/g, '')}`;
}

function Phone({ label, number }: { label: string; number: string | null }) {
  if (!number) return null;
  return <span className="unread-phone">{label}：<a href={telHref(number)}>{number}</a></span>;
}

function GuardianLine({ g }: { g: UnreadGuardian }) {
  return (
    <li>
      <span className="unread-guardian-name">{g.guardian_name}</span>
      {g.relationship && <span className="muted">（{g.relationship}）</span>}
      {' '}
      <Phone label="連絡先1" number={g.phone_number1} />
      {' '}
      <Phone label="連絡先2" number={g.phone_number2} />
    </li>
  );
}

export default function UnreadFamiliesDialog({ messageId, onClose }: { messageId: number; onClose: () => void }) {
  const { user } = useSession();
  const result = useAsync(() => api.unreadFamilies(user!, messageId), [messageId]);
  const data = result.data;
  const title = data ? `まだ読んでいない家庭（${data.unread_count} 家庭）` : 'まだ読んでいない家庭';
  return (
    <Modal title={title} onClose={onClose}
      footer={<>
        <button type="button" onClick={() => result.refresh()}><RefreshIcon />読み直す</button>
        <button type="button" onClick={onClose}><CloseIcon />閉じる</button>
      </>}>
      {result.loading && !data && <Loading />}
      {result.error && <ErrorBox text={result.error} />}
      {data && (
        <div className="unread-families">
          {data.families.length === 0
            ? <p>{MSG.unreadFamiliesNone}</p>
            : (
              <ul className="unread-family-list">
                {data.families.map((f) => (
                  <li key={f.child_id} className="unread-family">
                    <strong>{f.child_name}</strong>
                    {f.class_name && <span className="muted">　{f.class_name}</span>}
                    <ul className="unread-guardians">
                      {f.guardians.map((g) => <GuardianLine key={`${g.contact_order}-${g.guardian_name}`} g={g} />)}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          {data.other_class && <p className="muted">{MSG.unreadFamiliesOtherClass}</p>}
        </div>
      )}
    </Modal>
  );
}
