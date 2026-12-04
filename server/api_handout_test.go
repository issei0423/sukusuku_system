package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

/*
 * 配布物の掲載・取り下げの権限（api_handout.go）
 * 典拠：GitHub Issue #436（2026-12-04 持ち主の判断）
 *   掲載は職員（管理者・一般）が行える。あて先は、管理者は園全体とどのクラスでも、一般は園全体と自分の担任クラスだけ。
 *   取り下げられるのは、掲載した本人と管理者。保護者は掲載も取り下げもできない。
 * 画面側のモック（web/src/api/mock.ts）と同じ規則であることを、web/tests/flow.test.ts と同じ観点で確かめる。
 */

// handoutBody は、配布物を掲載する体を作る。class が空なら園全体向け
func handoutBody(title, class string) string {
	if class == "" {
		class = "null"
	}
	return `{"handout_type":"1","title":"` + title + `","target_month":"2026-10","class_id":` + class +
		`,"file_name":"a.pdf","file_type":"application/pdf","file_size":1000}`
}

// handoutPost は配布物を掲載し、その ID を返す。掲載できなければ止める
func handoutPost(t *testing.T, h http.Handler, c *http.Cookie, title, class string) int64 {
	t.Helper()
	var got struct {
		HandoutID int64 `json:"handout_id"`
	}
	if err := json.Unmarshal(call(t, h, c, "POST", "/api/handouts", handoutBody(title, class)).Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	return got.HandoutID
}

func handoutAlive(t *testing.T, a *app, id int64) bool {
	t.Helper()
	var n int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM t_handout WHERE handout_id = ? AND is_deleted = 0`, id).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n == 1
}

func handoutRows(t *testing.T, a *app) int {
	t.Helper()
	var n int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM t_handout`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestHandoutStaffCanPostForWholeAndOwnClass(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, accTeacher, "staff") // さくら組の担任（一般）
	guardian := loginAs(a, accGuardian, "guardian")

	whole := handoutPost(t, h, teacher, "一般の園全体向け", "")
	own := handoutPost(t, h, teacher, "一般のさくら組向け", "1")
	for _, id := range []int64{whole, own} {
		if !handoutAlive(t, a, id) {
			t.Errorf("掲載されていない: %d", id)
		}
	}
	// 掲載した本人として残る
	var by string
	a.db.QueryRow(`SELECT posted_staff_id FROM t_handout WHERE handout_id = ?`, own).Scan(&by)
	if by != "S003" {
		t.Errorf("掲載した職員 = %q, want S003", by)
	}
	// 保護者（さくら組）には、園全体向けも自クラス向けも見える
	var rows []Handout
	if err := json.Unmarshal(call(t, h, guardian, "GET", "/api/handouts", "").Body.Bytes(), &rows); err != nil {
		t.Fatal(err)
	}
	seen := map[int64]bool{}
	for _, r := range rows {
		seen[r.HandoutID] = true
	}
	if !seen[whole] || !seen[own] {
		t.Errorf("保護者から見えない: whole=%v own=%v", seen[whole], seen[own])
	}
}

func TestHandoutGeneralStaffCannotPostForOtherClass(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, accTeacher, "staff")
	before := handoutRows(t, a)

	// 別のクラス（ひまわり組）向けは掲載できない
	rec := request(t, h, teacher, "POST", "/api/handouts", handoutBody("他クラス向け", "2"))
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), msgHandoutPostClass) {
		t.Errorf("他クラス向け: %d %s（403 と固有の文のはず）", rec.Code, rec.Body.String())
	}
	// 無いクラスも同じ 403（存在を推測させない）
	rec = request(t, h, teacher, "POST", "/api/handouts", handoutBody("無いクラス向け", "999"))
	if rec.Code != http.StatusForbidden {
		t.Errorf("無いクラス向け: %d %s", rec.Code, rec.Body.String())
	}
	if after := handoutRows(t, a); after != before {
		t.Errorf("配布物が増えた: %d → %d", before, after)
	}
}

