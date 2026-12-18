package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
)

/*
 * 誤送信への対応の記録に、連絡帳の取り消しを載せる（GitHub Issue #454。受け入れテスト 03-031・03-032）
 * 典拠：図/画面詳細図「誤送信対応記録画面（管理者）」(4-4) 項目1・5・9・11、基本設計書「チャット」(5-6)（t_misdelivery_record）、
 *      詳細設計書「訂正・取り消し」(4-7 (2))・「変える表」(5-3)・「既存の DB の移し方」(5-4) の 10・11
 *
 * 画面側のモック（web/src/api/mock.ts の retractedWithoutRecord・addMisdeliveryRecord・cancelEvent・cancelFacility）の同じ観点は
 * web/tests/misdeliveryContact.test.ts にある。
 */

type misdeliveryPendingJSON struct {
	TargetType        string  `json:"target_type"`
	TargetID          int64   `json:"target_id"`
	ChatMessageID     *int64  `json:"chat_message_id"`
	RoomName          string  `json:"room_name"`
	PageDate          *string `json:"page_date"`
	ItemLabel         string  `json:"item_label"`
	SentAt            string  `json:"sent_at"`
	DeletedAt         *string `json:"deleted_at"`
	SenderName        string  `json:"sender_name"`
	ReadFamilyCount   int     `json:"read_family_count"`
	ReadGuardianCount int     `json:"read_guardian_count"`
}

func misdeliveryPendingList(t *testing.T, h http.Handler, admin *http.Cookie) []misdeliveryPendingJSON {
	t.Helper()
	var rows []misdeliveryPendingJSON
	if err := json.Unmarshal(call(t, h, admin, "GET", "/api/chat/misdelivery/pending", "").Body.Bytes(), &rows); err != nil {
		t.Fatal(err)
	}
	return rows
}

func misdeliveryPendingOf(rows []misdeliveryPendingJSON, typ string, id int64) *misdeliveryPendingJSON {
	for i := range rows {
		if rows[i].TargetType == typ && rows[i].TargetID == id {
			return &rows[i]
		}
	}
	return nil
}

