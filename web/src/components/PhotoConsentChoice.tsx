/*
 * 登録・お子さまの追加のときの、写真の利用同意の欄（GitHub Issue #435。2026-12-04 持ち主の判断）
 *
 * 園児に保護者がまだ1人もおらず、同意が初期値（'1' 園内記録のみ）のままのとき（choice が真）は、3つの段階から選んでもらう
 * （必須。最初は何も選ばない。同意を既定で入れておく形にしない）。選んだ段階が園児の同意になる。
 * すでに決まっている・ほかの保護者がつながっているときは、選ばせずに、いまの段階を示すだけ（2人目の登録で1人目の同意を動かさない）。
 * 管理者がいつでも園児の画面で変えられる。
 * 担保はサーバ側（server/api_guardian.go の photoConsentOnJoin。api/mock.ts も同じ規則）。
 */
import { Field, Radios } from './ui';
import { PHOTO_CONSENT } from '../api/codes';
import { PHOTO_CONSENT_TEXT } from '../messages';
import type { PhotoConsentLevel } from '../api/types';
import { needsPhotoConsentChoice } from './photoConsent';

const LEVELS: PhotoConsentLevel[] = ['1', '2', '3'];

export default function PhotoConsentChoice({ current, choice, value, onChange, name }: {
  /** 園児のいまの同意と、選んでもらうか（招待コードの確認の応答） */
  current: PhotoConsentLevel | undefined;
  choice: boolean | undefined;
  value: PhotoConsentLevel | null;
  onChange: (v: PhotoConsentLevel) => void;
  /** ラジオの name。同じ画面に複数置かないが、ダイアログと画面で衝突させない */
  name: string;
}) {
  if (!needsPhotoConsentChoice(choice)) {
    if (!current) return null;
    return <div className="muted" role="status">{PHOTO_CONSENT_TEXT.decided(PHOTO_CONSENT[current])}</div>;
  }
  return (
    <Field label={PHOTO_CONSENT_TEXT.label} required>
      <Radios name={name} value={value} onChange={onChange}
        options={LEVELS.map((l) => ({ value: l, label: PHOTO_CONSENT[l] }))} />
      <div className="muted" aria-live="polite" style={{ marginTop: 4 }}>
        {value ? PHOTO_CONSENT_TEXT.detail[value] : PHOTO_CONSENT_TEXT.hint}
      </div>
    </Field>
  );
}
