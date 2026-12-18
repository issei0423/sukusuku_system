package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"log"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
)

// GET /api/children/{childID}/guardians（詳細設計書「保護者と連絡順（職員）」(4-16) (2)）。
// 職員だけ。一般は自クラスの園児だけ。終了の紐づけも含め、並びは contact_order、guardian_id
func TestChildGuardiansScopeAndShape(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	teacher := loginAs(a, accTeacher, "staff")           // さくら組
	otherTeacher := loginAs(a, accOtherTeacher, "staff") // ひまわり組
	guardian := loginAs(a, accGuardian, "guardian")      // C001 の保護者

	decode := func(body string) []ChildGuardian {
		var rows []ChildGuardian
		if err := json.Unmarshal([]byte(body), &rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}

	t.Run("担任は自クラスの園児の保護者を読める", func(t *testing.T) {
		rows := decode(expectStatus(t, request(t, h, teacher, "GET", "/api/children/C001/guardians", ""), http.StatusOK))
		if len(rows) != 1 || rows[0].GuardianID != "G001" || rows[0].GuardianName != "西田 拓也" || rows[0].Relationship != "父" ||
			rows[0].LinkStatus != "1" || rows[0].ContactOrder != 1 {
			t.Fatalf("rows = %+v", rows)
		}
		if rows[0].PhoneNumber1 == nil || *rows[0].PhoneNumber1 != "090-0000-0001" || rows[0].PhoneNumber2 != nil {
			t.Errorf("電話番号 = %v / %v", rows[0].PhoneNumber1, rows[0].PhoneNumber2)
		}
	})
	t.Run("終了の紐づけも含め、電話番号の空は null", func(t *testing.T) {
		body := expectStatus(t, request(t, h, admin, "GET", "/api/children/C003/guardians", ""), http.StatusOK)
		rows := decode(body)
		if len(rows) != 1 || rows[0].GuardianID != "G003" || rows[0].LinkStatus != "2" {
			t.Fatalf("rows = %+v", rows)
		}
		if rows[0].PhoneNumber1 != nil || rows[0].PhoneNumber2 == nil || *rows[0].PhoneNumber2 != "090-0000-0003" {
			t.Errorf("電話番号 = %v / %v", rows[0].PhoneNumber1, rows[0].PhoneNumber2)
		}
		if !strings.Contains(body, `"phone_number1":null`) {
			t.Errorf("空の電話番号は null で返す: %s", body)
		}
	})
	t.Run("並びは連絡順、保護者の ID", func(t *testing.T) {
		a.db.Exec(`INSERT INTO t_guardian_child (guardian_id, child_id, relationship, link_status, linked_at, contact_order)
			VALUES ('G002','C001','母','1','2026-01-01T09:00:00',1), ('G004','C001','祖母','1','2026-01-01T09:00:00',2)`)
		a.db.Exec(`UPDATE t_guardian_child SET contact_order = 3 WHERE guardian_id = 'G001' AND child_id = 'C001'`)
		rows := decode(expectStatus(t, request(t, h, admin, "GET", "/api/children/C001/guardians", ""), http.StatusOK))
		var ids []string
		for _, r := range rows {
			ids = append(ids, r.GuardianID)
		}
		if strings.Join(ids, ",") != "G002,G004,G001" {
			t.Errorf("並び = %v", ids)
		}
	})
	t.Run("管理者は全園児", func(t *testing.T) {
		expectStatus(t, request(t, h, admin, "GET", "/api/children/C013/guardians", ""), http.StatusOK)
	})
	t.Run("ほかのクラスの一般と保護者は 403", func(t *testing.T) {
		for name, c := range map[string]*http.Cookie{"ほかのクラスの担任": otherTeacher, "保護者（自分の子でも）": guardian} {
			rec := request(t, h, c, "GET", "/api/children/C001/guardians", "")
			if rec.Code != http.StatusForbidden {
				t.Errorf("%s: status = %d, want 403: %s", name, rec.Code, rec.Body.String())
			}
		}
		rec := request(t, h, otherTeacher, "GET", "/api/children/C001/guardians", "")
		if !strings.Contains(rec.Body.String(), "この園児を参照する権限がありません") {
			t.Errorf("文言: %s", rec.Body.String())
		}
		if rec := request(t, h, teacher, "GET", "/api/children/C013/guardians", ""); rec.Code != http.StatusForbidden {
			t.Errorf("さくら組の担任がひまわり組の園児: status = %d", rec.Code)
		}
	})
	t.Run("園児の取得は広げない（保護者の電話番号を載せない）", func(t *testing.T) {
		body := expectStatus(t, request(t, h, teacher, "GET", "/api/children/C001", ""), http.StatusOK)
		if strings.Contains(body, "phone_number") {
			t.Errorf("GET /api/children/{childID} に電話番号が載っている: %s", body)
		}
	})
}

// 以前の DB（電話番号が1列）を新しい形へ移す。何度動いても同じで、空の行はログへ一覧で出す
func TestEnsureGuardianPhonesMigratesOldColumn(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, q := range []string{
		`CREATE TABLE m_guardian (guardian_id TEXT PRIMARY KEY, account_id INTEGER NOT NULL UNIQUE, guardian_name TEXT NOT NULL,
			phone_number TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
		`INSERT INTO m_guardian VALUES ('G001', 1, 'あ', '090-0000-0001', 't', 't'), ('G002', 2, 'い', NULL, 't', 't'), ('G003', 3, 'う', '', 't', 't')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(log.Writer())
	for i := 0; i < 2; i++ { // 2 回目は何も変えない
		if err := ensureGuardianPhones(db); err != nil {
			t.Fatalf("%d 回目: %v", i+1, err)
		}
	}
	var p1, p2 sql.NullString
	if err := db.QueryRow(`SELECT phone_number1, phone_number2 FROM m_guardian WHERE guardian_id = 'G001'`).Scan(&p1, &p2); err != nil {
		t.Fatal(err)
	}
	if p1.String != "090-0000-0001" || p2.Valid {
		t.Errorf("移したあとの電話番号 = %v / %v", p1, p2)
	}
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('m_guardian') WHERE name = 'phone_number'`).Scan(&n)
	if n != 0 {
		t.Error("古い列 phone_number が残っている")
	}
	var notNull int
	db.QueryRow(`SELECT "notnull" FROM pragma_table_info('m_guardian') WHERE name = 'phone_number1'`).Scan(&notNull)
	if notNull != 0 {
		t.Error("phone_number1 に NOT NULL を付けない")
	}
	if !strings.Contains(buf.String(), "G002, G003") || strings.Contains(buf.String(), "G001") {
		t.Errorf("空の行の一覧がログに出ていない: %q", buf.String())
	}
}
