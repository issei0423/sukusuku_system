package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"testing"
)

/*
フリーの職員（担当クラスの無い一般）は、どのクラスの午睡チェックでも開始・記録（確認・ねた・おきた・対象外・異常時の記録）ができる
（GitHub Issue #437、2026-12-04 持ち主の判断。基本設計書「午睡チェックの実施」(4-7)）。担任は自クラスだけ。
保存した記録を直す規則（その日は担任と管理者、翌日以降は管理者）は変えない。ほかの機能（日誌など）へは広げない。
モックの同じ観点は web/tests/napFreeStaff.test.ts
*/
func TestFreeStaffCanStartAndRecordNap(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, accTeacher, "staff") // さくら組の担任
	// ひまわり組の担任（久保田 S005）の担任クラスを外して、フリーにする
	if _, err := a.db.Exec(`UPDATE t_class_staff SET class_id = 11 WHERE staff_id = 'S005'`); err != nil {
		t.Fatal(err)
	}
	free := loginAs(a, accOtherTeacher, "staff")
	s := startOwnNap(t, h, suzuki) // さくら組の実施中（C001〜C003 はさくら組）
	sess := "/api/nap/session/" + itoa(s.NapSessionID)

	t.Run("ほかのクラスの実施へ確認の記録を付けられる", func(t *testing.T) {
		call(t, h, free, "POST", sess+"/records",
			`{"child_id":"C001","body_position":"1","breathing":"1","complexion":"1","temperature":null}`)
		var staff string
		if err := a.db.QueryRow(`SELECT staff_id FROM t_nap_record WHERE nap_session_id = ? AND child_id = 'C001' ORDER BY nap_record_id DESC LIMIT 1`,
			s.NapSessionID).Scan(&staff); err != nil || staff != "S005" {
			t.Fatalf("記録した職員 = %q (%v), want S005", staff, err)
		}
		// その実施のクラスの園児でなければ、フリーでも付けられない
		expectStatus(t, request(t, h, free, "POST", sess+"/records",
			`{"child_id":"C013","body_position":"1","breathing":"1","complexion":"1","temperature":null}`), http.StatusBadRequest)
	})

	t.Run("ねた・体温・おきた・対象外とその取り消しができる", func(t *testing.T) {
		var sleep napSleepOut
		if err := json.Unmarshal(call(t, h, free, "POST", sess+"/sleeps", `{"child_id":"C001"}`).Body.Bytes(), &sleep); err != nil {
			t.Fatal(err)
		}
		call(t, h, free, "POST", "/api/nap/sleeps/"+itoa(sleep.ID)+"/temperature", `{"sleep_temperature":36.8}`)
		call(t, h, free, "POST", "/api/nap/sleeps/"+itoa(sleep.ID)+"/wake", "")
		var ex napExclusionOut
		if err := json.Unmarshal(call(t, h, free, "POST", sess+"/exclusions", `{"child_id":"C008","reason":"1"}`).Body.Bytes(), &ex); err != nil {
			t.Fatal(err)
		}
		call(t, h, free, "POST", "/api/nap/exclusions/"+itoa(ex.ID)+"/cancel", "")
	})

	t.Run("異常時の記録を付けられる", func(t *testing.T) {
		call(t, h, free, "POST", sess+"/abnormals",
			`{"child_id":"C003","found_at":"`+today()+`T00:00:00","situation":"顔色がやや紅潮","response":"別室で休ませた"}`)
		var staff string
		if err := a.db.QueryRow(`SELECT staff_id FROM t_nap_abnormal WHERE child_id = 'C003' ORDER BY nap_abnormal_id DESC LIMIT 1`).Scan(&staff); err != nil || staff != "S005" {
			t.Fatalf("記録した職員 = %q (%v), want S005", staff, err)
		}
	})

	t.Run("保存した記録を直すのは、担任と管理者のまま（フリーは直せない）", func(t *testing.T) {
		var recordID int64
		if err := a.db.QueryRow(`SELECT nap_record_id FROM t_nap_record WHERE nap_session_id = ? AND child_id = 'C001' ORDER BY nap_record_id DESC LIMIT 1`,
			s.NapSessionID).Scan(&recordID); err != nil {
			t.Fatal(err)
		}
		expectStatus(t, request(t, h, free, "POST", "/api/nap/records/"+itoa(recordID)+"/correct",
			`{"complexion":"3","reason":"顔色を見直した"}`), http.StatusForbidden)
	})

	t.Run("ほかのクラスの実施を開始し、終了できる。開始は当日だけ", func(t *testing.T) {
		var m NapSession
		if err := json.Unmarshal(call(t, h, free, "POST", "/api/nap/session", `{"class_id":3}`).Body.Bytes(), &m); err != nil {
			t.Fatal(err)
		}
		if m.ClassID != 3 || m.StartedStaffID != "S005" {
			t.Fatalf("開始した実施 = %+v", m)
		}
		call(t, h, free, "POST", "/api/nap/session/"+itoa(m.NapSessionID)+"/end", "")
		var ended sql.NullString
		a.db.QueryRow(`SELECT ended_staff_id FROM t_nap_session WHERE nap_session_id = ?`, m.NapSessionID).Scan(&ended)
		if ended.String != "S005" {
			t.Fatalf("終了した職員 = %q, want S005", ended.String)
		}
		expectStatus(t, request(t, h, free, "POST", "/api/nap/session", `{"class_id":3,"date":"2000-01-01"}`), http.StatusBadRequest)
		// 今年度に無いクラスは扱えない
		expectStatus(t, request(t, h, free, "POST", "/api/nap/session", `{"class_id":11}`), http.StatusForbidden)
	})

	t.Run("広げたのは午睡チェックだけ（canUseClass はフリーに広げない）", func(t *testing.T) {
		if a.canUseClass(&SessionUser{Role: roleGeneralStaff}, 1) {
			t.Fatal("canUseClass がフリーに広がっています")
		}
	})
}

