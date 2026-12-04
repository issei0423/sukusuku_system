package main

/*
 * 設定画面の「クラス」の経路のテスト（GitHub Issue #302）
 * 典拠：詳細設計書「クラス」(4-10 (6))・「設定画面（管理者）」(2-14 (6))
 * モック側の同じ規則は web/tests/classSettings.test.ts
 */

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func classesOfYear(t *testing.T, h http.Handler, c *http.Cookie, year int) []classAdminOut {
	t.Helper()
	var out []classAdminOut
	if err := json.Unmarshal(call(t, h, c, "GET", fmt.Sprintf("/api/classes?fiscal_year=%d&with_staff=1", year), "").Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func classNamed(list []classAdminOut, name string) *classAdminOut {
	for i := range list {
		if list[i].ClassName == name {
			return &list[i]
		}
	}
	return nil
}

func TestClassSettings(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	teacher := loginAs(a, 3, "staff")

	t.Run("一般は一覧（担任つき）も作るのも断る", func(t *testing.T) {
		expectStatus(t, request(t, h, teacher, "GET", "/api/classes?fiscal_year=2026&with_staff=1", ""), http.StatusForbidden)
		expectStatus(t, request(t, h, teacher, "POST", "/api/classes", `{"fiscal_year":2026,"class_name":"一般の組","age_class":3}`), http.StatusForbidden)
		// これまでの一覧（担任を添えない）は今までどおり読める
		call(t, h, teacher, "GET", "/api/classes", "")
	})

	t.Run("一覧に担任と在籍の人数を添える", func(t *testing.T) {
		sakura := classNamed(classesOfYear(t, h, admin, fiscalYear), "さくら組")
		if sakura == nil || len(sakura.Staff) == 0 || sakura.ChildCount == 0 || sakura.UpdatedAt == "" {
			t.Fatalf("担任・人数・版が添えられていません: %+v", sakura)
		}
	})

	t.Run("今年度と来年度に作れ、過年度と再来年度は断る。年齢児は0〜5の1つ", func(t *testing.T) {
		var made classAdminOut
		json.Unmarshal(call(t, h, admin, "POST", "/api/classes",
			fmt.Sprintf(`{"fiscal_year":%d,"class_name":"  受入 組  ","age_class":3}`, fiscalYear)).Body.Bytes(), &made)
		if made.ClassName != "受入 組" || made.AgeClass != 3 || len(made.Staff) != 0 || made.ChildCount != 0 {
			t.Fatalf("作ったクラスが違います: %+v", made)
		}
		call(t, h, admin, "POST", "/api/classes", fmt.Sprintf(`{"fiscal_year":%d,"class_name":"受入 来年度組","age_class":1}`, fiscalYear+1))
		for _, c := range []struct{ body, want string }{
			{fmt.Sprintf(`{"fiscal_year":%d,"class_name":"昔の組","age_class":1}`, fiscalYear-1), "過年度のクラスは変えられません。"},
			{fmt.Sprintf(`{"fiscal_year":%d,"class_name":"先の組","age_class":1}`, fiscalYear+2), "来年度より先のクラスは作れません。"},
			{fmt.Sprintf(`{"fiscal_year":%d,"class_name":"  ","age_class":1}`, fiscalYear), "クラス名を入力してください。"},
			{fmt.Sprintf(`{"fiscal_year":%d,"class_name":"%s","age_class":1}`, fiscalYear, strings.Repeat("あ", 51)), "クラス名は50文字以内で入力してください。"},
			{fmt.Sprintf(`{"fiscal_year":%d,"class_name":"さくら組","age_class":1}`, fiscalYear), "同じ年度に同じ名前のクラスがあります。"},
			{fmt.Sprintf(`{"fiscal_year":%d,"class_name":"六歳組","age_class":6}`, fiscalYear), "選べない値が入っています。画面を読み込み直してください。"},
		} {
			body := expectStatus(t, request(t, h, admin, "POST", "/api/classes", c.body), http.StatusBadRequest)
			if !strings.Contains(body, c.want) {
				t.Errorf("%s: 文言が違います: %s", c.body, body)
			}
		}
		var op string
		a.db.QueryRow(`SELECT operation_type FROM t_operation_log WHERE function_type = '9' AND target_table = 'm_class'
			ORDER BY operation_log_id DESC LIMIT 1`).Scan(&op)
		if op != opCreate {
			t.Fatalf("操作ログに 9:1 がありません: %q", op)
		}
	})

	t.Run("過年度のクラスは直せない", func(t *testing.T) {
		old := classNamed(classesOfYear(t, h, admin, fiscalYear-1), "さくら組")
		if old == nil {
			t.Fatal("過年度のさくら組がありません")
		}
		body := expectStatus(t, request(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":"直した","age_class":1,"updated_at":%q}`, old.ClassID, old.UpdatedAt)), http.StatusBadRequest)
		if !strings.Contains(body, "過年度のクラスは変えられません。") {
			t.Fatalf("文言が違います: %s", body)
		}
	})

	t.Run("直すには読んだ版が要り、古い版は 409", func(t *testing.T) {
		c := classNamed(classesOfYear(t, h, admin, fiscalYear), "受入 組")
		var fixed classAdminOut
		json.Unmarshal(call(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":"受入 直した組","age_class":4,"updated_at":%q}`, c.ClassID, c.UpdatedAt)).Body.Bytes(), &fixed)
		if fixed.ClassName != "受入 直した組" || fixed.AgeClass != 4 || fixed.UpdatedAt <= c.UpdatedAt {
			t.Fatalf("直っていないか、版が進んでいません: %+v", fixed)
		}
		body := expectStatus(t, request(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":"古い版","age_class":4,"updated_at":%q}`, c.ClassID, c.UpdatedAt)), http.StatusConflict)
		if !strings.Contains(body, "ほかの管理者がクラスを変えました。読み直してから変えてください。") {
			t.Fatalf("文言が違います: %s", body)
		}
	})

	t.Run("担任を割り当てると、同じ年度のほかのクラスから外して移し、チャットの参加を合わせ直す", func(t *testing.T) {
		c := classNamed(classesOfYear(t, h, admin, fiscalYear), "受入 直した組")
		// 久保田 和也（S005）はひまわり組の担任
		var moved classAdminOut
		json.Unmarshal(call(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":%q,"age_class":%d,"staff_ids":["S005"],"updated_at":%q}`,
			c.ClassID, c.ClassName, c.AgeClass, c.UpdatedAt)).Body.Bytes(), &moved)
		if len(moved.Staff) != 1 || moved.Staff[0].StaffID != "S005" {
			t.Fatalf("担任が入っていません: %+v", moved)
		}
		himawari := classNamed(classesOfYear(t, h, admin, fiscalYear), "ひまわり組")
		for _, s := range himawari.Staff {
			if s.StaffID == "S005" {
				t.Fatal("ひまわり組の担任から外れていません")
			}
		}
		// ひまわり組のクラスグループから外れている（参加の終わりが入る）
		var stillIn int
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_member m JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
			WHERE m.account_id = 5 AND r.room_type = '2' AND r.class_id = ? AND m.left_at IS NULL`, himawari.ClassID).Scan(&stillIn)
		if stillIn != 0 {
			t.Fatal("ひまわり組のクラスグループに残っています")
		}
		// 停止した職員・無い職員は選べない
		body := expectStatus(t, request(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":%q,"age_class":%d,"staff_ids":["S999"],"updated_at":%q}`,
			moved.ClassID, moved.ClassName, moved.AgeClass, moved.UpdatedAt)), http.StatusBadRequest)
		if !strings.Contains(body, "選べない値が入っています。") {
			t.Fatalf("文言が違います: %s", body)
		}
	})

	t.Run("担任をほかのクラスから移すと、移し元のクラスの版も進む（移していないクラスは変わらない）", func(t *testing.T) {
		list := classesOfYear(t, h, admin, fiscalYear)
		dest := classNamed(list, "受入 直した組")
		from := classNamed(list, "さくら組")
		other := classNamed(list, "ひまわり組")
		// 村田（S004）はさくら組の担任
		call(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":%q,"age_class":%d,"staff_ids":["S004"],"updated_at":%q}`,
			dest.ClassID, dest.ClassName, dest.AgeClass, dest.UpdatedAt))
		after := classesOfYear(t, h, admin, fiscalYear)
		fromAfter := classNamed(after, "さくら組")
		for _, s := range fromAfter.Staff {
			if s.StaffID == "S004" {
				t.Fatal("さくら組の担任から外れていません")
			}
		}
		if fromAfter.UpdatedAt <= from.UpdatedAt {
			t.Fatalf("移し元の版が進んでいません: %s -> %s", from.UpdatedAt, fromAfter.UpdatedAt)
		}
		if classNamed(after, "ひまわり組").UpdatedAt != other.UpdatedAt {
			t.Fatal("移していないクラスの版が変わっています")
		}
		// 移し元を読んだままの古い版では、直せない
		expectStatus(t, request(t, h, admin, "POST", "/api/classes", fmt.Sprintf(
			`{"class_id":%d,"class_name":%q,"age_class":%d,"updated_at":%q}`,
			from.ClassID, from.ClassName, from.AgeClass, from.UpdatedAt)), http.StatusConflict)
	})
}
