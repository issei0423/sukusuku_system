/*
 * 推測されてはならない値（一時パスワード・招待コード）の作り方（GitHub Issue #236 の 1・2）
 * サーバ側（server/security_test.go の TestTempPasswordIsHardToGuess・TestInvitationCodeShape）と同じ形であることを確かめる
 */
import { describe, it, expect } from 'vitest';
import { api } from '../src/api/client';
import type { SessionUser } from '../src/api/types';

const admin: SessionUser = {
  account_id: 1, email: 'nishida@hoiku.example.jp', role: '1', display_name: '西田 拓也',
  staff_id: 'S001', guardian_id: null, class_id: null, class_name: null,
  is_temp_password: false, terms_agreed: true,
};

describe('推測されてはならない値', () => {
  it('一時パスワードは「temp」＋4桁でなく、紛らわしい文字を除いた英小文字と数字を 4 文字ずつ 3 組', async () => {
    const temp = await api.reissueTempPassword(admin, 3);
    expect(temp).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    // 発行した一時パスワードでログインできる
    const u = await api.login('suzuki@hoiku.example.jp', temp, 'staff');
    expect(u.is_temp_password).toBe(true);
  });

  it('招待コードは紛らわしい文字を除いた 4 文字 × 3 で、重ならない', async () => {
    const codes = new Set<string>();
    for (const childId of ['C008', 'C009', 'C010']) {
      const code = await api.issueOneInvitationCode(admin, childId, 30);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      codes.add(code);
    }
    expect(codes.size).toBe(3);
  });
});

/*
 * 存在しないログインIDも、ロックが実在のアカウントと同じに進む（GitHub Issue #159 の 5）。残りの試行回数は、どちらにも示さない（GitHub Issue #454）。
 * サーバ側（server/security_test.go の TestUnknownLoginIDCountsDownLikeRealAccount）と同じ観点
 */
describe('存在しないログインID', () => {
  const outcomes = async (email: string) => {
    const out: string[] = [];
    for (let i = 0; i < 6; i++) {
      try {
        await api.login(email, 'wrong-pass', 'staff');
        out.push('ok');
      } catch (e) {
        // 残りの試行回数を示さない（回数の項目も文言の「残り」も無い）
        expect((e as Error).message).not.toMatch(/残り|remaining/);
        out.push((JSON.parse((e as Error).message) as { kind: string }).kind);
      }
    }
    return out;
  };

  it('同じ回数でロックになる（実在のアカウントと見分けられない）。残りの回数は示さない', async () => {
    const want = ['credential', 'credential', 'credential', 'credential', 'locked', 'locked'];
    expect(await outcomes('kubota@hoiku.example.jp')).toEqual(want);
    expect(await outcomes('nobody@hoiku.example.jp')).toEqual(want);
  });
});
