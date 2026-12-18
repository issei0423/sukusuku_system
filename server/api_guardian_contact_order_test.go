package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

/*
連絡順を管理者が変える（POST /api/admin/guardian-links/contact-order）と、保護者アカウントの一覧の連絡順
典拠：詳細設計書「保護者と連絡順（職員）」(4-16) (1)、図/画面詳細図「保護者アカウント管理画面（管理者）」(7-8) 項目11、
     ナレッジ/決定事項.md 2026-12-11（1〜99 は【仮置き】）

権限の担保はサーバ側。モックの同じ観点は web/tests/guardianContactOrder.test.ts にある。
*/

// contactOrderOf は、紐づけの連絡順。行が無ければ 0
func contactOrderOf(t *testing.T, a *app, guardianID, childID string) int {
	t.Helper()
	var n int
	if err := a.db.QueryRow(`SELECT contact_order FROM t_guardian_child WHERE guardian_id = ? AND child_id = ?`, guardianID, childID).Scan(&n); err != nil {
		return 0
	}
	return n
}

// contactOrderLogs は、連絡順の変更の操作ログ（新しい順）。[機能/操作/対象の園児、変更前、変更後]
func contactOrderLogs(t *testing.T, a *app, childID string) [][3]string {
	t.Helper()
	rows, err := a.db.Query(`SELECT function_type || '/' || operation_type || '/' || IFNULL(target_child_id, ''),
		IFNULL(before_value, ''), IFNULL(after_value, '') FROM t_operation_log
		WHERE target_table = 't_guardian_child' AND before_value LIKE '%連絡順%' AND target_child_id = ? ORDER BY operation_log_id DESC`, childID)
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

func TestGuardianContactOrderAdminOnly(t *testing.T) {
	a, h := newTestApp(t)
	body := `{"guardian_id":"G001","child_id":"C001","contact_order":5}`
	for _, c := range []struct {
		name string
		ck   *http.Cookie
	}{
		{"担任", loginAs(a, accTeacher, "staff")},
		{"保護者", loginAs(a, accGuardian, "guardian")},
	} {
		rec := send(t, h, c.ck, "POST", "/api/admin/guardian-links/contact-order", body)
		expectStatus(t, rec, http.StatusForbidden)
		if got := contactOrderOf(t, a, "G001", "C001"); got != 1 {
			t.Errorf("%s: 連絡順が書き換わった: %d", c.name, got)
		}
	}
	expectStatus(t, send(t, h, nil, "POST", "/api/admin/guardian-links/contact-order", body), http.StatusUnauthorized)
	if logs := contactOrderLogs(t, a, "C001"); len(logs) != 0 {
		t.Errorf("断った操作がログに残った: %v", logs)
	}
}

func TestGuardianContactOrderUpdatesAndLogs(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")

	body := expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G001","child_id":"C001","contact_order":3}`), http.StatusOK)
	if !strings.Contains(body, `"ok":true`) {
		t.Errorf("応答 = %s", body)
	}
	if got := contactOrderOf(t, a, "G001", "C001"); got != 3 {
		t.Fatalf("contact_order = %d, want 3", got)
	}
	logs := contactOrderLogs(t, a, "C001")
	if len(logs) != 1 || logs[0][0] != "7/2/C001" || logs[0][1] != `{"連絡順":1}` || logs[0][2] != `{"連絡順":3}` {
		t.Fatalf("操作ログ = %v", logs)
	}

	// 変わらなければログを残さない。範囲の端（1・99）は通る
	expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G001","child_id":"C001","contact_order":3}`), http.StatusOK)
	if n := len(contactOrderLogs(t, a, "C001")); n != 1 {
		t.Errorf("変わらないのにログが増えた: %d", n)
	}
	for _, v := range []string{"99", "1"} {
		expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
			`{"guardian_id":"G001","child_id":"C001","contact_order":`+v+`}`), http.StatusOK)
	}
	if got := contactOrderOf(t, a, "G001", "C001"); got != 1 {
		t.Errorf("contact_order = %d, want 1", got)
	}

	// 終了の紐づけも変えられる。重なりは拒まない（並びは contact_order、guardian_id）
	expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G003","child_id":"C003","contact_order":7}`), http.StatusOK)
	if got := contactOrderOf(t, a, "G003", "C003"); got != 7 {
		t.Errorf("終了の紐づけ: contact_order = %d, want 7", got)
	}
	a.db.Exec(`INSERT INTO t_guardian_child (guardian_id, child_id, relationship, link_status, linked_at, contact_order)
		VALUES ('G002','C001','母','1','2026-01-01T09:00:00',2)`)
	expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G001","child_id":"C001","contact_order":2}`), http.StatusOK)
	var rows []ChildGuardian
	if err := json.Unmarshal([]byte(expectStatus(t, send(t, h, admin, "GET", "/api/children/C001/guardians", ""), http.StatusOK)), &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].GuardianID != "G001" || rows[1].GuardianID != "G002" || rows[0].ContactOrder != 2 || rows[1].ContactOrder != 2 {
		t.Errorf("重なったときの並び = %+v", rows)
	}
}