func TestHandoutFreeStaffPostsOnlyForWhole(t *testing.T) {
	a, h := newTestApp(t)
	// 担当クラスの無い一般（フリー）にする（api_event_test.go と同じ作り方）
	if _, err := a.db.Exec(`DELETE FROM t_class_staff WHERE staff_id = 'S005'`); err != nil {
		t.Fatal(err)
	}
	free := loginAs(a, accOtherTeacher, "staff")
	handoutPost(t, h, free, "フリーの園全体向け", "")
	for _, class := range []string{"1", "2"} {
		rec := request(t, h, free, "POST", "/api/handouts", handoutBody("フリーのクラス向け", class))
		if rec.Code != http.StatusForbidden {
			t.Errorf("フリーがクラス %s 向けに掲載: %d %s", class, rec.Code, rec.Body.String())
		}
	}
}

func TestHandoutAdminPostsForAnyClass(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	for _, class := range []string{"", "1", "2"} {
		handoutPost(t, h, admin, "管理者のあて先 "+class, class)
	}
}

func TestHandoutGuardianCannotPostOrWithdraw(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	guardian := loginAs(a, accGuardian, "guardian")
	id := handoutPost(t, h, admin, "保護者は取り下げられない", "")

	rec := request(t, h, guardian, "POST", "/api/handouts", handoutBody("保護者から", ""))
	if rec.Code != http.StatusForbidden {
		t.Errorf("保護者の掲載: %d %s", rec.Code, rec.Body.String())
	}
	rec = request(t, h, guardian, "POST", "/api/handouts/"+itoa(id)+"/withdraw", "")
	if rec.Code != http.StatusForbidden {
		t.Errorf("保護者の取り下げ: %d %s", rec.Code, rec.Body.String())
	}
	if !handoutAlive(t, a, id) {
		t.Error("保護者の操作で取り下げられた")
	}
}

func TestHandoutWithdrawOnlyByAuthorOrAdmin(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	teacher := loginAs(a, accTeacher, "staff")    // 掲載した本人（さくら組）
	other := loginAs(a, accOtherTeacher, "staff") // 別の一般（ひまわり組）
	byTeacher := handoutPost(t, h, teacher, "さくら組の担任が掲載", "")
	byAdmin := handoutPost(t, h, admin, "管理者が掲載", "")

	// ほかの一般は取り下げられない。状態は変わらない
	rec := request(t, h, other, "POST", "/api/handouts/"+itoa(byTeacher)+"/withdraw", "")
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), msgHandoutWithdrawOther) {
		t.Errorf("ほかの一般の取り下げ: %d %s（403 と固有の文のはず）", rec.Code, rec.Body.String())
	}
	if !handoutAlive(t, a, byTeacher) {
		t.Error("ほかの一般の操作で取り下げられた")
	}
	// 一般は管理者が掲載したものも取り下げられない
	rec = request(t, h, teacher, "POST", "/api/handouts/"+itoa(byAdmin)+"/withdraw", "")
	if rec.Code != http.StatusForbidden || !handoutAlive(t, a, byAdmin) {
		t.Errorf("一般が管理者の掲載を取り下げた: %d %s", rec.Code, rec.Body.String())
	}

	// 掲載した本人は取り下げられる。掲載の知らせも取り消される
	call(t, h, teacher, "POST", "/api/handouts/"+itoa(byTeacher)+"/withdraw", "")
	if handoutAlive(t, a, byTeacher) {
		t.Error("本人が取り下げられない")
	}
	var live int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message WHERE source_type = '4' AND source_id = ? AND is_deleted = 0`, byTeacher).Scan(&live)
	if live != 0 {
		t.Errorf("掲載の知らせが残っている: %d 件", live)
	}

	// 管理者は、一般が掲載したものも取り下げられる
	byTeacher2 := handoutPost(t, h, teacher, "もう1本", "1")
	call(t, h, admin, "POST", "/api/handouts/"+itoa(byTeacher2)+"/withdraw", "")
	if handoutAlive(t, a, byTeacher2) {
		t.Error("管理者が一般の掲載を取り下げられない")
	}
}
