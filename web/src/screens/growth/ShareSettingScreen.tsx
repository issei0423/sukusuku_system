/*
 * 共有範囲設定画面（管理者）
 * 典拠：基本設計書.md「画面の一覧」(3-2)「項目ごとの保護者への共有可否の設定」
 *      要件定義書「発達チェック」(4-5)「保護者への共有範囲は項目単位の粒度でフラグ管理」
 *      図/画面詳細図「共有範囲設定画面（管理者）」(6-5) 項目2・8（先頭に身体測定の行。設定 growth.share_physical）
 *      同 項目7（注意書き）・項目9（届くものの説明）
 *      詳細設計書「身体測定・共有範囲の経路」(4-12 (4))・「本書で足す文言」(4-1 (6))「共有範囲の身体測定の行を切り替える確認」
 *
 * 共有しない設定にした項目は、保護者へ渡す記録から落ちる。
 * 記録そのものは園内に残る（共有の可否と、記録の有無は別）。
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api } from '../../api/client';
import { Loading, ErrorBox, Empty, Alert } from '../../components/ui';
import { ConfirmDialog, notify } from '../../components/feedback';
import { BackIcon } from '../../components/icons';

export default function ShareSettingScreen() {
  const { user } = useSession();
  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { data, error: loadError, loading } = useAsync(() => api.shareSettings(user!), [tick]);

  // 保護者へ見せる範囲を変える操作である。触れただけで変わらないよう、保存の前に確かめる
  // （基本設計書「画面の洗い出しの考え方」(3-1)：設定変更は保存前の確認ダイアログ。GitHub Issue #107）
  // itemId が null のものは、身体測定の行（発達チェックの項目ではなく、設定 growth.share_physical を変える）
  const [pending, setPending] = useState<{ itemId: number | null; name: string; shareable: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    if (!pending) return;
    setError(null); setBusy(true);
    try {
      if (pending.itemId === null) await api.setSharePhysical(user!, pending.shareable);
      else await api.setShareable(user!, pending.itemId, pending.shareable);
      notify(`「${pending.name}」を、保護者へ${pending.shareable ? '共有する' : '共有しない'}設定にしました`);
      setTick((n) => n + 1);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); setPending(null); }
  };

  // 区分ごとにまとめる
  const groups = new Map<string, NonNullable<typeof data>['items']>();
  data?.items.forEach((r) => {
    const list = groups.get(r.categoryName) ?? [];
    list.push(r);
    groups.set(r.categoryName, list);
  });

  // 共有しない行の数。身体測定の行も 1 行として数える
  const hidden = data ? data.items.filter((r) => !r.isShareable).length + (data.share_physical ? 0 : 1) : 0;

  return (
    <div className="care-page" style={{ maxWidth: 820 }}>
      <div className="page-head">
        <Link className="btn btn-quiet btn-sm" to="/staff/growth"><BackIcon />発達チェック一覧へ</Link>
        <h1>共有範囲の設定</h1>
        <div className="spacer" />
        <span className="muted">共有しない項目：{hidden} 件</span>
      </div>

      {error && <div style={{ marginBottom: 16 }}><Alert>{error}</Alert></div>}

      <section className="note">
        <div className="muted">
          チェックを外した項目は、保護者へ渡す記録に含めません。園内の記録としては残ります。
          <br />
          受け取り方に配慮が要る項目（自我の芽生え、かんしゃくなど）を落とす想定です。
          共有の可否は、その項目の重要性の評価ではありません。
          <br />
          保護者が成長の記録を開いた時点の設定で、見せるかどうかを決めます。「共有しない」に戻すと、すでに届いた分も、保護者が次に開いたときから出なくなります。
          記録の側に共有の可否を書き写さないので、渡したあとに取り消して回ることはしません。
          <br />
          {/* 届くものの説明（図/画面詳細図 6-5 項目9）。文は設計のとおり */}
          共有する項目でも、保護者に届くのは『確認できた』だけです。『一部』『未確認』と所見は園内に留まります。
        </div>
      </section>

      {loading && <Loading />}
      {loadError && <ErrorBox text={loadError} />}
      {data?.items.length === 0 && <Empty text="チェック項目がマスタに登録されていません。" />}

      {/* 先頭に身体測定の行（図/画面詳細図 6-5 項目2・8）。値は項目の表でなく設定に持つ */}
      {data && (
        <section className="card">
          <h2>身体測定</h2>
          <table className="list">
            <thead><tr><th scope="col" style={{ width: 120 }}>領域</th><th scope="col">項目</th><th scope="col" style={{ width: 160 }}>保護者へ共有</th></tr></thead>
            <tbody>
              <tr>
                <td className="nowrap">身体測定</td>
                <td>身長・体重の値とグラフ</td>
                <td>
                  <label>
                    <input type="checkbox" checked={data.share_physical}
                      onChange={(e) => setPending({ itemId: null, name: '身体測定', shareable: e.target.checked })} />
                    {data.share_physical ? '共有する' : '共有しない'}
                  </label>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {Array.from(groups.entries()).map(([categoryName, rows]) => (
        <section className="card" key={categoryName}>
          <h2>{categoryName}</h2>
          <table className="list">
            <thead><tr><th scope="col" style={{ width: 120 }}>領域</th><th scope="col">項目</th><th scope="col" style={{ width: 160 }}>保護者へ共有</th></tr></thead>
            <tbody>
              {rows!.map((r) => (
                <tr key={r.item.development_item_id}>
                  <td className="nowrap">{r.item.domain}</td>
                  <td>{r.item.item_name}</td>
                  <td>
                    <label>
                      <input type="checkbox" checked={r.isShareable}
                        onChange={(e) => setPending({
                          itemId: r.item.development_item_id, name: r.item.item_name, shareable: e.target.checked,
                        })} />
                      {r.isShareable ? '共有する' : '共有しない'}
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      {pending && (
        <ConfirmDialog title="共有範囲の変更" busy={busy}
          confirmLabel={pending.shareable ? '共有する設定にする' : '共有しない設定にする'}
          onConfirm={apply} onCancel={() => setPending(null)}>
          <p>「{pending.name}」を、保護者へ<strong>{pending.shareable ? '共有する' : '共有しない'}</strong>設定にします。</p>
          <p className="muted">
            {pending.itemId === null
              // 身体測定の行の確認の文（詳細設計書「本書で足す文言」(4-1 (6))）
              ? (pending.shareable
                ? '保護者が次に開いたときから見えるようになります。切り替えますか。'
                : '共有しないにすると、保護者が次に開いたときから、すでに届いた分も含めて見えなくなります。切り替えますか。')
              : (pending.shareable
                ? 'この項目の記録が、保護者へ渡す記録に含まれるようになります。'
                : 'この項目の記録は、保護者へ渡す記録に含まれなくなります。園内の記録としては残ります。')}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
