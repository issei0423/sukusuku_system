package main

/*
 * 設定画面の「定型文・雛形」の経路のテスト（GitHub Issue #302）
 * 典拠：詳細設計書「定型文」(4-10 (4))・「日誌の雛形」(4-10 (5))
 * モック側の同じ規則は web/tests/phraseSettings.test.ts
 */

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func phrasesIn(t *testing.T, h http.Handler, c *http.Cookie, scope string) []phraseRow {
	t.Helper()
	var out []phraseRow
	if err := json.Unmarshal(call(t, h, c, "GET", "/api/phrases?scope="+scope, "").Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func lastSettingLog(t *testing.T, a *app, table string) (op string, before, after sql2) {
	t.Helper()
	var b, af *string
	if err := a.db.QueryRow(`SELECT operation_type, before_value, after_value FROM t_operation_log
		WHERE function_type = '9' AND target_table = ? ORDER BY operation_log_id DESC LIMIT 1`, table).Scan(&op, &b, &af); err != nil {
		t.Fatalf("%s の操作ログがありません: %v", table, err)
	}
	return op, sql2{b}, sql2{af}
}

type sql2 struct{ v *string }

func (s sql2) String() string {
	if s.v == nil {
		return ""
	}
	return *s.v
}

func TestPhraseSettings(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	teacher := loginAs(a, 3, "staff")

	t.Run("一般は足せない（管理者だけ）", func(t *testing.T) {
		body := expectStatus(t, request(t, h, teacher, "POST", "/api/phrases", `{"phrase_scope":"1","body":"一般の文"}`), http.StatusForbidden)
		if !strings.Contains(body, "この操作は管理者のみが行えます") {
			t.Fatalf("文言が違います: %s", body)
		}
		expectStatus(t, request(t, h, teacher, "DELETE", "/api/phrases/1", ""), http.StatusForbidden)
		expectStatus(t, request(t, h, teacher, "POST", "/api/phrases/order", `{"phrase_scope":"1","phrase_ids":[]}`), http.StatusForbidden)
	})

	t.Run("足すと、その使う場所の末尾に入り、操作ログに 9:1 が残る", func(t *testing.T) {
		before := phrasesIn(t, h, admin, "1")
		rec := call(t, h, admin, "POST", "/api/phrases", `{"phrase_scope":"1","body":"  きょうもげんきに  "}`)
		var p phraseRow
		json.Unmarshal(rec.Body.Bytes(), &p)
		if p.Body != "きょうもげんきに" {
			t.Fatalf("前後の空白を落としていません: %q", p.Body)
		}
		after := phrasesIn(t, h, admin, "1")
		if len(after) != len(before)+1 || after[len(after)-1].PhraseID != p.PhraseID {
			t.Fatalf("末尾に入っていません: %+v", after)
		}
		if op, _, af := lastSettingLog(t, a, "m_phrase"); op != opCreate || !strings.Contains(af.String(), "きょうもげんきに") {
			t.Fatalf("操作ログが違います: %s %s", op, af)
		}
	})

	t.Run("空・101文字・使う場所の誤りは断る", func(t *testing.T) {
		cases := []struct{ body, want string }{
			{`{"phrase_scope":"1","body":"   "}`, "定型文を入力してください。"},
			{fmt.Sprintf(`{"phrase_scope":"1","body":"%s"}`, strings.Repeat("𠮷", 101)), "定型文は100文字以内で入力してください。"},
			{`{"phrase_scope":"5","body":"文"}`, msgBadRequest},
		}
		for _, c := range cases {
			body := expectStatus(t, request(t, h, admin, "POST", "/api/phrases", c.body), http.StatusBadRequest)
			if !strings.Contains(body, c.want) {
				t.Errorf("%s: 文言が違います: %s", c.body, body)
			}
		}
		// 符号位置で 100 文字なら通る（UTF-16 では 200）
		call(t, h, admin, "POST", "/api/phrases", fmt.Sprintf(`{"phrase_scope":"2","body":"%s"}`, strings.Repeat("𠮷", 100)))
	})

	t.Run("直すには読んだ版が要り、古い版は 409。直すと版が進む", func(t *testing.T) {
		p := phrasesIn(t, h, admin, "1")[0]
		stale := p.UpdatedAt
		rec := call(t, h, admin, "POST", "/api/phrases",
			fmt.Sprintf(`{"phrase_id":%d,"phrase_scope":"1","body":"直した文","updated_at":%q}`, p.PhraseID, p.UpdatedAt))
		var after phraseRow
		json.Unmarshal(rec.Body.Bytes(), &after)
		if after.Body != "直した文" || after.UpdatedAt <= stale {
			t.Fatalf("直っていないか、版が進んでいません: %+v", after)
		}
		body := expectStatus(t, request(t, h, admin, "POST", "/api/phrases",
			fmt.Sprintf(`{"phrase_id":%d,"phrase_scope":"1","body":"古い版から","updated_at":%q}`, p.PhraseID, stale)), http.StatusConflict)
		if !strings.Contains(body, "ほかの管理者が定型文を変えました。読み直してから変えてください。") {
			t.Fatalf("文言が違います: %s", body)
		}
		if op, b, af := lastSettingLog(t, a, "m_phrase"); op != opUpdate || !strings.Contains(b.String(), p.Body) || !strings.Contains(af.String(), "直した文") {
			t.Fatalf("操作ログが違います: %s %s %s", op, b, af)
		}
	})

	t.Run("並べ替えは、取り消していない ID を過不足なく送ったときだけ", func(t *testing.T) {
		list := phrasesIn(t, h, admin, "1")
		ids := make([]string, len(list))
		for i := range list {
			ids[len(list)-1-i] = fmt.Sprint(list[i].PhraseID) // 逆順
		}
		call(t, h, admin, "POST", "/api/phrases/order", fmt.Sprintf(`{"phrase_scope":"1","phrase_ids":[%s]}`, strings.Join(ids, ",")))
		got := phrasesIn(t, h, admin, "1")
		if fmt.Sprint(got[0].PhraseID) != ids[0] {
			t.Fatalf("並びが変わっていません: %+v", got)
		}
		// 足りない並びは 409。並びは変わらない
		expectStatus(t, request(t, h, admin, "POST", "/api/phrases/order",
			fmt.Sprintf(`{"phrase_scope":"1","phrase_ids":[%s]}`, strings.Join(ids[1:], ","))), http.StatusConflict)
		if same := phrasesIn(t, h, admin, "1"); fmt.Sprint(same[0].PhraseID) != ids[0] || len(same) != len(got) {
			t.Fatalf("409 のあとに並びが変わっています: %+v", same)
		}
	})

	t.Run("並べ替えは版を比べない。ほかの管理者が文だけを直していても通り、直した文は残る", func(t *testing.T) {
		list := phrasesIn(t, h, admin, "1")
		// 一覧を読んだあとに、ほかの管理者が先頭の文を直す（版が進む）
		call(t, h, admin, "POST", "/api/phrases", fmt.Sprintf(`{"phrase_id":%d,"phrase_scope":"1","body":"先に直された文","updated_at":%q}`,
			list[0].PhraseID, list[0].UpdatedAt))
		ids := make([]string, len(list))
		for i := range list {
			ids[len(list)-1-i] = fmt.Sprint(list[i].PhraseID) // 逆順
		}
		call(t, h, admin, "POST", "/api/phrases/order", fmt.Sprintf(`{"phrase_scope":"1","phrase_ids":[%s]}`, strings.Join(ids, ",")))
		got := phrasesIn(t, h, admin, "1")
		last := got[len(got)-1]
		if fmt.Sprint(got[0].PhraseID) != ids[0] || last.PhraseID != list[0].PhraseID || last.Body != "先に直された文" {
			t.Fatalf("並びか文が違います: %+v", got)
		}
	})

	t.Run("消すと候補に出ず、2回目は 409", func(t *testing.T) {
		p := phrasesIn(t, h, admin, "1")[0]
		call(t, h, admin, "DELETE", fmt.Sprintf("/api/phrases/%d", p.PhraseID), "")
		for _, q := range phrasesIn(t, h, teacher, "1") {
			if q.PhraseID == p.PhraseID {
				t.Fatal("消した定型文が候補に出ています")
			}
		}
		expectStatus(t, request(t, h, admin, "DELETE", fmt.Sprintf("/api/phrases/%d", p.PhraseID), ""), http.StatusConflict)
		if op, _, _ := lastSettingLog(t, a, "m_phrase"); op != opDelete {
			t.Fatalf("操作ログが 9:4 ではありません: %s", op)
		}
	})
}

func TestDiaryTemplateSettings(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	teacher := loginAs(a, 3, "staff")
	templates := func() []DiaryTemplate {
		var out []DiaryTemplate
		json.Unmarshal(call(t, h, teacher, "GET", "/api/diaries/templates", "").Body.Bytes(), &out)
		return out
	}

	expectStatus(t, request(t, h, teacher, "POST", "/api/diaries/templates",
		`{"record_type":"1","template_name":"一般","body":"本文"}`), http.StatusForbidden)

	for _, c := range []struct{ body, want string }{
		{`{"record_type":"1","template_name":" ","body":"本文"}`, "雛形名を入力してください。"},
		{fmt.Sprintf(`{"record_type":"1","template_name":"%s","body":"本文"}`, strings.Repeat("あ", 51)), "雛形名は50文字以内で入力してください。"},
		{`{"record_type":"1","template_name":"名","body":"  "}`, "本文を入力してください"},
		{fmt.Sprintf(`{"record_type":"1","template_name":"名","body":"%s"}`, strings.Repeat("あ", 2001)), "本文は2,000文字以内で入力してください"},
		{`{"record_type":"9","template_name":"名","body":"本文"}`, msgBadRequest},
	} {
		body := expectStatus(t, request(t, h, admin, "POST", "/api/diaries/templates", c.body), http.StatusBadRequest)
		if !strings.Contains(body, c.want) {
			t.Errorf("%s: 文言が違います: %s", c.body, body)
		}
	}

	var made DiaryTemplate
	json.Unmarshal(call(t, h, admin, "POST", "/api/diaries/templates",
		`{"record_type":"1","template_name":"受入の雛形","body":"【きょうのようす】\n"}`).Body.Bytes(), &made)
	if made.UpdatedAt == "" {
		t.Fatal("版が返っていません")
	}
	found := false
	for _, x := range templates() {
		found = found || x.DiaryTemplateID == made.DiaryTemplateID
	}
	if !found {
		t.Fatal("足した雛形が呼び出しの一覧に出ません")
	}

	var fixed DiaryTemplate
	json.Unmarshal(call(t, h, admin, "POST", "/api/diaries/templates", fmt.Sprintf(
		`{"diary_template_id":%d,"record_type":"1","template_name":"直した雛形","body":"本文","updated_at":%q}`,
		made.DiaryTemplateID, made.UpdatedAt)).Body.Bytes(), &fixed)
	if fixed.TemplateName != "直した雛形" || fixed.UpdatedAt <= made.UpdatedAt {
		t.Fatalf("直っていないか、版が進んでいません: %+v", fixed)
	}
	body := expectStatus(t, request(t, h, admin, "POST", "/api/diaries/templates", fmt.Sprintf(
		`{"diary_template_id":%d,"record_type":"1","template_name":"古い版","body":"本文","updated_at":%q}`,
		made.DiaryTemplateID, made.UpdatedAt)), http.StatusConflict)
	if !strings.Contains(body, "ほかの管理者が雛形を変えました。読み直してから変えてください。") {
		t.Fatalf("文言が違います: %s", body)
	}

	call(t, h, admin, "DELETE", fmt.Sprintf("/api/diaries/templates/%d", made.DiaryTemplateID), "")
	for _, x := range templates() {
		if x.DiaryTemplateID == made.DiaryTemplateID {
			t.Fatal("消した雛形が呼び出しの一覧に出ています")
		}
	}
	if op, _, _ := lastSettingLog(t, a, "m_diary_template"); op != opDelete {
		t.Fatalf("操作ログが 9:4 ではありません: %s", op)
	}
}
