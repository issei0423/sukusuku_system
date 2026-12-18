package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

/*
保護者のメニューの「連絡先の変更」（POST /api/guardian/contact）と、新規登録の緊急連絡先・両方の同意
典拠：詳細設計書「連絡先の変更」(4-15 (2))・「保護者のメニュー」(2-15 (3))、基本設計書「連絡先の変更」(4-3)・
     「保護者アカウントの自己登録」(4-3)・「入力項目の制約値」(4-12)・「メッセージ一覧」(4-12)、
     図/画面詳細図「連絡先の変更（保護者のメニュー）」(1-3 (8))・「新規登録画面（保護者）」(2-3) 項目12〜15

権限の担保はサーバ側。モックの同じ観点は web/tests/guardianContact.test.ts にある。
*/

// phonesOf は、保護者の連絡先1・2（null は空の文字で返す）
func phonesOf(t *testing.T, a *app, guardianID string) (string, string) {
	t.Helper()
	var p1, p2 sql.NullString
	if err := a.db.QueryRow(`SELECT phone_number1, phone_number2 FROM m_guardian WHERE guardian_id = ?`, guardianID).Scan(&p1, &p2); err != nil {
		t.Fatal(err)
	}
	return p1.String, p2.String
}

// contactLogs は、連絡先の変更の操作ログ（新しい順）。[アカウント/機能/操作/対象, 表, 変更前, 変更後]
func contactLogs(t *testing.T, a *app) [][4]string {
	t.Helper()
	rows, err := a.db.Query(`SELECT account_id || '/' || function_type || '/' || operation_type || '/' || IFNULL(target_id, ''),
		target_table, IFNULL(before_value, ''), IFNULL(after_value, '') FROM t_operation_log
		WHERE target_table = 'm_guardian' ORDER BY operation_log_id DESC`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := [][4]string{}
	for rows.Next() {
		var r [4]string
		if err := rows.Scan(&r[0], &r[1], &r[2], &r[3]); err != nil {
			t.Fatal(err)
		}
		out = append(out, r)
	}
	return out
}

func TestGuardianContactRoleGate(t *testing.T) {
	a, h := newTestApp(t)
	// 職員（管理者・担任）は 403「保護者のみが行えます」。何も書き換わらない
	for _, c := range []struct {
		name    string
		account int64
	}{{"職員（担任）", accTeacher}, {"職員（管理者）", accAdmin}} {
		rec := send(t, h, loginAs(a, c.account, "staff"), "POST", "/api/guardian/contact", `{"phone_number1":"090-1111-2222"}`)
		body := expectStatus(t, rec, http.StatusForbidden)
		if !strings.Contains(body, msgGuardianOnly) {
			t.Fatalf("%s: 文言が違う: %s", c.name, body)
		}
	}
	if p1, _ := phonesOf(t, a, "G001"); p1 != "090-0000-0001" {
		t.Fatalf("連絡先が変わった: %s", p1)
	}
	// ログインしていなければ 401
	expectStatus(t, send(t, h, nil, "POST", "/api/guardian/contact", `{"phone_number1":"090-1111-2222"}`), http.StatusUnauthorized)
}

func TestGuardianContactValidation(t *testing.T) {
	a, h := newTestApp(t)
	g := loginAs(a, accGuardian, "guardian")
	cases := []struct {
		name    string
		body    string
		message string
	}{
		{"連絡先1が空", `{"phone_number1":"","phone_number2":""}`, msgPhone1Missing},
		{"連絡先1が空白だけ", `{"phone_number1":"   "}`, msgPhone1Missing},
		{"連絡先1が無い", `{}`, msgPhone1Missing},
		{"連絡先1が21文字", `{"phone_number1":"090-1234-5678-9012345"}`, msgPhoneShape},
		{"連絡先1に数字とハイフン以外", `{"phone_number1":"090-abcd-5678"}`, msgPhoneShape},
		{"連絡先1に全角の数字", `{"phone_number1":"０９０-1234-5678"}`, msgPhoneShape},
		{"連絡先2が21文字", `{"phone_number1":"090-0000-0001","phone_number2":"090-1234-5678-9012345"}`, msgPhoneShape},
		{"連絡先2に数字とハイフン以外", `{"phone_number1":"090-0000-0001","phone_number2":"abc"}`, msgPhoneShape},
	}
	for _, c := range cases {
		body := expectStatus(t, send(t, h, g, "POST", "/api/guardian/contact", c.body), http.StatusBadRequest)
		if !strings.Contains(body, c.message) {
			t.Fatalf("%s: 文言が違う: %s", c.name, body)
		}
	}
	if p1, p2 := phonesOf(t, a, "G001"); p1 != "090-0000-0001" || p2 != "" {
		t.Fatalf("誤りのあるものが保存された: %s %s", p1, p2)
	}
	if n := len(contactLogs(t, a)); n != 0 {
		t.Fatalf("断ったのに操作ログが残った: %d 件", n)
	}
}

func TestGuardianContactSaveAndLog(t *testing.T) {
	a, h := newTestApp(t)
	g := loginAs(a, accGuardian, "guardian")

	// 20文字は保存できる。応答は保護者の行。連絡先2は空なら null
	body := expectStatus(t, send(t, h, g, "POST", "/api/guardian/contact", `{"phone_number1":" 090-1234-5678-901234 ","phone_number2":""}`), http.StatusOK)
	var res struct {
		GuardianID   string  `json:"guardian_id"`
		AccountID    int64   `json:"account_id"`
		PhoneNumber1 string  `json:"phone_number1"`
		PhoneNumber2 *string `json:"phone_number2"`
	}
	if err := json.Unmarshal([]byte(body), &res); err != nil {
		t.Fatal(err)
	}
	if res.GuardianID != "G001" || res.AccountID != accGuardian || res.PhoneNumber1 != "090-1234-5678-901234" || res.PhoneNumber2 != nil {
		t.Fatalf("応答が違う: %s", body)
	}
	if p1, p2 := phonesOf(t, a, "G001"); p1 != "090-1234-5678-901234" || p2 != "" {
		t.Fatalf("保存された値が違う: %s %s", p1, p2)
	}
	var isNull int
	a.db.QueryRow(`SELECT phone_number2 IS NULL FROM m_guardian WHERE guardian_id = 'G001'`).Scan(&isNull)
	if isNull != 1 {
		t.Fatal("連絡先2が空なのに null になっていない")
	}

	// 操作ログ：7・2（m_guardian、target_id は保護者のアカウント）。変わった項目だけを前後に残す
	logs := contactLogs(t, a)
	if len(logs) != 1 {
		t.Fatalf("操作ログが %d 件: %v", len(logs), logs)
	}
	if logs[0][0] != "6/7/2/6" || logs[0][2] != `{"連絡先1":"090-0000-0001"}` || logs[0][3] != `{"連絡先1":"090-1234-5678-901234"}` {
		t.Fatalf("操作ログが違う: %v", logs[0])
	}

	// 連絡先2を入れる。変わったのは連絡先2だけ（変更前は null）
	expectStatus(t, send(t, h, g, "POST", "/api/guardian/contact", `{"phone_number1":"090-1234-5678-901234","phone_number2":"03-1111-2222"}`), http.StatusOK)
	logs = contactLogs(t, a)
	if len(logs) != 2 || logs[0][2] != `{"連絡先2":null}` || logs[0][3] != `{"連絡先2":"03-1111-2222"}` {
		t.Fatalf("連絡先2だけの操作ログが違う: %v", logs)
	}

	// 変わらないときは残さない
	expectStatus(t, send(t, h, g, "POST", "/api/guardian/contact", `{"phone_number1":"090-1234-5678-901234","phone_number2":"03-1111-2222"}`), http.StatusOK)
	if n := len(contactLogs(t, a)); n != 2 {
		t.Fatalf("変わらないのに操作ログが増えた: %d 件", n)
	}

	// 自分の行だけ。ほかの保護者の連絡先は変わらない
	if p1, _ := phonesOf(t, a, "G002"); p1 != "090-0000-0002" {
		t.Fatalf("ほかの保護者の連絡先が変わった: %s", p1)
	}
}

// 連絡先は GET /api/me に、保護者のときだけ添える（ダイアログの初期値）。職員には添えない
func TestMeCarriesGuardianContact(t *testing.T) {
	a, h := newTestApp(t)
	var me map[string]any
	rec := send(t, h, loginAs(a, accGuardian, "guardian"), "GET", "/api/me", "")
	if err := json.Unmarshal([]byte(expectStatus(t, rec, http.StatusOK)), &me); err != nil {
		t.Fatal(err)
	}
	if me["phone_number1"] != "090-0000-0001" {
		t.Fatalf("連絡先1が無い: %v", me)
	}
	if _, has := me["phone_number2"]; has {
		t.Fatalf("連絡先2が空なのに添えている: %v", me)
	}
	send(t, h, loginAs(a, accGuardian, "guardian"), "POST", "/api/guardian/contact", `{"phone_number1":"090-0000-0001","phone_number2":"03-0000-0000"}`)
	rec = send(t, h, loginAs(a, accGuardian, "guardian"), "GET", "/api/me", "")
	me = map[string]any{}
	json.Unmarshal(rec.Body.Bytes(), &me)
	if me["phone_number2"] != "03-0000-0000" {
		t.Fatalf("連絡先2が返らない: %v", me)
	}
	var staff map[string]any
	rec = send(t, h, loginAs(a, accTeacher, "staff"), "GET", "/api/me", "")
	json.Unmarshal(rec.Body.Bytes(), &staff)
	if _, has := staff["phone_number1"]; has {
		t.Fatalf("職員に連絡先を添えている: %v", staff)
	}
}

// 新規登録：連絡先1は必須。数字とハイフンで20文字以内。保存される
func TestSignUpGuardianPhones(t *testing.T) {
	a, h := newTestApp(t)
	code := issueCodeFor(t, a, h, "C007")
	rejected := []struct {
		name    string
		fields  map[string]any
		message string
	}{
		{"連絡先1が無い", map[string]any{"phone_number1": nil}, msgPhone1Missing},
		{"連絡先1が空", map[string]any{"phone_number1": ""}, msgPhone1Missing},
		{"連絡先1が21文字", map[string]any{"phone_number1": "090-1234-5678-9012345"}, msgPhoneShape},
		{"連絡先1に数字とハイフン以外", map[string]any{"phone_number1": "090-abcd-5678"}, msgPhoneShape},
		{"連絡先2が形の誤り", map[string]any{"phone_number2": "abc"}, msgPhoneShape},
	}
	for _, c := range rejected {
		body := expectStatus(t, signUpWith(t, h, code, c.fields), http.StatusBadRequest)
		if !strings.Contains(body, c.message) {
			t.Fatalf("%s: 文言が違う: %s", c.name, body)
		}
		if codeStatusOf(t, a, code) != "1" {
			t.Fatalf("%s: 招待コードを使ってしまった", c.name)
		}
	}
	expectStatus(t, signUpWith(t, h, code, map[string]any{"phone_number1": "090-1234-5678-901234", "phone_number2": " 03-1111-2222 "}), http.StatusOK)
	var p1, p2 string
	if err := a.db.QueryRow(`SELECT g.phone_number1, g.phone_number2 FROM m_guardian g JOIN m_account a ON a.account_id = g.account_id
		WHERE a.email = 'signup.test@example.jp'`).Scan(&p1, &p2); err != nil {
		t.Fatal(err)
	}
	if p1 != "090-1234-5678-901234" || p2 != "03-1111-2222" {
		t.Fatalf("登録した連絡先が保存されていない: %s %s", p1, p2)
	}
}

// 新規登録：連絡先2は任意（空なら null）
func TestSignUpGuardianPhone2Optional(t *testing.T) {
	a, h := newTestApp(t)
	code := issueCodeFor(t, a, h, "C007")
	expectStatus(t, signUpWith(t, h, code, nil), http.StatusOK)
	var isNull int
	if err := a.db.QueryRow(`SELECT g.phone_number2 IS NULL FROM m_guardian g JOIN m_account a ON a.account_id = g.account_id
		WHERE a.email = 'signup.test@example.jp'`).Scan(&isNull); err != nil || isNull != 1 {
		t.Fatalf("連絡先2が null でない: %v %d", err, isNull)
	}
}

// 規約に同意しない文言は、利用規約とプライバシーポリシーの両方に同意しないと登録できないことを示す（基本設計書「メッセージ一覧」(4-12)）
func TestSignUpNotAgreedMessage(t *testing.T) {
	a, h := newTestApp(t)
	code := issueCodeFor(t, a, h, "C007")
	body := expectStatus(t, signUpWith(t, h, code, map[string]any{"terms_agreed": false}), http.StatusBadRequest)
	if !strings.Contains(body, "利用規約とプライバシーポリシーに同意いただけない場合、ご利用いただけません。") {
		t.Fatalf("文言が違う: %s", body)
	}
}

// GET /api/terms は、同じ版の2つの文書（利用規約・プライバシーポリシー）を documents に添える。従来の項目（利用規約）はそのまま
func TestCurrentTermsCarriesBothDocuments(t *testing.T) {
	_, h := newTestApp(t)
	var res struct {
		TermsVersion string `json:"terms_version"`
		DocumentType string `json:"document_type"`
		Body         string `json:"body"`
		Documents    []struct {
			DocumentType string `json:"document_type"`
			TermsVersion string `json:"terms_version"`
			Body         string `json:"body"`
		} `json:"documents"`
	}
	rec := send(t, h, nil, "GET", "/api/terms", "")
	if err := json.Unmarshal([]byte(expectStatus(t, rec, http.StatusOK)), &res); err != nil {
		t.Fatal(err)
	}
	if res.DocumentType != "1" || res.Body == "" {
		t.Fatalf("従来の項目（利用規約）が変わった: %+v", res)
	}
	if len(res.Documents) != 2 || res.Documents[0].DocumentType != "1" || res.Documents[1].DocumentType != "2" {
		t.Fatalf("2つの文書が返らない: %+v", res.Documents)
	}
	for _, d := range res.Documents {
		if d.TermsVersion != res.TermsVersion || d.Body == "" {
			t.Fatalf("同じ版の本文でない: %+v", d)
		}
	}
}

// 新規登録の「ログイン状態を保持する」（画面詳細図「新規登録画面（保護者）」(2-3) 項目16）は、登録を終えたログインに当てる。
// 付けたときだけ Cookie の保存期間が auth.remember_days（30日）になる
func TestSignUpRemember(t *testing.T) {
	a, h := newTestApp(t)
	maxAgeOf := func(rec interface{ Result() *http.Response }) int {
		for _, c := range rec.Result().Cookies() {
			if c.Name == sessionCookie {
				return c.MaxAge
			}
		}
		t.Fatal("セッションの Cookie が無い")
		return 0
	}
	code := issueCodeFor(t, a, h, "C007")
	rec := signUpWith(t, h, code, map[string]any{"remember": true})
	expectStatus(t, rec, http.StatusOK)
	if got := maxAgeOf(rec); got != 30*24*60*60 {
		t.Fatalf("保持を付けたときの Cookie の保存期間 = %d 秒, want 30日", got)
	}
	code2 := issueCodeFor(t, a, h, "C008")
	rec = signUpWith(t, h, code2, map[string]any{"remember": false, "email": "signup.test2@example.jp"})
	expectStatus(t, rec, http.StatusOK)
	if got := maxAgeOf(rec); got != 0 {
		t.Fatalf("保持を付けないときの Cookie の保存期間 = %d, want 0（ブラウザを閉じるまで）", got)
	}
}
