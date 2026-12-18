/*
 * 新規登録画面（保護者）
 * 典拠：図/画面詳細図.md「新規登録画面（保護者）」(2-3)
 *
 * 段階を1画面の中で上から順に踏ませる。招待コードが確認できるまで (2)(3) を操作できない。
 * 園児名を画面に表示しない。招待コードだけでは誰の保護者かを名乗る前の段階であるため。
 * 写真の利用同意は、園児に保護者がまだおらず同意が初期値のままなら選んでもらう（必須）。そうでなければ示すだけ
 * （GitHub Issue #435。2026-12-04 持ち主の判断）。
 * 利用規約とプライバシーポリシーは種別ごとに分けて本文を出し、両方に同意しないと登録できない（項目4・5・12・13）。
 * 緊急連絡先は連絡先1が必須、連絡先2は任意（項目14・15）。「ログイン状態を保持する」は初期値オン（項目16）。GitHub Issue #454。
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PublicLayout from '../../layouts/PublicLayout';
import { Field, Alert } from '../../components/ui';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';
import { api } from '../../api/client';
import { validateEmail, validateNewPassword, validateGuardianPhones } from '../../api/util';
import { LoggedInNotice } from './TopScreen';
import { BackIcon, ConfirmIcon, SignUpIcon } from '../../components/icons';
import PhotoConsentChoice from '../../components/PhotoConsentChoice';
import { needsPhotoConsentChoice } from '../../components/photoConsent';
import { MSG, CONTACT_CHANGE_TEXT } from '../../messages';
import type { PhotoConsentLevel } from '../../api/types';

/** 保護者の氏名の上限（基本設計書「入力項目の制約値」(4-9)「氏名・かな（園児・職員・保護者）｜各50文字以内」） */
const NAME_MAX = 50;

