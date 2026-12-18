/*
 * 登録のときに、写真の利用同意を聞く（モック。GitHub Issue #435。2026-12-04 持ち主の判断）
 * 典拠：基本設計書「保護者アカウントの自己登録」(4-3)・「園児（m_child）」(5-3)・「写真の同意で止める規則」(4-2)
 *
 * サーバ（server/api_photo_consent_signup_test.go）と同じ規則を、同じ観点で確かめる。
 *  - 園児の同意が初期値（1:園内記録のみ）のままなら、新規登録・お子さまの追加で選ぶのが必須。選んだ段階が園児の同意になる
 *  - すでに決まっている（2・3）なら、選択は見ず、変えない
 *  - 集合写真の確かめは残る
 * mockDb は同じファイルのテストどうしで使い回されるため、書き換えた園児の同意・操作ログは afterEach で戻す。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { api } from '../src/api/client';
import * as db from '../src/api/mockDb';
import { MSG } from '../src/messages';
import type { PhotoConsentLevel, SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};
const teacher: SessionUser = {
  account_id: 3, email: 'teacher@example.jp', role: '2', display_name: '担任', staff_id: 'S003',
  guardian_id: null, class_id: 1, class_name: 'さくら組', is_temp_password: false, terms_agreed: true,
};
const taroGuardian: SessionUser = {
  account_id: 6, email: 'nishida.t@example.jp', role: '3', display_name: '西田 拓也',
  staff_id: null, guardian_id: 'G001', class_id: null, class_name: null, is_temp_password: false, terms_agreed: true,
};

type SignUpInput = Parameters<typeof api.signUpGuardian>[0];
function signUpInput(code: string, overrides: Record<string, unknown> = {}): SignUpInput {
  const base: Record<string, unknown> = {
    code, email: 'consent.signup@example.jp', password: 'signup-5678', guardian_name: '検査 太郎', relationship: '母',
    terms_agreed: true, terms_version: db.CURRENT_TERMS_VERSION, phone_number1: '090-0000-0000', ...overrides,
  };
  for (const [k, v] of Object.entries(base)) if (v === undefined) delete base[k];
  return base as unknown as SignUpInput;
}

const consentOf = (childId: string) => db.children.find((c) => c.child_id === childId)!.photo_consent_level;
const setConsent = (childId: string, level: PhotoConsentLevel) => { db.children.find((c) => c.child_id === childId)!.photo_consent_level = level; };
const consentLogs = (childId: string) => db.operationLogs.filter((l) => l.target_table === 'm_child'
  && l.target_child_id === childId && (l.after_value ?? '').includes('写真の利用同意'));
const codeStatus = (code: string) => db.invitationCodes.find((c) => c.code === code)?.status;

const TABLES = ['children', 'invitationCodes', 'operationLogs', 'accounts', 'guardians', 'guardianChildren', 'chatMembers'] as const;
let saved: Record<(typeof TABLES)[number], unknown[]>;
beforeEach(() => {
  saved = Object.fromEntries(TABLES.map((t) => [t, structuredClone(db[t])])) as typeof saved;
});
afterEach(() => {
  for (const t of TABLES) (db[t] as unknown[]).splice(0, db[t].length, ...saved[t]);
});

describe('新規登録で写真の利用同意を聞く', () => {
  it('コードの確認は、いまの段階を返す（園児名は返さない）', async () => {
    setConsent('C007', '1');
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    expect(await api.verifyInvitationCode(code)).toEqual({ ok: true, photo_consent_level: '1', photo_consent_choice: true });
  });

  it.each([[undefined], [''], ['0'], ['4'], ['あ']])('初期値のままの園児は、選ばないと登録できない（%s）', async (v) => {
    setConsent('C007', '1');
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    await expect(api.signUpGuardian(signUpInput(code, { photo_consent_level: v }))).rejects.toThrow(MSG.photoConsentRequired);
    expect(db.accounts.some((a) => a.email === 'consent.signup@example.jp')).toBe(false);
    expect(codeStatus(code)).toBe('1');
    expect(consentOf('C007')).toBe('1');
  });

  it('選んだ段階が園児の同意になり、操作ログに残る', async () => {
    setConsent('C007', '1');
    const code = await api.issueOneInvitationCode(admin, 'C007', 30);
    const u = await api.signUpGuardian(signUpInput(code, { photo_consent_level: '3' }));
    expect(consentOf('C007')).toBe('3');
    const logs = consentLogs('C007');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      account_id: u.account_id, function_type: '6', operation_type: '2',
      before_value: '{"写真の利用同意":"園内記録のみ"}', after_value: '{"写真の利用同意":"他保護者にも見える場まで"}',
    });
  });

  it('「園内記録のみ」を選んだときは、同意は変わらず、操作ログも残らない。登録はできる', async () => {
    setConsent('C009', '1');
    const code = await api.issueOneInvitationCode(admin, 'C009', 30);
    await api.signUpGuardian(signUpInput(code, { photo_consent_level: '1' }));
    expect(consentOf('C009')).toBe('1');
    expect(consentLogs('C009')).toHaveLength(0);
  });

  it('すでに決まっている園児は、選択を見ず、変えない。選択が無くても登録できる', async () => {
    setConsent('C006', '2');
    const code = await api.issueOneInvitationCode(admin, 'C006', 30);
    expect(await api.verifyInvitationCode(code)).toEqual({ ok: true, photo_consent_level: '2', photo_consent_choice: false });
    await api.signUpGuardian(signUpInput(code, { photo_consent_level: '3' }));
    expect(consentOf('C006')).toBe('2');
    expect(consentLogs('C006')).toHaveLength(0);

    const code2 = await api.issueOneInvitationCode(admin, 'C005', 30);
    await api.signUpGuardian(signUpInput(code2, { email: 'second.signup@example.jp' }));
    expect(consentOf('C005')).toBe('2');
  });
});

describe('お子さまの追加で写真の利用同意を聞く', () => {
  const codeHanako = 'QRST-9012-UVWX'; // C002（遠藤 花子。遠藤さん G002 がつながっている）の未使用のコード

  it('保護者がまだいない・初期値のままの園児は、選ばないと追加できず、何も書かない。選べば追加でき、同意が上がる', async () => {
    setConsent('C010', '1');
    const code = await api.issueOneInvitationCode(admin, 'C010', 30);
    expect(await api.verifyInvitationCode(code, taroGuardian)).toMatchObject({ photo_consent_level: '1', photo_consent_choice: true });
    for (const v of [undefined, '', '9'] as const) {
      await expect(api.addChild(taroGuardian, code, '母', v as PhotoConsentLevel | undefined)).rejects.toThrow(MSG.photoConsentRequired);
    }
    expect(codeStatus(code)).toBe('1');
    expect(db.guardianChildren.some((g) => g.guardian_id === 'G001' && g.child_id === 'C010')).toBe(false);

    await api.addChild(taroGuardian, code, '母', '2');
    expect(consentOf('C010')).toBe('2');
    const logs = consentLogs('C010');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      account_id: 6, function_type: '6', operation_type: '2',
      before_value: '{"写真の利用同意":"園内記録のみ"}', after_value: '{"写真の利用同意":"自児保護者へ共有まで"}',
    });
  });

  it('すでに決まっている園児は、選択を見ず、変えない', async () => {
    setConsent('C010', '3');
    const code = await api.issueOneInvitationCode(admin, 'C010', 30);
    expect(await api.verifyInvitationCode(code, taroGuardian)).toMatchObject({ photo_consent_level: '3', photo_consent_choice: false });
    await api.addChild(taroGuardian, code, '母', '1');
    expect(consentOf('C010')).toBe('3');
    expect(consentLogs('C010')).toHaveLength(0);
  });

  it('すでに保護者がつながっている園児は、同意が初期値のままでも選ばせず、追加で動かさない', async () => {
    setConsent('C002', '1');
    expect(await api.verifyInvitationCode(codeHanako, taroGuardian)).toMatchObject({ photo_consent_level: '1', photo_consent_choice: false });
    await api.addChild(taroGuardian, codeHanako, '母', '3');
    expect(consentOf('C002')).toBe('1');
    expect(consentLogs('C002')).toHaveLength(0);
  });
});

describe('2人目の保護者の登録では、1人目が決めた同意を動かさない', () => {
  it.each([['C011', '1'], ['C012', '3']] as const)('%s：1人目が「%s」を選んだあと、2人目は選べず、同意はそのまま', async (childId, first) => {
    setConsent(childId, '1');
    const code1 = await api.issueOneInvitationCode(admin, childId, 30);
    await api.signUpGuardian(signUpInput(code1, { email: `first.${childId}@example.jp`, photo_consent_level: first }));
    expect(consentOf(childId)).toBe(first);

    const code2 = await api.issueOneInvitationCode(admin, childId, 30);
    expect(await api.verifyInvitationCode(code2)).toEqual({ ok: true, photo_consent_level: first, photo_consent_choice: false });
    const other = first === '3' ? '2' : '3';
    await api.signUpGuardian(signUpInput(code2, { email: `second.${childId}@example.jp`, photo_consent_level: other }));
    expect(consentOf(childId)).toBe(first);
    // 選択が無くても登録できる
    const code3 = await api.issueOneInvitationCode(admin, childId, 30);
    await api.signUpGuardian(signUpInput(code3, { email: `third.${childId}@example.jp`, photo_consent_level: undefined }));
    expect(consentOf(childId)).toBe(first);
    expect(consentLogs(childId).length).toBeLessThanOrEqual(1);
  });
});

describe('集合写真の確かめは残る', () => {
  const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], { type: 'image/jpeg' });

  it('登録で「他保護者にも見える場まで」を選ばなかった家庭の子が写っていれば、2人以上の写真は止まる', async () => {
    setConsent('C001', '3');
    setConsent('C006', '1');
    const code = await api.issueOneInvitationCode(admin, 'C006', 30);
    await api.signUpGuardian(signUpInput(code, { photo_consent_level: '2' }));
    expect(consentOf('C006')).toBe('2');
    // 登録のあとは、1人の写真は送れる（同意 2）が、集合写真では止まる
    await api.sendPhoto(teacher, { file: jpeg(), subject_child_ids: ['C006'] });
    await expect(api.sendPhoto(teacher, { file: jpeg(), subject_child_ids: ['C001', 'C006'] })).rejects.toThrow('伊藤 葵さん');
    // 「他保護者にも見える場まで」なら、集合写真も送れる
    setConsent('C006', '3');
    await api.sendPhoto(teacher, { file: jpeg(), subject_child_ids: ['C001', 'C006'] });
  });
});
