package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

/*
登録のときに、写真の利用同意を聞く（GitHub Issue #435。2026-12-04 持ち主の判断）
典拠：基本設計書「保護者アカウントの自己登録」(4-3)・「園児（m_child）」(5-3)・「写真の同意で止める規則」(4-2)

  - 園児の同意が初期値（1:園内記録のみ）のままなら、新規登録・お子さまの追加で選ぶのが必須。選んだ段階が園児の同意になる
  - すでに決まっている（2・3）なら、選択は見ず、変えない
  - 集合写真の確かめは残る。モックの同じ観点は web/tests/photoConsentSignup.test.ts
*/

// consentOf は、園児の写真の利用同意
func consentOf(t *testing.T, a *app, childID string) string {
	t.Helper()
	var v string
	if err := a.db.QueryRow(`SELECT photo_consent_level FROM m_child WHERE child_id = ?`, childID).Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

// consentLogs は、園児の写真の利用同意を変えた操作ログ（[アカウント/機能/操作, 変更前, 変更後]）
func consentLogs(t *testing.T, a *app, childID string) [][3]string {
	t.Helper()
	rows, err := a.db.Query(`SELECT account_id || '/' || function_type || '/' || operation_type, IFNULL(before_value, ''), IFNULL(after_value, '')
		FROM t_operation_log WHERE target_table = 'm_child' AND target_child_id = ? AND after_value LIKE '%写真の利用同意%'
		ORDER BY operation_log_id`, childID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := [][3]string{}
	for rows.Next() {
		var r [3]string
		if err := rows.Scan(&r[0], &r[1], &r[2]); err != nil {
			t.Fatal(err)
		}
		out = append(out, r)
	}
	return out
}

func TestSignUpAsksPhotoConsent(t *testing.T) {
	a, h := newTestApp(t)
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '1' WHERE child_id = 'C007'`)
	code := issueCodeFor(t, a, h, "C007")

	t.Run("コードの確認は、いまの段階を返す（園児名は返さない）", func(t *testing.T) {
		rec := send(t, h, nil, "POST", "/api/invitation/verify", `{"code":"`+code+`"}`)
		expectStatus(t, rec, http.StatusOK)
		if strings.TrimSpace(rec.Body.String()) != `{"ok":true,"photo_consent_choice":true,"photo_consent_level":"1"}` {
			t.Fatalf("応答: %s", rec.Body.String())
		}
	})

	t.Run("初期値のままの園児は、選ばないと登録できない", func(t *testing.T) {
		for _, v := range []any{nil, "", "0", "4", "あ"} {
			rec := signUpWith(t, h, code, map[string]any{"photo_consent_level": v})
			expectStatus(t, rec, http.StatusBadRequest)
			if !strings.Contains(rec.Body.String(), msgPhotoConsentRequired) {
				t.Fatalf("値 %v: 文言が違う: %s", v, rec.Body.String())
			}
		}
		var accounts int
		a.db.QueryRow(`SELECT COUNT(*) FROM m_account WHERE email = 'signup.test@example.jp'`).Scan(&accounts)
		if accounts != 0 || codeStatusOf(t, a, code) != "1" || consentOf(t, a, "C007") != "1" {
			t.Fatalf("断ったのに書き込んだ: アカウント %d・コード %s・同意 %s", accounts, codeStatusOf(t, a, code), consentOf(t, a, "C007"))
		}
	})

	t.Run("選んだ段階が園児の同意になり、操作ログに残る", func(t *testing.T) {
		expectStatus(t, signUpWith(t, h, code, map[string]any{"photo_consent_level": "3"}), http.StatusOK)
		if got := consentOf(t, a, "C007"); got != "3" {
			t.Fatalf("園児の同意 = %s, want 3", got)
		}
		logs := consentLogs(t, a, "C007")
		if len(logs) != 1 || !strings.HasSuffix(logs[0][0], "/6/2") ||
			logs[0][1] != `{"写真の利用同意":"園内記録のみ"}` || logs[0][2] != `{"写真の利用同意":"他保護者にも見える場まで"}` {
			t.Fatalf("操作ログ: %v", logs)
		}
	})
}

func TestSignUpKeepsDecidedPhotoConsent(t *testing.T) {
	a, h := newTestApp(t)
	// 管理者などがすでに決めていれば、登録の選択では変えない。選択が無くても登録できる
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '2' WHERE child_id = 'C006'`)
	code := issueCodeFor(t, a, h, "C006")
	rec := send(t, h, nil, "POST", "/api/invitation/verify", `{"code":"`+code+`"}`)
	if strings.TrimSpace(rec.Body.String()) != `{"ok":true,"photo_consent_choice":false,"photo_consent_level":"2"}` {
		t.Fatalf("応答: %s", rec.Body.String())
	}
	expectStatus(t, signUpWith(t, h, code, map[string]any{"photo_consent_level": "3"}), http.StatusOK)
	if got := consentOf(t, a, "C006"); got != "2" {
		t.Fatalf("決まっていた同意を変えた: %s", got)
	}
	if logs := consentLogs(t, a, "C006"); len(logs) != 0 {
		t.Fatalf("変えていないのに操作ログが残った: %v", logs)
	}

	code2 := issueCodeFor(t, a, h, "C005")
	expectStatus(t, signUpWith(t, h, code2, map[string]any{"email": "second.signup@example.jp", "photo_consent_level": nil}), http.StatusOK)
	if got := consentOf(t, a, "C005"); got != "2" {
		t.Fatalf("同意 = %s", got)
	}
}

func TestSignUpPhotoConsentInitialChoice(t *testing.T) {
	a, h := newTestApp(t)
	// 「園内記録のみ」を選んだときは、同意は変わらず、操作ログも残らない。登録はできる
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '1' WHERE child_id = 'C009'`)
	code := issueCodeFor(t, a, h, "C009")
	expectStatus(t, signUpWith(t, h, code, map[string]any{"photo_consent_level": "1"}), http.StatusOK)
	if got := consentOf(t, a, "C009"); got != "1" {
		t.Fatalf("同意 = %s", got)
	}
	if logs := consentLogs(t, a, "C009"); len(logs) != 0 {
		t.Fatalf("変わっていないのに操作ログが残った: %v", logs)
	}
}

func addChildWithConsentBody(code, relationship string, level any) string {
	b, _ := json.Marshal(map[string]any{"code": code, "relationship": relationship, "photo_consent_level": level})
	return string(b)
}

func TestAddChildAsksPhotoConsent(t *testing.T) {
	a, h := newTestApp(t)
	guardian := loginAs(a, accGuardian, "guardian")
	// 保護者がまだ1人もいない園児（C010）で、同意は初期値のまま
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '1' WHERE child_id = 'C010'`)
	code := issueCodeFor(t, a, h, "C010")

	var got struct {
		PhotoConsentLevel  string `json:"photo_consent_level"`
		PhotoConsentChoice bool   `json:"photo_consent_choice"`
	}
	decode(t, call(t, h, guardian, "POST", "/api/invitation/verify", `{"code":"`+code+`"}`), &got)
	if got.PhotoConsentLevel != "1" || !got.PhotoConsentChoice {
		t.Fatalf("確認の応答: %+v", got)
	}

	// 選ばないと追加できない。何も書かない（コードも使わない）
	for _, v := range []any{nil, "", "9"} {
		rec := send(t, h, guardian, "POST", "/api/guardian/children", addChildWithConsentBody(code, "母", v))
		expectStatus(t, rec, http.StatusBadRequest)
		if !strings.Contains(rec.Body.String(), msgPhotoConsentRequired) {
			t.Fatalf("値 %v: 文言が違う: %s", v, rec.Body.String())
		}
	}
	if use := codeUseOf(t, a, code); use != "1/" || linkOf(t, a, "G001", "C010").found {
		t.Fatalf("断ったのに書き込んだ: コード %s", use)
	}

	// 選べば追加でき、その段階が園児の同意になる
	expectStatus(t, send(t, h, guardian, "POST", "/api/guardian/children", addChildWithConsentBody(code, "母", "2")), http.StatusOK)
	if c := consentOf(t, a, "C010"); c != "2" {
		t.Fatalf("園児の同意 = %s, want 2", c)
	}
	logs := consentLogs(t, a, "C010")
	if len(logs) != 1 || logs[0][1] != `{"写真の利用同意":"園内記録のみ"}` || logs[0][2] != `{"写真の利用同意":"自児保護者へ共有まで"}` {
		t.Fatalf("操作ログ: %v", logs)
	}
}

