package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

/*
 * ログインの失敗の文言と、残りの試行回数を示さないこと（GitHub Issue #454）
 * 典拠：基本設計書「入力項目の制約値とメッセージ一覧」(4-12)「メッセージ一覧」の共通・認証、
 *      図/画面詳細図「職員用トップ／保護者用トップ」(2-1) 項目2・7
 * モック（web/tests/loginScreen.test.tsx）と同じ観点で確かめる。
 */

func messageOf(t *testing.T, body string) apiError {
	t.Helper()
	var e apiError
	if err := json.Unmarshal([]byte(body), &e); err != nil {
		t.Fatalf("応答を読めない: %v (body: %s)", err, body)
	}
	return e
}

func TestLoginMessagesFollowTheMessageList(t *testing.T) {
	_, h := newTestApp(t)
	post := func(email, password, entrance string) apiError {
		rec := send(t, h, nil, "POST", "/api/login",
			`{"email":"`+email+`","password":"`+password+`","entrance":"`+entrance+`"}`)
		expectStatus(t, rec, http.StatusUnauthorized)
		if strings.Contains(rec.Body.String(), "残り") || strings.Contains(rec.Body.String(), "remaining") {
			t.Fatalf("残りの試行回数を示している: %s", rec.Body.String())
		}
		return messageOf(t, rec.Body.String())
	}

	t.Run("パスワード違い・登録の無いログインID", func(t *testing.T) {
		for _, email := range []string{"kubota@hoiku.example.jp", "nobody-k1@hoiku.example.jp"} {
			if e := post(email, "wrong-password", "staff"); e.Kind != "credential" || e.Message != "IDまたはパスワードが違います。" {
				t.Fatalf("%s: %+v", email, e)
			}
		}
	})
	t.Run("系統の違う入口（保護者が職員用から・職員が保護者用から）", func(t *testing.T) {
		want := "このアカウントではこちらからログインできません。ご案内する入口からログインしてください。"
		if e := post("nishida.t@example.jp", "pass1234", "staff"); e.Kind != "wrong_entrance" || e.Message != want || e.Correct != "guardian" {
			t.Fatalf("保護者が職員用から: %+v", e)
		}
		if e := post("kubota@hoiku.example.jp", "pass1234", "guardian"); e.Kind != "wrong_entrance" || e.Message != want || e.Correct != "staff" {
			t.Fatalf("職員が保護者用から: %+v", e)
		}
	})
	t.Run("停止中のアカウント", func(t *testing.T) {
		if e := post("suzuki.h@example.jp", "pass1234", "guardian"); e.Kind != "suspended" || e.Message != "このアカウントは使えません。園へご連絡ください。" {
			t.Fatalf("%+v", e)
		}
	})
	t.Run("ロック中：5回目の失敗から、ロックの旨だけを示す", func(t *testing.T) {
		for i := 1; i <= 4; i++ {
			if e := post("endo@hoiku.example.jp", "wrong-password", "staff"); e.Kind != "credential" {
				t.Fatalf("%d 回目: %+v", i, e)
			}
		}
		want := "ログインを一定時間受け付けません。しばらく待つか、管理者へご連絡ください。"
		if e := post("endo@hoiku.example.jp", "wrong-password", "staff"); e.Kind != "locked" || e.Message != want {
			t.Fatalf("5 回目: %+v", e)
		}
		if e := post("endo@hoiku.example.jp", "pass1234", "staff"); e.Kind != "locked" || e.Message != want {
			t.Fatalf("正しいパスワードでもロック: %+v", e)
		}
	})
}

func TestLoginWithEmptyIDIsNotACredentialFailure(t *testing.T) {
	_, h := newTestApp(t)
	for i := 0; i < 8; i++ {
		rec := send(t, h, nil, "POST", "/api/login", `{"email":"  ","password":"pass1234","entrance":"staff"}`)
		expectStatus(t, rec, http.StatusBadRequest)
		e := messageOf(t, rec.Body.String())
		if e.Kind != "login_id_required" || e.Message != "ログインIDを入力してください。" {
			t.Fatalf("%+v", e)
		}
	}
	// 失敗の回数にも、送信元の上限にも数えない
	login(t, h, "endo@hoiku.example.jp", "pass1234", "staff")
}

func TestPasswordChangeFirstMessage(t *testing.T) {
	a, h := newTestApp(t)
	murata := loginAs(a, 4, "staff") // 一時パスワード中
	rec := request(t, h, murata, "GET", "/api/children", "")
	expectProcedure(t, rec, procedurePassword)
	if e := messageOf(t, rec.Body.String()); e.Message != "パスワードの変更が完了するまで、他の機能はご利用いただけません。" {
		t.Fatalf("message = %q", e.Message)
	}
}
