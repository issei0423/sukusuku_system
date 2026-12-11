package main

import (
	"testing"
)

/*
 * 発達チェック一覧（GET /api/development/list）
 *
 * 典拠：図/画面詳細図.md「発達チェック一覧画面」(6-1) 項目1「クラス　制限：一般（保育士）は自クラスのみ」・
 *      項目6「上書きの印」、基本設計書.md「権限と利用可能機能」(6-1)「発達チェックの入力｜一般 ※1（自クラスの園児）」
 * 画面側のモック（web/src/api/mock.ts の list）と同じ規則。web/tests/devListColumns.test.tsx が同じ観点を確かめる
 */

// 一般が、ほかのクラスの class_id を付けて一覧を直に呼んでも、ほかのクラスの園児は返らない。
// 画面の選択肢（一般は自クラスだけ）に頼らず、サーバが絞る（基本設計書「権限チェックの実装方針」(6-2)）。
// 守りは handleDevelopmentList が visibleChildren（scope.go）で自クラスの園児だけを取り、
// class_id の所属との共通部分だけを返すこと。2026-12-10 の受け入れテストの照合（NG-V-18）で、守りを固定するテストが無かった
func TestDevelopmentListStaffCannotReadOtherClass(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff") // さくら組（class_id=1）の担任
	admin := loginAs(a, 1, "staff")

	classOf := func(classID int64) map[string]bool {
		out := map[string]bool{}
		rows, err := a.db.Query(`SELECT child_id FROM t_class_child WHERE class_id = ?`, classID)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				t.Fatal(err)
			}
			out[id] = true
		}
		return out
	}
	own := classOf(1)
	if len(own) == 0 {
		t.Fatal("デモデータに、さくら組の園児がいません")
	}

	// 自クラスは、自クラスの園児だけが返る（比べる相手）
	got := devListOf(t, h, teacher, "1")
	if len(got) == 0 {
		t.Fatal("自クラスの一覧が空です")
	}
	for _, r := range got {
		if !own[r.Child.ChildID] {
			t.Errorf("自クラスの一覧に、ほかのクラスの園児 %s が出ています", r.Child.ChildID)
		}
	}

	// ほかのクラス（ひまわり組・もも組・前年度のクラス・存在しないクラス）を指定しても、一人も返らない。
	// 管理者は、園児のいるクラスなら同じ指定で返る（空の理由が権限だと分かる）
	for _, classID := range []int64{2, 3, 11, 12, 999} {
		id := itoa(classID)
		if n := len(devListOf(t, h, teacher, id)); n != 0 {
			t.Errorf("一般が class_id=%d を指定すると、%d 名の園児が返りました", classID, n)
		}
		want := classOf(classID)
		for _, r := range devListOf(t, h, admin, id) {
			if !want[r.Child.ChildID] {
				t.Errorf("管理者の class_id=%d の一覧に、ほかのクラスの園児 %s が出ています", classID, r.Child.ChildID)
			}
		}
	}
	if n := len(devListOf(t, h, teacher, "")); n != 0 {
		t.Errorf("class_id を付けないと、%d 名の園児が返りました", n)
	}
	// 比べる相手：管理者にはひまわり組の園児が見える
	if n := len(devListOf(t, h, admin, "2")); n == 0 {
		t.Error("管理者がひまわり組の一覧を見られません（比べる相手が空です）")
	}
}

// 次回の予定日を手で上書きした園児だけ、isManualOverride を返す（画面詳細図「発達チェック一覧画面」(6-1) 項目6）
func TestDevelopmentListReportsManualOverride(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")

	// 提案どおり（C009）と手動上書き（C010）にそろえる。予定は最新の1件が一覧に出る
	for id, manual := range map[string]bool{"C009": false, "C010": true} {
		if _, err := a.db.Exec(`DELETE FROM t_development_schedule WHERE child_id = ?`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := a.db.Exec(`INSERT INTO t_development_schedule (child_id, scheduled_on, is_manual_override, created_staff_id)
			VALUES (?, ?, ?, 'S001')`, id, addDays(today(), 3), manual); err != nil {
			t.Fatal(err)
		}
	}
	find := func(rows []devListRow, id string) devListRow {
		t.Helper()
		for _, r := range rows {
			if r.Child.ChildID == id {
				return r
			}
		}
		t.Fatalf("一覧に %s がいません", id)
		return devListRow{}
	}
	rows := devListOf(t, h, teacher, "1")
	if find(rows, "C009").IsManualOverride {
		t.Error("提案どおりの予定に「手動上書き」が付きました")
	}
	if !find(rows, "C010").IsManualOverride {
		t.Error("手動上書きの予定に印が付きません")
	}

	// 提案に戻すと（POST /api/development/schedules で manual=false）、印は消える
	call(t, h, admin, "POST", "/api/development/schedules",
		`{"child_id":"C010","scheduled_on":"`+addDays(today(), 3)+`","manual":false}`)
	if find(devListOf(t, h, teacher, "1"), "C010").IsManualOverride {
		t.Error("提案に戻したあとも「手動上書き」が残っています")
	}
}