func TestGuardianContactOrderValidation(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	for _, v := range []string{"0", "100", "-1", "1.5", `"3"`, "null", `"あ"`, "true"} {
		rec := send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
			`{"guardian_id":"G001","child_id":"C001","contact_order":`+v+`}`)
		b := expectStatus(t, rec, http.StatusBadRequest)
		if !strings.Contains(b, "連絡順は1〜99の数で入力してください。") {
			t.Errorf("%s: 文言 = %s", v, b)
		}
	}
	// 項目が無いときも同じ
	b := expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G001","child_id":"C001"}`), http.StatusBadRequest)
	if !strings.Contains(b, "連絡順は1〜99の数で入力してください。") {
		t.Errorf("項目なし: %s", b)
	}
	if got := contactOrderOf(t, a, "G001", "C001"); got != 1 {
		t.Errorf("断ったのに書き換わった: %d", got)
	}
	// 紐づけが無ければ 404
	b = expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G001","child_id":"C013","contact_order":2}`), http.StatusNotFound)
	if !strings.Contains(b, "紐づけが見つかりません") {
		t.Errorf("404 の文言 = %s", b)
	}
	if n := len(contactOrderLogs(t, a, "C001")) + len(contactOrderLogs(t, a, "C013")); n != 0 {
		t.Errorf("断った操作がログに残った: %d", n)
	}
}

func TestGuardianAccountsCarryContactOrder(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	expectStatus(t, send(t, h, admin, "POST", "/api/admin/guardian-links/contact-order",
		`{"guardian_id":"G001","child_id":"C001","contact_order":4}`), http.StatusOK)
	var rows []struct {
		Guardian struct {
			GuardianID string `json:"guardian_id"`
		} `json:"guardian"`
		Links []struct {
			ChildID      string `json:"child_id"`
			ContactOrder *int   `json:"contact_order"`
		} `json:"links"`
	}
	if err := json.Unmarshal([]byte(expectStatus(t, send(t, h, admin, "GET", "/api/admin/guardian-accounts", ""), http.StatusOK)), &rows); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, r := range rows {
		for _, l := range r.Links {
			if l.ContactOrder == nil {
				t.Errorf("%s・%s に contact_order が無い", r.Guardian.GuardianID, l.ChildID)
			}
			if r.Guardian.GuardianID == "G001" && l.ChildID == "C001" {
				found = true
				if l.ContactOrder == nil || *l.ContactOrder != 4 {
					t.Errorf("G001・C001 の contact_order = %v, want 4", l.ContactOrder)
				}
			}
		}
	}
	if !found {
		t.Error("G001・C001 の紐づけが一覧に無い")
	}
}