// 連絡帳の出来事を取り消すと、「対応の記録がない取り消し」に種類 2 の行で出る。読んでいた家庭の数は取り消した時点のもので、
// 取り消したあとに開かれても変わらない。記録すると一覧から消え、記録済みへ移る。ダッシュボードの件数も同じ範囲を数える
func TestContactEventCancelAppearsInMisdelivery(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	teacher := loginAs(a, accTeacher, "staff")
	guardian := loginAs(a, accGuardian, "guardian")

	before := len(misdeliveryPendingList(t, h, admin))
	got := record(t, h, teacher, `{"child_id":"C001","event_type":"2","toilet_label":"おしっこ"}`)
	e := got.Events[0]
	call(t, h, guardian, "POST", "/api/contact/children/C001/read", `{"date":"`+today()+`"}`)
	call(t, h, teacher, "POST", "/api/contact/events/"+itoa(e.ID)+"/cancel", `{}`)

	// 取り消した時点の数が、取り消した行に残る
	var fam, gua sql.NullInt64
	a.db.QueryRow(`SELECT cancel_read_family_count, cancel_read_guardian_count FROM t_contact_event WHERE contact_event_id = ?`, e.ID).Scan(&fam, &gua)
	if !fam.Valid || fam.Int64 != 1 || !gua.Valid || gua.Int64 != 1 {
		t.Fatalf("取り消した行に残した数 = %v / %v, want 1 / 1", fam, gua)
	}
	// 取り消していない行は空のまま
	var other sql.NullInt64
	a.db.QueryRow(`SELECT cancel_read_family_count FROM t_contact_event WHERE is_deleted = 0 LIMIT 1`).Scan(&other)
	if other.Valid {
		t.Errorf("取り消していない行に数が入っている: %v", other)
	}

	rows := misdeliveryPendingList(t, h, admin)
	row := misdeliveryPendingOf(rows, "2", e.ID)
	if row == nil {
		t.Fatalf("連絡帳の取り消しが「対応の記録がない取り消し」に出ない: %+v", rows)
	}
	if row.ChatMessageID != nil || row.RoomName != "西田 太郎" || row.ItemLabel != "排せつ" || row.PageDate == nil || *row.PageDate != today() ||
		row.ReadFamilyCount != 1 || row.ReadGuardianCount != 1 || row.DeletedAt == nil || row.SenderName == "" {
		t.Errorf("行の中身: %+v", *row)
	}
	// 取り消したあとに開かれても、取り消した時点の数のまま（行に残した数を写す）
	a.db.Exec(`UPDATE t_contact_read SET read_at = ? WHERE child_id = 'C001'`, "2999-01-01T00:00:00")
	if r := misdeliveryPendingOf(misdeliveryPendingList(t, h, admin), "2", e.ID); r == nil || r.ReadFamilyCount != 1 {
		t.Errorf("取り消したあとに開かれて数が変わった: %+v", r)
	}

	// ダッシュボードの件数は一覧と同じ範囲
	var dash struct {
		Unrecorded int `json:"misdeliveryUnrecorded"`
	}
	decode(t, call(t, h, admin, "GET", "/api/dashboard/staff", ""), &dash)
	if dash.Unrecorded != before+1 {
		t.Errorf("ダッシュボードの件数 = %d, want %d", dash.Unrecorded, before+1)
	}

	// 一般は一覧も記録も 403
	expectStatus(t, request(t, h, teacher, "GET", "/api/chat/misdelivery/pending", ""), http.StatusForbidden)
	expectStatus(t, request(t, h, teacher, "POST", "/api/chat/misdelivery",
		`{"target_type":"2","target_id":`+itoa(e.ID)+`,"occurred_at":"2026-12-18T10:00:00","response":"x"}`), http.StatusForbidden)

	// 記録する。既読の有無は要求を読まず、システムが数えた家庭の数から入れる（要求は「読まれていない」と言っている）
	call(t, h, admin, "POST", "/api/chat/misdelivery",
		`{"target_type":"2","target_id":`+itoa(e.ID)+`,"occurred_at":"2026-12-18T10:00:00","was_read":false,"response":"家庭へ電話で説明した"}`)
	var typ string
	var tid, count int64
	var wasRead bool
	var chat sql.NullInt64
	if err := a.db.QueryRow(`SELECT target_type, target_id, chat_message_id, was_read, read_family_count FROM t_misdelivery_record
		WHERE target_type = '2'`).Scan(&typ, &tid, &chat, &wasRead, &count); err != nil {
		t.Fatal(err)
	}
	if typ != "2" || tid != e.ID || chat.Valid || !wasRead || count != 1 {
		t.Errorf("記録の行 = %s %d chat=%v was_read=%v count=%d", typ, tid, chat, wasRead, count)
	}
	if misdeliveryPendingOf(misdeliveryPendingList(t, h, admin), "2", e.ID) != nil {
		t.Errorf("記録したのに「対応の記録がない取り消し」に残っている")
	}
	var recs []struct {
		TargetType      string `json:"target_type"`
		TargetID        int64  `json:"target_id"`
		RoomName        string `json:"room_name"`
		ReadFamilyCount int    `json:"read_family_count"`
		Response        string `json:"response"`
	}
	json.Unmarshal(call(t, h, admin, "GET", "/api/chat/misdelivery", "").Body.Bytes(), &recs)
	found := false
	for _, r := range recs {
		if r.TargetType == "2" && r.TargetID == e.ID {
			found = r.RoomName == "西田 太郎" && r.ReadFamilyCount == 1 && r.Response == "家庭へ電話で説明した"
		}
	}
	if !found {
		t.Errorf("記録済みに連絡帳の行が出ない: %+v", recs)
	}
	decode(t, call(t, h, admin, "GET", "/api/dashboard/staff", ""), &dash)
	if dash.Unrecorded != before {
		t.Errorf("記録したあとのダッシュボードの件数 = %d, want %d", dash.Unrecorded, before)
	}
}

