package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

/*
 * 2026-12-10 の受け入れテストで、設計の文と違っていた誤りの文（GitHub Issue #454・#311・#279）
 * 典拠：基本設計書「メッセージ一覧」(4-12)（園児マスター・メールアドレスの重複・配布物）、
 *      同「取込項目と書式」(4-4)（園児IDは任意。空欄なら、使われている番号の次を振る）、
 *      詳細設計書「本書で足す文言」(4-1 (6))（保護者だけの経路を職員が呼んだ・誤送信のとった対応が空）
 * 画面側のモック（web/src/api/mock.ts）と同じ文であることを、web/tests/wording1210.test.ts で確かめる。
 */

func TestChildSaveMissingFieldsUseOneRequiredMessage(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	whole := func(id, name, kana, birth string) string {
		return `{"mode":"create","child_id":"` + id + `","child_name":"` + name + `","child_name_kana":"` + kana +
			`","birth_date":"` + birth + `","sex":"1","photo_consent_level":"1","class_id":1,"allergies":[],"medical_histories":[]}`
	}
	cases := []struct{ label, body string }{
		{"園児IDが空", whole("", "検査 一", "けんさ いち", "2025-04-01")},
		{"氏名が空", whole("C901", " ", "けんさ いち", "2025-04-01")},
		{"よみが空", whole("C901", "検査 一", "", "2025-04-01")},
		{"生年月日が空", whole("C901", "検査 一", "けんさ いち", "")},
	}
	for _, c := range cases {
		t.Run(c.label, func(t *testing.T) {
			e := errorOf(t, request(t, h, admin, "POST", "/api/children", c.body), http.StatusBadRequest)
			if e.Message != "入力が必要な項目が未入力です。" {
				t.Errorf("message = %q", e.Message)
			}
		})
	}
	t.Run("生年月日が明日", func(t *testing.T) {
		tomorrow := nowTime().AddDate(0, 0, 1).Format("2006-01-02")
		e := errorOf(t, request(t, h, admin, "POST", "/api/children", whole("C901", "検査 一", "けんさ いち", tomorrow)), http.StatusBadRequest)
		if e.Message != "生年月日に未来の日付は指定できません。" {
			t.Errorf("message = %q", e.Message)
		}
	})
	if a.childExists("C901") {
		t.Fatal("誤りの園児が登録された")
	}
}

func TestStaffAccountAndSignupEmailTakenUseOneMessage(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	body := `{"staff_id":"S901","staff_name":"重複 確認","email":"nishida@hoiku.example.jp","role":"2","class_id":null}`
	e := errorOf(t, request(t, h, admin, "POST", "/api/admin/staff-accounts", body), http.StatusBadRequest)
	if e.Message != "このメールアドレスは既に登録されています。" {
		t.Errorf("職員アカウントの発行の message = %q", e.Message)
	}
	code := issueCodeFor(t, a, h, "C001")
	rec := signUpWith(t, h, code, map[string]any{"email": "NISHIDA@hoiku.example.jp"})
	if e := errorOf(t, rec, http.StatusBadRequest); e.Message != "このメールアドレスは既に登録されています。" {
		t.Errorf("新規登録の message = %q", e.Message)
	}
}

