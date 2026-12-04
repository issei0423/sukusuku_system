/*
 * 設定画面の「定型文・雛形」の区画（日誌の雛形の側）
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (3))・「日誌の雛形」(4-10 (5))。GitHub Issue #302
 *
 * 記録種別（個人日誌・クラス日誌・週案・月案・ヒヤリハット）ごとに並べる。足す・直すはダイアログ（雛形名 1〜50文字、
 * 本文 1〜2,000文字。本文には「【見出し】」の行を書ける）。消すときだけ確かめる。保護者への共有の既定の欄は置かない（日誌は共有しない）。
 * 直すダイアログの保存が失敗したときは、定型文（PhraseSettings.tsx）と同じく、開いたまま中に文を出し、
 * 読み直した最新の行（版）に差し替える。入れかけの雛形名・本文は残す（PR #432 のレビュー）。
 */
import { useState } from 'react';
import { api } from '../../../api/client';
import type { DiaryTemplate } from '../../../api/shapes';
import { DIARY_RECORD_TYPE } from '../../../api/codes';
import { useSession } from '../../../session';
import { useAsync } from '../../../hooks';
import { ErrorBox, Loading, Modal } from '../../../components/ui';
import { ConfirmDialog, notify } from '../../../components/feedback';
import { AddIcon, CloseIcon, DeleteIcon, EditIcon, SaveIcon } from '../../../components/icons';

const TYPES = (['1', '2', '3', '4'] as const).map((t) => ({ type: t, label: DIARY_RECORD_TYPE[t] }));
const NAME_MAX = 50;
const BODY_MAX = 2000;

/** 文言（詳細設計書「設定画面（管理者）」(2-14 (3))） */
export const TEMPLATE_TEXT = {
  deleteConfirm: 'この雛形を消しますか。呼び出しの一覧に出なくなります。これまでの日誌は変わりません。',
} as const;

type Editing = { template?: DiaryTemplate; recordType: DiaryTemplate['record_type'] };

export default function TemplateSettings() {
  const { user } = useSession();
  const list = useAsync(() => api.templates(), [user?.account_id]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<DiaryTemplate | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 足す・直すダイアログの中に出す失敗の文（一覧の側に出すとダイアログの後ろに隠れる） */
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  /**
   * 足す・直すダイアログの保存。通ったら閉じる。失敗したら開いたまま、ダイアログの中に文を出す。
   * 直していた雛形は読み直した最新のものに差し替える（古い版を送り続けて、何度押しても 409 になるのを防ぐ）。
   * ほかの管理者に消されていたら、直す先が無いので閉じて、一覧の側に文を出す。
   */
  const save = async (target: Editing, name: string, body: string) => {
    const t = target.template;
    setBusy(true); setError(null); setDialogError(null);
    try {
      await api.saveDiaryTemplate(user!, t
        ? { diary_template_id: t.diary_template_id, record_type: target.recordType, template_name: name, body, updated_at: t.updated_at }
        : { record_type: target.recordType, template_name: name, body });
      notify('保存しました。');
      setEditing(null);
      list.reload();
    } catch (e) {
      const message = (e as Error).message;
      setDialogError(message);
      list.reload();
      if (t) {
        try {
          const latest = (await api.templates()).find((x) => x.diary_template_id === t.diary_template_id && !x.is_deleted);
          if (latest) setEditing({ template: latest, recordType: target.recordType });
          else { setEditing(null); setDialogError(null); setError(message); }
        } catch { /* 読み直せなければ、開いたままにする（文は出ている） */ }
      }
    } finally { setBusy(false); }
  };

  const openDialog = (target: Editing) => { setError(null); setDialogError(null); setEditing(target); };

  return (
    <section className="card settings-section" aria-labelledby="settings-templates-title">
      <h2 id="settings-templates-title">日誌の雛形</h2>
      {error && <p className="weak" role="alert">{error}</p>}
      {list.error ? <ErrorBox text={list.error} /> : !list.data ? <Loading /> : TYPES.map(({ type, label }) => {
        const rows = list.data!.filter((t) => t.record_type === type && !t.is_deleted);
        return (
          <div key={type} className="settings-phrase-scope">
            <h3>{label}</h3>
            {rows.length === 0 ? <p className="muted">まだありません。</p> : (
              <ul className="settings-phrase-list">
                {rows.map((t) => (
                  <li key={t.diary_template_id}>
                    <span className="settings-phrase-body">{t.template_name}</span>
                    <span className="settings-phrase-actions">
                      <button type="button" className="btn-sm btn-tonal" disabled={busy} aria-label={`「${t.template_name}」を直す`}
                        onClick={() => openDialog({ template: t, recordType: t.record_type })}><EditIcon />直す</button>
                      <button type="button" className="btn-sm btn-tonal" disabled={busy} aria-label={`「${t.template_name}」を消す`}
                        onClick={() => { setError(null); setDeleting(t); }}><DeleteIcon />消す</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn-sm" disabled={busy} onClick={() => openDialog({ recordType: type })}>
              <AddIcon />雛形を足す（{label}）
            </button>
          </div>
        );
      })}

      {editing && (
        <TemplateDialog editing={editing} busy={busy} error={dialogError} onCancel={() => setEditing(null)}
          onSave={(name, body) => void save(editing, name, body)} />
      )}
      {deleting && (
        <ConfirmDialog title="雛形を消す" confirmLabel="消す" confirmIcon={<DeleteIcon />} danger busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            void run(() => api.deleteDiaryTemplate(user!, target.diary_template_id), '消しました。').then(() => setDeleting(null));
          }}>
          <p>{TEMPLATE_TEXT.deleteConfirm}</p>
          <p className="muted">「{deleting.template_name}」</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function TemplateDialog({ editing, busy, error, onSave, onCancel }: {
  editing: Editing; busy: boolean; error: string | null; onSave: (name: string, body: string) => void; onCancel: () => void;
}) {
  // 開いたときの値から始める。保存に失敗して雛形が最新のものに差し替わっても、入れかけの値は残す
  const [name, setName] = useState(editing.template?.template_name ?? '');
  const [body, setBody] = useState(editing.template?.body ?? '');
  const nameLeft = NAME_MAX - [...name.trim()].length;
  const bodyLeft = BODY_MAX - [...body].length;
  const label = DIARY_RECORD_TYPE[editing.recordType];
  return (
    <Modal title={editing.template ? `雛形を直す（${label}）` : `雛形を足す（${label}）`} onClose={onCancel}
      footer={<>
        <button type="button" onClick={onCancel} disabled={busy}><CloseIcon />やめる</button>
        <button type="button" className="btn-primary" disabled={busy || !name.trim() || !body.trim() || nameLeft < 0 || bodyLeft < 0}
          onClick={() => onSave(name, body)}><SaveIcon />保存する</button>
      </>}>
      <label className="settings-field">
        <span>雛形名</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="muted">{nameLeft < 0 ? `雛形名は${NAME_MAX}文字以内で入力してください。` : `残り ${nameLeft} 文字`}</p>
      <label className="settings-field">
        <span>本文</span>
        <textarea value={body} rows={8} onChange={(e) => setBody(e.target.value)} />
      </label>
      <p className="muted">{bodyLeft < 0 ? '本文は2,000文字以内で入力してください' : `残り ${bodyLeft} 文字`}。「【見出し】」の行を書けます。</p>
      {error && <p className="contact-error" role="alert">{error}</p>}
    </Modal>
  );
}