// すでに決まっている園児（同意 3）・すでに保護者がつながっている園児は、選ばせず、送られた値も見ない
func TestAddChildKeepsDecidedPhotoConsent(t *testing.T) {
	a, h := newTestApp(t)
	guardian := loginAs(a, accGuardian, "guardian")

	// 決まっている（保護者はまだいない）
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '3' WHERE child_id = 'C010'`)
	code := issueCodeFor(t, a, h, "C010")
	expectStatus(t, send(t, h, guardian, "POST", "/api/guardian/children", addChildWithConsentBody(code, "母", "1")), http.StatusOK)
	if c := consentOf(t, a, "C010"); c != "3" {
		t.Fatalf("決まっていた同意を変えた: %s", c)
	}

	// 遠藤 花子（C002）は遠藤さん（G002）がつながっている。同意が初期値のままでも、追加する保護者は選べない
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '1' WHERE child_id = 'C002'`)
	var got struct {
		PhotoConsentLevel  string `json:"photo_consent_level"`
		PhotoConsentChoice bool   `json:"photo_consent_choice"`
	}
	decode(t, call(t, h, guardian, "POST", "/api/invitation/verify", `{"code":"`+codeHanako+`"}`), &got)
	if got.PhotoConsentLevel != "1" || got.PhotoConsentChoice {
		t.Fatalf("確認の応答: %+v", got)
	}
	expectStatus(t, send(t, h, guardian, "POST", "/api/guardian/children", addChildWithConsentBody(codeHanako, "母", "3")), http.StatusOK)
	if c := consentOf(t, a, "C002"); c != "1" {
		t.Fatalf("2人目の追加で同意が動いた: %s", c)
	}
	if logs := consentLogs(t, a, "C002"); len(logs) != 0 {
		t.Fatalf("変えていないのに操作ログが残った: %v", logs)
	}
}