func TestChildCsvBlankIDGetsNextNumberAndWordingOfClassAndSex(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	top := a.maxChildNumber()
	if top == 0 {
		t.Fatal("前提：番号の付いた園児がいる")
	}
	text := csvHead +
		",空欄 一,くうらん いち,2025-01-31,9,もも組,\n" +
		"U9001,空欄 二,くうらん に,2025-01-31,1,さくら組,\n" +
		",空欄 三,くうらん さん,2025-01-31,2,ひまわり組,\n" +
		"U9002,組なし,くみなし,2025-01-31,2,そら組,\n" +
		"U9003,性別なし,せいべつなし,2025-01-31,,さくら組,\n" +
		"U9004,性別へん,せいべつへん,2025-01-31,ふめい,さくら組,\n" +
		"U9005,未来,みらい,2999-01-01,1,さくら組,"
	_, got := parseCsvAPI(t, h, admin, text)
	if len(got.Rows) != 7 {
		t.Fatalf("行 = %d", len(got.Rows))
	}
	if want := childIDOf(top + 1); got.Rows[0].Values[0] != want || got.Rows[0].Error != nil {
		t.Errorf("空欄の1行目 = %q（誤り %v）, want %q", got.Rows[0].Values[0], got.Rows[0].Error, want)
	}
	if want := childIDOf(top + 2); got.Rows[2].Values[0] != want || got.Rows[2].Error != nil {
		t.Errorf("空欄の3行目 = %q（誤り %v）, want %q", got.Rows[2].Values[0], got.Rows[2].Error, want)
	}
	check := func(i int, want string) {
		t.Helper()
		if got.Rows[i].Error == nil || *got.Rows[i].Error != want {
			t.Errorf("行 %d の誤り = %v, want %q", i+1, got.Rows[i].Error, want)
		}
	}
	check(3, "クラス名が登録されていません。該当する行を確認してください。")
	check(4, "性別が空欄です。「男」「女」「未回答」のいずれかを入れてください。")
	if e := got.Rows[5].Error; e == nil || !strings.Contains(*e, "性別は") {
		t.Errorf("性別の誤字の誤り = %v", e)
	}
	check(6, "生年月日に未来の日付は指定できません。")

	// 生年月日は 2024/06/01 の書き方も受け、ISO の形にそろえる。実在しない日付は形式の誤り
	_, slash := parseCsvAPI(t, h, admin, csvHead+"U9101,斜線 一,しゃせん いち,2024/06/01,1,さくら組,\nU9102,斜線 二,しゃせん に,2024/13/01,1,さくら組,")
	if slash.Rows[0].Error != nil || slash.Rows[0].Values[3] != "2024-06-01" {
		t.Errorf("斜線の生年月日 = %q（誤り %v）", slash.Rows[0].Values[3], slash.Rows[0].Error)
	}
	if e := slash.Rows[1].Error; e == nil || !strings.Contains(*e, "生年月日の形式が正しくありません。") {
		t.Errorf("実在しない斜線の生年月日の誤り = %v", e)
	}

	// 誤りの行が無ければ、振った番号で登録される
	okText := csvHead + ",空欄 一,くうらん いち,2025-01-31,9,もも組,\n,空欄 三,くうらん さん,2025-01-31,2,ひまわり組,"
	okBody, _ := json.Marshal(map[string]string{"text": okText})
	expectStatus(t, request(t, h, admin, "POST", "/api/children/csv/import", string(okBody)), http.StatusOK)
	for _, n := range []int{top + 1, top + 2} {
		if !a.childExists(childIDOf(n)) {
			t.Errorf("%s が登録されていない", childIDOf(n))
		}
	}
}

func TestStaffCannotCallGuardianOnlyHomeRoute(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff")
	e := errorOf(t, request(t, h, teacher, "PUT", "/api/contact/children/C001/home", `{"breakfast":"1","updated_at":null}`), http.StatusForbidden)
	if e.Message != "保護者のみが行えます" {
		t.Errorf("message = %q", e.Message)
	}
	// 管理者でも同じ
	admin := loginAs(a, 1, "staff")
	if e := errorOf(t, request(t, h, admin, "PUT", "/api/contact/children/C001/home", `{"breakfast":"1","updated_at":null}`), http.StatusForbidden); e.Message != "保護者のみが行えます" {
		t.Errorf("管理者の message = %q", e.Message)
	}
}

func TestStaffCannotCallGuardianHomeDashboard(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff")
	if e := errorOf(t, request(t, h, teacher, "GET", "/api/dashboard/guardian", ""), http.StatusForbidden); e.Message != "保護者のみが行えます" {
		t.Errorf("message = %q", e.Message)
	}
}

func TestChatAndHandoutAndMisdeliveryMessagesEndWithPeriod(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	handoutsBefore := handoutRows(t, a)
	long := strings.Repeat("あ", 1001)
	if e := errorOf(t, request(t, h, admin, "POST", "/api/chat/rooms/2/messages", `{"body":"`+long+`"}`), http.StatusBadRequest); e.Message != "本文は1,000文字以内で入力してください。" {
		t.Errorf("送信の message = %q", e.Message)
	}
	if e := errorOf(t, request(t, h, admin, "POST", "/api/chat/misdelivery", `{"chat_message_id":1,"occurred_at":"2026-12-10T09:00:00","was_read":false,"response":" "}`), http.StatusBadRequest); e.Message != "とった対応を入力してください。" {
		t.Errorf("誤送信の message = %q", e.Message)
	}
	docx := `{"handout_type":"1","title":"形式","target_month":"2026-10","class_id":null,"file_name":"a.docx","file_type":"application/msword","file_size":1000}`
	if e := errorOf(t, request(t, h, admin, "POST", "/api/handouts", docx), http.StatusBadRequest); e.Message != "掲載できるのは PDF・JPEG・PNG のファイルです。" {
		t.Errorf("形式の message = %q", e.Message)
	}
	big := `{"handout_type":"1","title":"大きさ","target_month":"2026-10","class_id":null,"file_name":"a.pdf","file_type":"application/pdf","file_size":10485761}`
	if e := errorOf(t, request(t, h, admin, "POST", "/api/handouts", big), http.StatusBadRequest); e.Message != "ファイルは10MB までです。" {
		t.Errorf("大きさの message = %q", e.Message)
	}
	if handoutRows(t, a) != handoutsBefore {
		t.Error("誤りの配布物が掲載された")
	}
}