export default function SignUpScreen() {
  const navigate = useNavigate();
  const { user, setUser, setEntrance } = useSession();
  const terms = useAsync(() => api.currentTerms(), []);
  // 同じ版の2つの文書（利用規約・プライバシーポリシー）。GET /api/terms の documents
  const termsDoc = terms.data?.documents.find((d) => d.document_type === '1');
  const privacyDoc = terms.data?.documents.find((d) => d.document_type === '2');
  // ログインより前に開いておいたタブから送り、サーバに断られたとき（下の submit）
  const [loggedInElsewhere, setLoggedInElsewhere] = useState(false);

  const [code, setCode] = useState('');
  const [codeOk, setCodeOk] = useState(false);
  // 確かめた園児のいまの写真の利用同意。初期値のままなら選んでもらい（photoConsent）、決まっていれば示すだけ
  const [consentCurrent, setConsentCurrent] = useState<PhotoConsentLevel | undefined>(undefined);
  const [consentChoice, setConsentChoice] = useState<boolean | undefined>(undefined);
  const [photoConsent, setPhotoConsent] = useState<PhotoConsentLevel | null>(null);
  /*
   * 同意した規約の版。同意のチェックを入れたときに画面に出していた版を持ち、登録のときに送る。
   * サーバは、この版がいま有効な版と同じときだけ同意を記録する。同意は要配慮個人情報を取り扱う根拠であり、
   * どの版に同意したかを後から示せる必要がある（基本設計書「同意履歴（t_terms_agreement）」(5-2)。GitHub Issue #170）
   */
  const [agreedVersion, setAgreedVersion] = useState<string | null>(null);
  // プライバシーポリシーへの同意。利用規約と2つの文書を1つの版として扱う（項目13）。版は利用規約のものを送る
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const agreed = agreedVersion !== null && privacyAgreed;
  const [name, setName] = useState('');
  /*
   * 続柄の初期値は未選択（空）。職員がお迎えの人を確かめる手がかりになるため、初期値で埋めない
   * （画面詳細図「新規登録画面（保護者）」(2-3) 項目11「初期値：未選択」。第2.3版、PR #216）。
   * 「母」を初期値にしておくと、父や祖母が選び忘れたまま登録しても通ってしまう
   */
  const [relationship, setRelationship] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  // 「ログイン状態を保持する」。初期値はオン（項目16。保護者用トップ (2-1) の項目4と同じ）。登録を終えたログインに当てる
  const [remember, setRemember] = useState(true);
  const [phone1, setPhone1] = useState('');
  const [phone2, setPhone2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const verify = async () => {
    setError(null);
    try {
      const r = await api.verifyInvitationCode(code);
      setConsentCurrent(r.photo_consent_level);
      setConsentChoice(r.photo_consent_choice);
      setCodeOk(true);
    } catch (e) {
      setCodeOk(false);
      setError((e as Error).message);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!codeOk || !agreed || agreedVersion === null) { setError('招待コードの確認と、利用規約・プライバシーポリシーへの同意を済ませてください'); return; }
    // 送る前に画面でも確かめる。検査の担保はサーバ側が行う（基本設計書「入力項目の制約値」(4-9)）
    if (!name.trim()) { setError('保護者の氏名を入力してください'); return; }
    if ([...name.trim()].length > NAME_MAX) { setError(`保護者の氏名は${NAME_MAX}文字以内で入力してください`); return; }
    // 続柄は必須（画面詳細図 2-3 項目11「選ばないと登録できない」）。文言はサーバ（server/api_auth.go）と同じ
    if (!relationship) { setError('続柄は 母・父・祖母・祖父・その他 から選んでください'); return; }
    // 写真の利用同意は、選ぶ必要があるときは必須（サーバと同じ文言）
    if (needsPhotoConsentChoice(consentChoice) && !photoConsent) { setError(MSG.photoConsentRequired); return; }
    const emailError = validateEmail(email);
    if (emailError) { setError(emailError); return; }
    // 8〜128文字（文字数で数える）。よく使われるパスワードは使えない（基本設計書 4-9・6-3。GitHub Issue #159）
    const passwordError = validateNewPassword(password);
    if (passwordError) { setError(passwordError); return; }
    if (password !== password2) { setError('パスワードが一致しません'); return; }
    // 緊急連絡先。連絡先1は必須、どちらも数字とハイフンで20文字以内（サーバと同じ検査。server/api_guardian.go の validateGuardianPhones）
    const phones = validateGuardianPhones(phone1, phone2);
    if (!phones.ok) { setError(phones.message); return; }
    setBusy(true);
    try {
      const u = await api.signUpGuardian({
        code, email, password, guardian_name: name, relationship,
        terms_agreed: true, terms_version: agreedVersion,
        photo_consent_level: needsPhotoConsentChoice(consentChoice) ? photoConsent ?? undefined : undefined,
        phone_number1: phones.phone1, phone_number2: phones.phone2 ?? undefined, remember,
      });
      setEntrance('guardian');
      setUser(u);
      navigate('/guardian');
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes('"already_logged_in"')) { setLoggedInElsewhere(true); return; }
      setError(message);
      /*
       * 送るまでのあいだに規約が改定されていたら、サーバは同意を受け付けない。改定後の本文を出し直し、
       * 読んでから同意し直してもらう（読んでいない版に同意したことにしない）
       */
      const latest = await api.currentTerms().catch(() => null);
      if (latest && latest.terms_version !== agreedVersion) {
        setAgreedVersion(null);
        setPrivacyAgreed(false);
        terms.reload();
      }
    } finally {
      setBusy(false);
    }
  };

  /*
   * ログイン中は登録の入力欄を出さない。登録が成立するとセッションが新しい保護者に置き換わり、
   * 上書きログインと同じことになる（基本設計書「ログイン」(4-3)、画面詳細図 2-2。GitHub Issue #159）。
   * 担保はサーバ側（server/api_auth.go の handleSignUpGuardian）が行う
   */
  if (user || loggedInElsewhere) return <LoggedInNotice onLoggedOut={() => setLoggedInElsewhere(false)} />;

  return (
    <PublicLayout wide>
      <div className="adm-public">
      <div className="page-head">
        <Link className="btn btn-quiet btn-sm" to="/"><BackIcon />戻る</Link>
        <h1>新規登録</h1>
      </div>

      {error && <div style={{ marginBottom: 16 }}><Alert>{error}</Alert></div>}

      {/* (1) 招待コードの入力 */}
      <div className="step">
        <div className="step-title">(1) 招待コードの入力</div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Field label="招待コード" required style={{ flex: '1 1 210px' }}>
            <input type="text" value={code} placeholder="ABCD-1234-EFGH"
              onChange={(e) => { setCode(e.target.value); setCodeOk(false); setConsentCurrent(undefined); setConsentChoice(undefined); setPhotoConsent(null); }} />
          </Field>
          <button onClick={verify} disabled={!code.trim()}><ConfirmIcon />コードを確認する</button>
        </div>
        {codeOk && <div className="muted" role="status" style={{ marginTop: 8 }}>招待コードを確認しました。次へ進んでください。</div>}
        <div className="muted" style={{ marginTop: 8 }}>
          大文字・小文字はどちらでも構いません。ハイフン（-）は入れても省いても確認できます。
        </div>
        {/* 入力形式は基本設計書「招待コード（t_invitation_code）」(5-2) による。打ち方の違いで失敗させない */}
      </div>

      {/* (2) 利用規約とプライバシーポリシーへの同意。2つの文書を種別ごとに分けて出し、両方に同意しないと先へ進めない（項目4・5・12・13） */}
      <div className={`step${codeOk ? '' : ' locked'}`} aria-disabled={!codeOk}>
        <div className="step-title">(2) 利用規約とプライバシーポリシーへの同意</div>
        <h2 className="terms-heading">利用規約</h2>
        <div className="terms-box" tabIndex={0} aria-label="利用規約の本文">{termsDoc?.body ?? '読み込んでいます…'}</div>
        {/* 本文を読み込めるまで同意させない。読んでいない規約に同意したことにしないため */}
        <fieldset disabled={!codeOk || !termsDoc}>
          <label style={{ marginTop: 8 }}>
            <input type="checkbox" checked={agreedVersion !== null}
              onChange={(e) => setAgreedVersion(e.target.checked && terms.data ? terms.data.terms_version : null)} />
            利用規約に同意します
          </label>
        </fieldset>
        <h2 className="terms-heading" style={{ marginTop: 16 }}>プライバシーポリシー</h2>
        <div className="terms-box" tabIndex={0} aria-label="プライバシーポリシーの本文">{terms.data ? privacyDoc?.body ?? '' : '読み込んでいます…'}</div>
        <fieldset disabled={!codeOk || !privacyDoc}>
          <label style={{ marginTop: 8 }}>
            <input type="checkbox" checked={privacyAgreed} onChange={(e) => setPrivacyAgreed(e.target.checked)} />
            プライバシーポリシーに同意します
          </label>
        </fieldset>
      </div>

      {/* (3) アカウント情報 */}
      <form className={`step${codeOk && agreed ? '' : ' locked'}`} aria-disabled={!codeOk || !agreed} onSubmit={submit}>
        <div className="step-title">(3) アカウント情報</div>
        <fieldset className="stack" disabled={!codeOk || !agreed}>
          <Field label="保護者の氏名" required>
            <input type="text" value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
          </Field>
          {/* 残りの文字数を入力欄に示す。保存しようとして初めて弾かれる作りにしない（基本設計書「入力項目の制約値」(4-9)） */}
          <div className="muted" aria-live="polite">残り {NAME_MAX - [...name].length} 文字</div>
          <Field label="続柄" required>
            <select value={relationship} onChange={(e) => setRelationship(e.target.value)}>
              <option value="">選んでください</option>
              <option>母</option><option>父</option><option>祖母</option><option>祖父</option><option>その他</option>
            </select>
          </Field>
          <PhotoConsentChoice name="signup-photo-consent" current={consentCurrent} choice={consentChoice} value={photoConsent} onChange={setPhotoConsent} />
          <Field label="メールアドレス" required>
            <input type="email" value={email} autoComplete="username" onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="パスワード" required>
            <input type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="パスワード（確認）" required>
            <input type="password" value={password2} autoComplete="new-password" onChange={(e) => setPassword2(e.target.value)} />
          </Field>
          <Field label={CONTACT_CHANGE_TEXT.signupPhone1Label} required>
            <input type="tel" inputMode="tel" value={phone1} autoComplete="tel" onChange={(e) => setPhone1(e.target.value)} />
          </Field>
          <div className="muted">{CONTACT_CHANGE_TEXT.hint}</div>
          <Field label={CONTACT_CHANGE_TEXT.signupPhone2Label}>
            <input type="tel" inputMode="tel" value={phone2} autoComplete="tel" onChange={(e) => setPhone2(e.target.value)} />
          </Field>
          <label>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            ログイン状態を保持する
          </label>
          <button className="btn-primary btn-block" type="submit" disabled={busy}>
            <SignUpIcon />{busy ? '登録しています…' : '登録する'}
          </button>
        </fieldset>
      </form>
      </div>
    </PublicLayout>
  );
}