// 1人目が決めた同意は、2人目の登録で動かない（1人目が「園内記録のみ」を選んでも、「他保護者にも見える場まで」を選んでも）
func TestSecondGuardianCannotChangePhotoConsent(t *testing.T) {
	a, h := newTestApp(t)
	for _, c := range []struct{ child, first, want string }{{"C011", "1", "1"}, {"C012", "3", "3"}} {
		mustExec(t, a, `UPDATE m_child SET photo_consent_level = '1' WHERE child_id = '`+c.child+`'`)
		code1 := issueCodeFor(t, a, h, c.child)
		expectStatus(t, signUpWith(t, h, code1, map[string]any{"email": "first." + c.child + "@example.jp", "photo_consent_level": c.first}), http.StatusOK)
		if got := consentOf(t, a, c.child); got != c.want {
			t.Fatalf("%s 1人目のあとの同意 = %s, want %s", c.child, got, c.want)
		}

		// 2人目：確認の応答は、選ばせない・いまの段階を返す。選択は見ない（選ばなくても登録できる）
		code2 := issueCodeFor(t, a, h, c.child)
		rec := send(t, h, nil, "POST", "/api/invitation/verify", `{"code":"`+code2+`"}`)
		want := `{"ok":true,"photo_consent_choice":false,"photo_consent_level":"` + c.want + `"}`
		if strings.TrimSpace(rec.Body.String()) != want {
			t.Fatalf("%s 2人目の確認の応答: %s", c.child, rec.Body.String())
		}
		other := "2"
		if c.want == "2" {
			other = "3"
		}
		expectStatus(t, signUpWith(t, h, code2, map[string]any{"email": "second." + c.child + "@example.jp", "photo_consent_level": other}), http.StatusOK)
		if got := consentOf(t, a, c.child); got != c.want {
			t.Fatalf("%s 2人目の登録で同意が動いた: %s, want %s", c.child, got, c.want)
		}
		code3 := issueCodeFor(t, a, h, c.child)
		expectStatus(t, signUpWith(t, h, code3, map[string]any{"email": "third." + c.child + "@example.jp", "photo_consent_level": nil}), http.StatusOK)
		if logs := consentLogs(t, a, c.child); len(logs) > 1 {
			t.Fatalf("%s 操作ログが2件以上: %v", c.child, logs)
		}
	}
}

// 集合写真の確かめは残る：登録で「他保護者にも見える場まで」を選ばなかった家庭の子が写っていれば、2人以上の写真は止まる
func TestGroupPhotoCheckRemainsAfterConsentAtSignUp(t *testing.T) {
	a, h := newPhotoApp(t)
	teacher := loginAs(a, accTeacher, "staff")
	jpg := jpegWithExif(t)
	setConsent(t, a, childTaro, "3")
	setConsent(t, a, "C006", "1")
	code := issueCodeFor(t, a, h, "C006")
	both := map[string]string{"subject_child_ids": "C001,C006"}

	// 登録のあいだ（同意 1）は、1人でも止まる
	expectStatus(t, sendPhoto(t, h, teacher, map[string]string{"subject_child_ids": "C006"}, jpg), http.StatusBadRequest)

	// 登録で「自児保護者へ共有まで」を選んだ家庭の子は、1人の写真は送れるが、集合写真では止まる
	expectStatus(t, signUpWith(t, h, code, map[string]any{"photo_consent_level": "2"}), http.StatusOK)
	expectStatus(t, sendPhoto(t, h, teacher, map[string]string{"subject_child_ids": "C006"}, jpg), http.StatusOK)
	b := expectStatus(t, sendPhoto(t, h, teacher, both, jpg), http.StatusBadRequest)
	if !strings.Contains(b, "伊藤 葵さん") {
		t.Fatalf("集合写真で止まった子の名前が無い: %s", b)
	}

	// 「他保護者にも見える場まで」を選んだ家庭の子は、集合写真も送れる
	mustExec(t, a, `UPDATE m_child SET photo_consent_level = '3' WHERE child_id = 'C006'`)
	expectStatus(t, sendPhoto(t, h, teacher, both, jpg), http.StatusOK)
}
