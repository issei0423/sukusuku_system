package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// 連絡帳を保護者が開いた時刻（t_contact_read）と、午睡チェックのねた・おきた（t_nap_sleep）が紐づく園児は、取り消せない
// （基本設計書「園児情報の取消（誤登録の削除）」(4-4)「連絡帳・日誌・午睡チェック・…のいずれの記録も紐づいていないこと」。GitHub Issue #421）。
// 家庭から・出来事・園から・写真に写った園児は、PR #425 の TestRemoveChildRequiresNoRecords（api_admin_checks_test.go）が確かめる。
// モック（web/src/api/mock.ts の childHasRecords）は web/tests/childMaster.test.ts で同じ観点を確かめる。
func TestRemoveChildBlockedByContactRecords(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	const ts = "2026-09-01T10:00:00"

	cases := []struct {
		name string
		sql  string // 園児 ID は最初の ? で受ける
		args func(id string) []any
	}{
		{"午睡チェックのねた・おきた", `INSERT INTO t_nap_sleep (nap_session_id, child_id, slept_at, slept_staff_id, created_at, updated_at)
			VALUES ((SELECT MIN(nap_session_id) FROM t_nap_session), ?, '2026-09-01T13:05:00', 'S003', '` + ts + `', '` + ts + `')`, nil},
		{"保護者が開いた時刻", `INSERT INTO t_contact_read (child_id, contact_date, account_id, read_at)
			VALUES (?, '2026-09-01', ?, '` + ts + `')`, func(id string) []any { return []any{id, int64(accAdmin)} }},
	}
	for i, c := range cases {
		t.Run(c.name+"が紐づく園児は、取り消せない。取り消せる園児の一覧にも出ない", func(t *testing.T) {
			id := "C95" + string(rune('1'+i))
			call(t, h, admin, "POST", "/api/children", strings.ReplaceAll(newChildBody, "C901", id))
			args := []any{id}
			if c.args != nil {
				args = c.args(id)
			}
			if _, err := a.db.Exec(c.sql, args...); err != nil {
				t.Fatal(err)
			}
			assertRemoveBlocked(t, a, h, admin, id)
		})
	}

}

// assertRemoveBlocked は、園児の取消が 400 で断られ、園児が残り、取り消せる園児の一覧にも出ないことを確かめる
func assertRemoveBlocked(t *testing.T, a *app, h http.Handler, admin *http.Cookie, id string) {
	t.Helper()
	body := expectStatus(t, request(t, h, admin, "DELETE", "/api/children/"+id, ""), http.StatusBadRequest)
	if !strings.Contains(body, "記録または保護者が紐づいている園児は取り消せません。在籍状態を変更してください。") {
		t.Fatalf("文言が違います: %s", body)
	}
	var deleted bool
	a.db.QueryRow(`SELECT is_deleted FROM m_child WHERE child_id = ?`, id).Scan(&deleted)
	if deleted {
		t.Fatalf("%s が取り消されている", id)
	}
	var ids []string
	if err := json.Unmarshal(call(t, h, admin, "GET", "/api/children/removable", "").Body.Bytes(), &ids); err != nil {
		t.Fatal(err)
	}
	for _, x := range ids {
		if x == id {
			t.Errorf("取り消せる園児の一覧に %s が出ている", id)
		}
	}
}
