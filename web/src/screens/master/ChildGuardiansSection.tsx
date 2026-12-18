/*
 * 園児情報の入力・確認画面の「保護者と緊急連絡先」の区画（読み取りだけ）
 * 典拠：図/画面詳細図.md「園児情報入力画面／園児情報確認画面（管理者）」(7-2) 項目22、
 *      詳細設計書「保護者と連絡順（職員）」(4-16) (2)、要件定義書「緊急連絡先の保持」(4-1-1)
 *
 * 表示：紐づく保護者の氏名・続柄・連絡順・連絡先1・2・紐づけの状態（有効・猶予中・終了）。
 * 連絡順はここでは変えない。保護者アカウント管理画面 (7-8) で行う（保護者どうしで書き換え合わないため）。
 * 取り方は GET /api/children/{childID}/guardians（職員だけ。一般は自クラスの園児だけ）。
 */
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api } from '../../api/client';
import { Loading, ErrorBox, Tag } from '../../components/ui';
import { LINK_STATUS } from '../../api/codes';

export default function ChildGuardiansSection({ childId }: { childId: string }) {
  const { user } = useSession();
  const { data, error, loading } = useAsync(() => api.childGuardians(user!, childId), [childId]);

  return (
    <section className="card" aria-labelledby="child-guardians-heading">
      <h2 id="child-guardians-heading">保護者と緊急連絡先</h2>
      {loading && <Loading />}
      {error && <ErrorBox text={error} />}
      {data && data.length === 0 && <div className="muted">紐づく保護者はいません。</div>}
      {data && data.length > 0 && (
        <ul className="child-guardians">
          {data.map((g) => (
            <li key={g.guardian_id} className="row child-guardian">
              <strong>{g.guardian_name}</strong>
              <span>（{g.relationship || '―'}）</span>
              <span>連絡順 {g.contact_order}</span>
              <span>連絡先1 {g.phone_number1 || '―'}</span>
              <span>連絡先2 {g.phone_number2 || '―'}</span>
              <Tag label={LINK_STATUS[g.link_status]} className={g.link_status === '1' ? 'tag-plain' : 'tag-draft'} />
            </li>
          ))}
        </ul>
      )}
      <div className="muted">連絡順の変更は、保護者アカウント管理画面で行います。</div>
    </section>
  );
}