// 担任（担当クラスのある一般）は、これまでどおり自クラスだけ。ほかのクラスの開始・記録・ねた・終了はできない
func TestClassStaffNapStaysOwnClass(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, accTeacher, "staff")
	kubota := loginAs(a, accOtherTeacher, "staff") // ひまわり組の担任
	s := startOwnNap(t, h, suzuki)
	sess := "/api/nap/session/" + itoa(s.NapSessionID)
	expectStatus(t, request(t, h, kubota, "POST", "/api/nap/session", `{"class_id":3}`), http.StatusForbidden)
	expectStatus(t, request(t, h, kubota, "POST", sess+"/records",
		`{"child_id":"C001","body_position":"1","breathing":"1","complexion":"1","temperature":null}`), http.StatusForbidden)
	expectStatus(t, request(t, h, kubota, "POST", sess+"/sleeps", `{"child_id":"C001"}`), http.StatusForbidden)
	expectStatus(t, request(t, h, kubota, "POST", sess+"/end", ""), http.StatusForbidden)
}

/*
異常時の記録の一覧は、フリーは在籍中の全園児ぶんを読める（canReadChild。GitHub Issue #437、2026-12-04 持ち主の判断）。
担任はほかのクラスのものを見られないまま。ヒヤリハットの起票は広げない（フリーは起票できない）。
モックの同じ観点は web/tests/napFreeStaff.test.ts
*/
func TestFreeStaffReadsAbnormalListOfEveryClass(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, accTeacher, "staff") // さくら組の担任
	kubota := loginAs(a, accOtherTeacher, "staff")
	list := func(c *http.Cookie) map[string]bool {
		var rows []struct {
			ChildID string `json:"child_id"`
		}
		if err := json.Unmarshal(call(t, h, c, "GET", "/api/nap/abnormals", "").Body.Bytes(), &rows); err != nil {
			t.Fatal(err)
		}
		out := map[string]bool{}
		for _, r := range rows {
			out[r.ChildID] = true
		}
		return out
	}
	// ひまわり組（C013）の園児の異常時の記録を足す（デモの記録はさくら組の園児）
	if _, err := a.db.Exec(`INSERT INTO t_nap_abnormal (nap_session_id, child_id, found_at, recorded_at, situation, response, staff_id, diary_id)
		VALUES (4, 'C013', ?, ?, '状況', '対応', 'S005', NULL)`, now(), now()); err != nil {
		t.Fatal(err)
	}
	own := list(suzuki)
	if !own["C005"] || own["C013"] {
		t.Fatalf("担任（さくら組）の一覧 = %v, want さくら組の園児だけ", own)
	}
	if got := list(kubota); !got["C013"] || got["C005"] {
		t.Fatalf("担任（ひまわり組）の一覧 = %v, want ひまわり組の園児だけ", got)
	}
	// 久保田をフリーにする
	if _, err := a.db.Exec(`UPDATE t_class_staff SET class_id = 11 WHERE staff_id = 'S005'`); err != nil {
		t.Fatal(err)
	}
	if got := list(kubota); !got["C005"] || !got["C013"] {
		t.Fatalf("フリーの一覧 = %v, want 全クラスの園児", got)
	}
	// ヒヤリハットの起票は広げない（さくら組の C005 の記録は未起票）
	expectStatus(t, request(t, h, kubota, "POST", "/api/nap/abnormals/2/incident", ""), http.StatusForbidden)
}
