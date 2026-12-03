/*
 * 設定画面の「定型文・雛形」の区画（定型文の側）
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (3))・「定型文」(4-10 (4))、決めたこと D-43。GitHub Issue #302
 *
 * 定型文は使う場所（園から・活動のひとこと・クラスのようす・日誌）の見出しに分けて並べる。
 * 足す・直すは入力のダイアログの「保存する」が確かめを兼ね、別の確認を出さない。消すときだけ確かめる。
 * 並べ替えは行の「上へ」「下へ」（長押しやドラッグだけにしない。詳細設計書 (2-0 (4))）。
 * 1件ずつ保存する。ほかの管理者が先に変えていたら（409）、その文を出して一覧を読み直す。
 */
import { useState } from 'react';
import { api } from '../../../api/client';
import type { Phrase } from '../../../api/shapes';
import { useSession } from '../../../session';
import { useAsync } from '../../../hooks';
import { ErrorBox, Loading, Modal } from '../../../components/ui';
import { ConfirmDialog, notify } from '../../../components/feedback';
import { AddIcon, CloseIcon, DeleteIcon, EditIcon, SaveIcon } from '../../../components/icons';

const SCOPES: { scope: Phrase['phrase_scope']; label: string }[] = [
  { scope: '1', label: '園から' },
  { scope: '2', label: '活動のひとこと' },
  { scope: '3', label: 'クラスのようす' },
  { scope: '4', label: '日誌' },
];
const PHRASE_MAX = 100;

/** 文言（詳細設計書「設定画面（管理者）」(2-14 (3))・「本書で足す文言」(4-1 (6))） */
export const PHRASE_TEXT = {
  hint: '健康や発達の評価の言葉（「元気に」「順調に」など）は入れないでください。',
  deleteConfirm: 'この定型文を消しますか。候補に出なくなります。これまでに入れた文は変わりません。',
} as const;

export default function PhraseSettings() {
  return (
    <section className="card settings-section" aria-labelledby="settings-phrases-title">
      <h2 id="settings-phrases-title">定型文</h2>
      <p className="muted">{PHRASE_TEXT.hint}</p>
      {SCOPES.map((s) => <PhraseScope key={s.scope} scope={s.scope} label={s.label} />)}
    </section>
  );
}

function PhraseScope({ scope, label }: { scope: Phrase['phrase_scope']; label: string }) {
  const { user } = useSession();
  const list = useAsync(() => api.contactPhrases(user!, scope), [scope]);
  const [editing, setEditing] = useState<Phrase | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Phrase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 保存に失敗したら文を出して読み直す（ほかの管理者が先に変えていたときも、いまの一覧に戻す） */
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null);
    try {
      await action();
      notify(done);
      list.reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      list.reload();
      return false;
    } finally { setBusy(false); }
  };

  const move = (index: number, delta: number) => {
    const rows = list.data ?? [];
    const ids = rows.map((p) => p.phrase_id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    void run(() => api.orderPhrases(user!, scope, ids), '並びを保存しました。');
  };

  const rows = list.data ?? [];
  return (
    <div className="settings-phrase-scope">
      <h3>{label}</h3>
      {error && <p className="weak" role="alert">{error}</p>}
      {list.error ? <ErrorBox text={list.error} /> : !list.data ? <Loading /> : (
        rows.length === 0 ? <p className="muted">まだありません。</p> : (
          <ol className="settings-phrase-list">
            {rows.map((p, i) => (
              <li key={p.phrase_id}>
                <span className="settings-phrase-body">{p.body}</span>
                <span className="settings-phrase-actions">
                  <button type="button" className="btn-sm btn-tonal" disabled={busy || i === 0}
                    aria-label={`「${p.body}」を上へ`} onClick={() => move(i, -1)}>上へ</button>
                  <button type="button" className="btn-sm btn-tonal" disabled={busy || i === rows.length - 1}
                    aria-label={`「${p.body}」を下へ`} onClick={() => move(i, 1)}>下へ</button>
                  <button type="button" className="btn-sm btn-tonal" disabled={busy}
                    aria-label={`「${p.body}」を直す`} onClick={() => { setError(null); setEditing(p); }}><EditIcon />直す</button>
                  <button type="button" className="btn-sm btn-tonal" disabled={busy}
                    aria-label={`「${p.body}」を消す`} onClick={() => { setError(null); setDeleting(p); }}><DeleteIcon />消す</button>
                </span>
              </li>
            ))}
          </ol>
        )
      )}
      <button type="button" className="btn-sm" disabled={busy || !list.data} onClick={() => { setError(null); setEditing('new'); }}>
        <AddIcon />定型文を足す
      </button>

      {editing && (
        <PhraseDialog label={label} initial={editing === 'new' ? '' : editing.body} busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async (body) => {
            const target = editing;
            const saved = await run(() => api.savePhrase(user!, target === 'new'
              ? { phrase_scope: scope, body }
              : { phrase_id: target.phrase_id, phrase_scope: scope, body, updated_at: target.updated_at }), '保存しました。');
            if (saved) setEditing(null);
          }} />
      )}
      {deleting && (
        <ConfirmDialog title="定型文を消す" confirmLabel="消す" confirmIcon={<DeleteIcon />} danger busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            void run(() => api.deletePhrase(user!, target.phrase_id), '消しました。').then(() => setDeleting(null));
          }}>
          <p>{PHRASE_TEXT.deleteConfirm}</p>
          <p className="muted">「{deleting.body}」</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** 定型文を足す・直すダイアログ。「保存する」が確かめを兼ねる（決めたこと D-43） */
function PhraseDialog({ label, initial, busy, onSave, onCancel }: {
  label: string; initial: string; busy: boolean; onSave: (body: string) => void; onCancel: () => void;
}) {
  const [body, setBody] = useState(initial);
  // 前後の空白を除いて、符号位置で数える（server/api_settings_phrases.go と同じ）
  const left = PHRASE_MAX - [...body.trim()].length;
  return (
    <Modal title={initial ? `定型文を直す（${label}）` : `定型文を足す（${label}）`} onClose={onCancel}
      footer={<>
        <button type="button" onClick={onCancel} disabled={busy}><CloseIcon />やめる</button>
        <button type="button" className="btn-primary" disabled={busy || !body.trim() || left < 0}
          onClick={() => onSave(body)}><SaveIcon />保存する</button>
      </>}>
      <label className="settings-field">
        <span>文</span>
        <input type="text" value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <p className="muted">{left < 0 ? `定型文は${PHRASE_MAX}文字以内で入力してください。` : `残り ${left} 文字`}</p>
      <p className="muted">{PHRASE_TEXT.hint}</p>
    </Modal>
  );
}
