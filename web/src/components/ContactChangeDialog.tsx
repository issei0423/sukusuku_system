/*
 * 保護者のメニューの「連絡先の変更」（ダイアログ）
 * 典拠：詳細設計書「連絡先の変更」(2-15 (3))・経路 (4-15 (2))、図/画面詳細図「連絡先の変更（保護者のメニュー）」(1-3 (8))、
 *      基本設計書「連絡先の変更」(4-3)
 *
 * 連絡先1（必須）・連絡先2（任意）。初期値はいまの値（GET /api/me の保護者の情報。session の user が持つ）。
 * 欄の下に「急ぎのときに園からお電話するために使います」。「保存する」で POST /api/guardian/contact し、成功したら
 * 「連絡先を変えました。」を出して閉じる。連絡順は出さない（管理者が決める）。猶予期間中も変えられる。
 * 誤り（連絡先1が空・形が違う）は、ダイアログの中に出す。検査の担保はサーバ（server/api_guardian.go）
 */
import { useState } from 'react';
import { api } from '../api/client';
import type { SessionUser } from '../api/types';
import { validateGuardianPhones } from '../api/util';
import { CONTACT_CHANGE_TEXT } from '../messages';
import { notify } from './feedback';
import { Field, Modal } from './ui';
import { CloseIcon, SaveIcon } from './icons';

export default function ContactChangeDialog({ user, onSaved, onClose }: {
  user: SessionUser;
  /** 保存できたあと。呼び出し側が、ログイン中の利用者の連絡先を入れ替えてダイアログを閉じる */
  onSaved: (phone1: string, phone2: string | null) => void;
  onClose: () => void;
}) {
  const [phone1, setPhone1] = useState(user.phone_number1 ?? '');
  const [phone2, setPhone2] = useState(user.phone_number2 ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    // 送る前に画面でも確かめる。検査の担保はサーバ側が行う
    const phones = validateGuardianPhones(phone1, phone2);
    if (!phones.ok) { setError(phones.message); return; }
    setBusy(true);
    setError(null);
    try {
      const g = await api.updateContact(user, phones.phone1, phones.phone2 ?? '');
      notify(CONTACT_CHANGE_TEXT.changed);
      onSaved(g.phone_number1 ?? phones.phone1, g.phone_number2 ?? null);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const footer = (
    <>
      <button type="button" onClick={onClose}><CloseIcon />{CONTACT_CHANGE_TEXT.cancel}</button>
      <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}><SaveIcon />{CONTACT_CHANGE_TEXT.submit}</button>
    </>
  );

  return (
    <Modal title={CONTACT_CHANGE_TEXT.title} onClose={onClose} footer={footer}>
      <form className="stack adm-dialog-form" onSubmit={(e) => void save(e)}>
        <Field label={CONTACT_CHANGE_TEXT.phone1Label} required>
          <input type="tel" inputMode="tel" value={phone1} autoComplete="tel" onChange={(e) => { setPhone1(e.target.value); setError(null); }} />
        </Field>
        <div className="muted">{CONTACT_CHANGE_TEXT.hint}</div>
        <Field label={CONTACT_CHANGE_TEXT.phone2Label}>
          <input type="tel" inputMode="tel" value={phone2} autoComplete="tel" onChange={(e) => { setPhone2(e.target.value); setError(null); }} />
        </Field>
      </form>
      {error && <p className="contact-error" role="alert">{error}</p>}
    </Modal>
  );
}