// 園からの取り消しは種類 4。列を足す前に取り消した行（取り消した時点の数が空）は、取り消した時刻までの t_contact_read で数え直し、
// 取り消したあとに開かれた分は数えない。数え直せなければ 0
func TestContactFacilityCancelAppearsInMisdelivery(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	teacher := loginAs(a, accTeacher, "staff")
	guardian := loginAs(a, accGuardian, "guardian")

	var f facilityResp
	decode(t, call(t, h, teacher, "PUT", "/api/contact/children/C001/facility", `{"body":"今日も一日ありがとうございました。"}`), &f)
	call(t, h, guardian, "POST", "/api/contact/children/C001/read", `{"date":"`+today()+`"}`)
	call(t, h, teacher, "POST", "/api/contact/facility/"+itoa(f.ID)+"/cancel", `{}`)

	row := misdeliveryPendingOf(misdeliveryPendingList(t, h, admin), "4", f.ID)
	if row == nil || row.ItemLabel != "園から" || row.RoomName != "西田 太郎" || row.ReadFamilyCount != 1 || row.ReadGuardianCount != 1 {
		t.Fatalf("園からの行: %+v", row)
	}

	// 列を足す前に取り消した行：数が空。取り消した時刻までの既読は数え、あとの既読は数えない
	a.db.Exec(`UPDATE t_contact_facility SET cancel_read_family_count = NULL, cancel_read_guardian_count = NULL WHERE contact_facility_id = ?`, f.ID)
	var cancelledAt string
	a.db.QueryRow(`SELECT updated_at FROM t_contact_facility WHERE contact_facility_id = ?`, f.ID).Scan(&cancelledAt)
	a.db.Exec(`UPDATE t_contact_read SET read_at = ? WHERE child_id = 'C001'`, cancelledAt)
	if r := misdeliveryPendingOf(misdeliveryPendingList(t, h, admin), "4", f.ID); r == nil || r.ReadFamilyCount != 1 || r.ReadGuardianCount != 1 {
		t.Errorf("数え直し（取り消した時刻と同じ既読）: %+v", r)
	}
	a.db.Exec(`UPDATE t_contact_read SET read_at = '2999-01-01T00:00:00' WHERE child_id = 'C001'`)
	if r := misdeliveryPendingOf(misdeliveryPendingList(t, h, admin), "4", f.ID); r == nil || r.ReadFamilyCount != 0 {
		t.Errorf("取り消したあとに開かれた分を数えている: %+v", r)
	}
	a.db.Exec(`DELETE FROM t_contact_read WHERE child_id = 'C001'`)
	if r := misdeliveryPendingOf(misdeliveryPendingList(t, h, admin), "4", f.ID); r == nil || r.ReadFamilyCount != 0 {
		t.Errorf("数え直せないとき 0 にならない: %+v", r)
	}

	// 記録すると、そのときの数（数え直した 0）が行に入り、既読なしになる
	call(t, h, admin, "POST", "/api/chat/misdelivery",
		`{"target_type":"4","target_id":`+itoa(f.ID)+`,"occurred_at":"2026-12-18T10:00:00","response":"対応した"}`)
	var wasRead bool
	var count int
	a.db.QueryRow(`SELECT was_read, read_family_count FROM t_misdelivery_record WHERE target_type = '4'`).Scan(&wasRead, &count)
	if wasRead || count != 0 {
		t.Errorf("読まれていない取り消しの記録: was_read=%v count=%d", wasRead, count)
	}
}

