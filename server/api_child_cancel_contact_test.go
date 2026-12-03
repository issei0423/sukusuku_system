package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// 連絡帳の記録（家庭から・出来事・園から・写真の写っている子・保護者が開いた時刻）が紐づく園児は、取り消せない
// （基本設計書「園児情報の取消（誤登録の削除）」(4-4)「連絡帳・日誌・…のいずれの記録も紐づいていないこと」。GitHub Issue #421）。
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
		{"家庭から", `INSERT INTO t_contact_home (child_id, contact_date, guardian_id, submitted_at, created_at, updated_at)
			VALUES (?, '2026-09-01', 'G001', '` + ts + `', '` + ts + `', '` + ts + `')`, nil},
		{"出来事", `INSERT INTO t_contact_event (child_id, class_id, contact_date, event_type, recorded_at, toilet_label, staff_id, created_at, updated_at)
			VALUES (?, 1, '2026-09-01', '2', '` + ts + `', 'おしっこ', 'S003', '` + ts + `', '` + ts + `')`, nil},
		{"園から", `INSERT INTO t_contact_facility (child_id, class_id, contact_date, body, staff_id, recorded_at, created_at, updated_at)
			VALUES (?, 1, '2026-09-01', 'ようす', 'S003', '` + ts + `', '` + ts + `', '` + ts + `')`, nil},
		// 午睡チェックのねた・おきた（t_nap_sleep）。連絡帳ではないが、同じ「記録が紐づく園児は取り消せない」の確かめ（GitHub Issue #421 の続き）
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

	t.Run("写真の写っている子として紐づく園児は、取り消せない", func(t *testing.T) {
		id := "C959"
		call(t, h, admin, "POST", "/api/children", strings.ReplaceAll(newChildBody, "C901", id))
		res, err := a.db.Exec(`INSERT INTO t_contact_photo (class_id, contact_date, file_path, file_type, file_size, staff_id, created_at)
			VALUES (1, '2026-09-01', 'x.jpg', 'image/jpeg', 1, 'S003', '` + ts + `')`)
		if err != nil {
			t.Fatal(err)
		}
		photoID, _ := res.LastInsertId()
		if _, err := a.db.Exec(`INSERT INTO t_contact_photo_child (contact_photo_id, child_id, consent_level) VALUES (?, ?, '1')`, photoID, id); err != nil {
			t.Fatal(err)
		}
		assertRemoveBlocked(t, a, h, admin, id)
	})

	t.Run("連絡帳の記録が無い園児は、取り消せる", func(t *testing.T) {
		id := "C958"
		call(t, h, admin, "POST", "/api/children", strings.ReplaceAll(newChildBody, "C901", id))
		call(t, h, admin, "DELETE", "/api/children/"+id, "")
		var deleted bool
		a.db.QueryRow(`SELECT is_deleted FROM m_child WHERE child_id = ?`, id).Scan(&deleted)
		if !deleted {
			t.Fatal("連絡帳の記録が無い園児が取り消されていない")
		}
	})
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