// 記録の要求の検査：種類は 1〜4、対象が無ければ 404。chat_message_id だけの要求は種類 1 として読む。
// 既読の有無は要求でなくシステムが入れる
func TestAddMisdeliveryRecordTargets(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	suzuki := loginAs(a, 3, "staff")
	body := func(typ string, id int64) string {
		return `{"target_type":"` + typ + `","target_id":` + itoa(id) + `,"occurred_at":"2026-12-18T10:00:00","response":"対応した"}`
	}
	expectStatus(t, request(t, h, admin, "POST", "/api/chat/misdelivery", body("9", 1)), http.StatusBadRequest)
	for _, typ := range []string{"1", "2", "3", "4"} {
		expectStatus(t, request(t, h, admin, "POST", "/api/chat/misdelivery", body(typ, 999999)), http.StatusNotFound)
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_misdelivery_record`).Scan(&n)
	if n != 1 { // デモデータの 1 件だけ
		t.Errorf("断った要求まで記録されている: %d 件", n)
	}

	id := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/3/messages", `{"body":"（誤送信）明日の持ち物"}`).Body)
	call(t, h, suzuki, "POST", "/api/chat/messages/"+itoa(id)+"/retract", "")
	// chat_message_id だけ（第2.x版の形）は種類 1
	call(t, h, admin, "POST", "/api/chat/misdelivery",
		`{"chat_message_id":`+itoa(id)+`,"occurred_at":"2026-12-18T10:00:00","was_read":true,"response":"送信者へ取り消しを依頼した"}`)
	var typ string
	var tid int64
	var chat sql.NullInt64
	var wasRead bool
	if err := a.db.QueryRow(`SELECT target_type, target_id, chat_message_id, was_read FROM t_misdelivery_record WHERE target_id = ?`, id).
		Scan(&typ, &tid, &chat, &wasRead); err != nil {
		t.Fatal(err)
	}
	if typ != "1" || tid != id || !chat.Valid || chat.Int64 != id {
		t.Errorf("種類 1 の行 = %s %d %v", typ, tid, chat)
	}
	if wasRead {
		t.Errorf("誰も読んでいないのに、要求の was_read=true が入っている")
	}
}

// 種類と対象の整合を、表の CHECK が守る（チャットは chat_message_id と target_id が同じ、連絡帳は chat_message_id が空）
func TestMisdeliveryRecordCheck(t *testing.T) {
	a, _ := newTestApp(t)
	for _, q := range []string{
		`INSERT INTO t_misdelivery_record (target_type, target_id, chat_message_id, occurred_at, was_read, response, staff_id) VALUES ('1', 10, 11, 'x', 0, 'x', 'S001')`,
		`INSERT INTO t_misdelivery_record (target_type, target_id, chat_message_id, occurred_at, was_read, response, staff_id) VALUES ('2', 10, 10, 'x', 0, 'x', 'S001')`,
		`INSERT INTO t_misdelivery_record (target_type, target_id, chat_message_id, occurred_at, was_read, response, staff_id) VALUES ('5', 10, NULL, 'x', 0, 'x', 'S001')`,
	} {
		if _, err := a.db.Exec(q); err == nil {
			t.Errorf("CHECK を通った: %s", q)
		}
	}
	if _, err := a.db.Exec(`INSERT INTO t_misdelivery_record (target_type, target_id, chat_message_id, occurred_at, was_read, response, staff_id) VALUES ('2', 10, NULL, 'x', 0, 'x', 'S001')`); err != nil {
		t.Errorf("連絡帳の行を入れられない: %v", err)
	}
}

// 前の定義の t_misdelivery_record を持つ DB を、種類と対象の形へ移せること。既存の行は種類 1 として残り、
// 読んでいた家庭の数は削除した時刻までの既読で埋まる。2回呼んでも同じ。表が無い DB では何もしない
func TestEnsureMisdeliveryTargetUpgradesOldDB(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err := ensureMisdeliveryTarget(db); err != nil {
		t.Fatalf("表が無い DB: %v", err)
	}
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	// 数え直しに要る表は、新しい DB の定義を写して作る。t_misdelivery_record だけを前の定義にする
	fresh, _ := newTestApp(t)
	for _, name := range []string{"m_chat_room", "t_chat_message", "t_chat_member", "t_chat_read", "m_account", "m_guardian", "t_guardian_child", "m_child", "m_staff", "m_class", "t_class_child"} {
		var ddl string
		fresh.db.QueryRow(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, name).Scan(&ddl)
		mustExec(ddl)
	}
	mustExec(`PRAGMA foreign_keys = OFF`)
	mustExec(`CREATE TABLE t_misdelivery_record (
	  misdelivery_record_id INTEGER PRIMARY KEY AUTOINCREMENT,
	  chat_message_id       INTEGER NOT NULL REFERENCES t_chat_message(chat_message_id),
	  occurred_at           TEXT    NOT NULL,
	  was_read              INTEGER NOT NULL,
	  response              TEXT    NOT NULL,
	  staff_id              TEXT    NOT NULL REFERENCES m_staff(staff_id))`)
	mustExec(`INSERT INTO t_misdelivery_record (misdelivery_record_id, chat_message_id, occurred_at, was_read, response, staff_id)
		VALUES (7, 10, '2026-08-27T16:12:00', 1, '前の記録', 'S003')`)
	for i := 0; i < 2; i++ {
		if err := ensureMisdeliveryTarget(db); err != nil {
			t.Fatalf("%d回目: %v", i+1, err)
		}
	}
	var (
		typ      string
		tid, cnt int64
		chat     sql.NullInt64
		resp     string
		wasRead  bool
	)
	if err := db.QueryRow(`SELECT target_type, target_id, chat_message_id, read_family_count, response, was_read FROM t_misdelivery_record WHERE misdelivery_record_id = 7`).
		Scan(&typ, &tid, &chat, &cnt, &resp, &wasRead); err != nil {
		t.Fatal(err)
	}
	if typ != "1" || tid != 10 || !chat.Valid || chat.Int64 != 10 || resp != "前の記録" || !wasRead || cnt != 0 {
		t.Errorf("移した行 = %s %d %v count=%d %q was_read=%v", typ, tid, chat, cnt, resp, wasRead)
	}
	// 移したあとの表は、新しい定義どおり連絡帳の行を入れられ、番号は続きから振られる
	mustExec(`PRAGMA foreign_keys = OFF`) // 作り直しのあとに外部キーの検査が戻る。この DB には職員の表の行が無いため、また止める
	mustExec(`INSERT INTO t_misdelivery_record (target_type, target_id, chat_message_id, occurred_at, was_read, read_family_count, response, staff_id)
		VALUES ('2', 5, NULL, '2026-12-18T10:00:00', 0, 0, '新しい記録', 'S001')`)
	var next int64
	db.QueryRow(`SELECT misdelivery_record_id FROM t_misdelivery_record WHERE response = '新しい記録'`).Scan(&next)
	if next <= 7 {
		t.Errorf("番号が続かない: %d", next)
	}
	var def string
	db.QueryRow(`SELECT sql FROM sqlite_master WHERE name = 't_misdelivery_record'`).Scan(&def)
	if !strings.Contains(def, "target_type") {
		t.Errorf("作り直されていない: %s", def)
	}
}

// 列を足す前の連絡帳の3表（cancel_read_* が無い）に、起動で列が足される。2回呼んでも同じ
func TestEnsureContactSchemaAddsCancelReadColumns(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	// 3表の前の定義（列を足す前）。ほかは、ensureContactSchemaUpgradesOldDB と同じ最小の表を作る
	fresh, _ := newTestApp(t)
	for _, name := range []string{"t_contact_event", "t_contact_class", "t_contact_facility"} {
		var ddl string
		fresh.db.QueryRow(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, name).Scan(&ddl)
		ddl = strings.Replace(ddl, "cancel_read_family_count   INTEGER,", "", 1)
		ddl = strings.Replace(ddl, "cancel_read_guardian_count INTEGER", "x_dummy INTEGER", 1)
		if _, err := db.Exec(ddl); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	for i := 0; i < 2; i++ {
		if err := addContactCancelReadColumns(db); err != nil {
			t.Fatalf("%d回目: %v", i+1, err)
		}
	}
	for _, name := range []string{"t_contact_event", "t_contact_class", "t_contact_facility"} {
		for _, col := range []string{"cancel_read_family_count", "cancel_read_guardian_count"} {
			var n int
			db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, name, col).Scan(&n)
			if n != 1 {
				t.Errorf("%s.%s が無い", name, col)
			}
		}
	}
}
