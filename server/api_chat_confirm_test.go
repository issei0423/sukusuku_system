package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

/*
 * チャットの「確認しました」と、保護者の応答に入れない項目（GitHub Issue #454。受け入れテスト 03-017・03-018・03-019・03-023）
 * 典拠：基本設計書「確認しました」(4-7)・「メッセージの編集」(4-7)・「既読確認」(4-7)
 *      詳細設計書「チャットの「確認しました」と引用」(3-8)・「チャット」(4-14 (2)・(5))
 *
 * 画面側のモック（web/src/api/mock.ts の chatApi.confirmMessage）も同じ規則にしてある。web/tests/chatConfirm.test.ts が同じ観点を確かめる。
 * デモデータ：ルーム 6 は西田 太郎の個人チャット（さくら組）。保護者は 6、担任は 3（鈴木）、管理者は 1・2、ひまわり組の担任は 5
 */

const confirmRoom = "6"

// guardianPost は、西田 太郎の保護者が個人チャットへ送って、メッセージの ID を返す
func guardianPost(t *testing.T, a *app, h http.Handler, body string) int64 {
	t.Helper()
	return sentID(t, call(t, h, loginAs(a, 6, "guardian"), "POST", "/api/chat/rooms/"+confirmRoom+"/messages",
		`{"body":"`+body+`"}`).Body)
}

func confirmPath(id int64) string {
	return "/api/chat/messages/" + strconv.FormatInt(id, 10) + "/confirm"
}

func chatMsgPath(id int64, action string) string {
	return "/api/chat/messages/" + strconv.FormatInt(id, 10) + "/" + action
}

func confirmLogCount(a *app, id int64) int {
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_operation_log WHERE target_table = 't_chat_message' AND target_id = ? AND after_value LIKE '%確認しました%'`, id).Scan(&n)
	return n
}

func TestConfirmMessageByClassTeacher(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	guardian := loginAs(a, 6, "guardian")
	id := guardianPost(t, a, h, "あしたはお休みします")

	// 付ける前は、どちらの画面にも確認が無い
	if m := chatMessagesOf(t, h, suzuki, confirmRoom)[id]; m.ConfirmedAt != nil || m.ConfirmedStaffName != "" {
		t.Fatalf("付ける前に確認が出ている: %+v", m)
	}

	rec := call(t, h, suzuki, "POST", confirmPath(id), "")
	var got ChatMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.ConfirmedAt == nil || got.ConfirmedStaffName != "鈴木 浩之" {
		t.Fatalf("応答に、確認の時刻と押した職員の名前が入っていない: %s", rec.Body.String())
	}

	// 職員の一覧：時刻と押した職員の名前
	if m := chatMessagesOf(t, h, suzuki, confirmRoom)[id]; m.ConfirmedAt == nil || m.ConfirmedStaffName != "鈴木 浩之" {
		t.Fatalf("職員の一覧に確認が出ていない: %+v", m)
	}
	// 保護者の一覧：時刻だけ。押した職員の名前・ID・既読の人数を入れない（項目ごと出さない）
	raw := call(t, h, guardian, "GET", "/api/chat/rooms/"+confirmRoom+"/messages", "").Body.String()
	for _, key := range []string{"confirmed_staff_name", "confirmed_staff_id", "read_count", "guardian_read_count", "guardian_total"} {
		if strings.Contains(raw, `"`+key+`"`) {
			t.Fatalf("保護者の応答に %s が入っている: %s", key, raw)
		}
	}
	if m := chatMessagesOf(t, h, guardian, confirmRoom)[id]; m.ConfirmedAt == nil {
		t.Fatal("保護者の一覧に確認の時刻が出ていない")
	}
	// 職員の応答には、既読の人数が 0 でも入る
	if !strings.Contains(call(t, h, suzuki, "GET", "/api/chat/rooms/"+confirmRoom+"/messages", "").Body.String(), `"read_count":0`) {
		t.Fatal("職員の応答に read_count が入っていない")
	}

	// 操作ログは 1 件（機能：チャット、操作：更新。after_value に確認）
	if n := confirmLogCount(a, id); n != 1 {
		t.Fatalf("操作ログ = %d 件, want 1", n)
	}
}

func TestConfirmMessageTwiceKeepsFirstStaff(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")
	id := guardianPost(t, a, h, "ありがとうございます")
	call(t, h, suzuki, "POST", confirmPath(id), "")
	at := *chatMessagesOf(t, h, suzuki, confirmRoom)[id].ConfirmedAt

	// 管理者が重ねて押しても 200。最初に押した職員と時刻のまま、操作ログも増えない
	rec := call(t, h, admin, "POST", confirmPath(id), "")
	var got ChatMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.ConfirmedStaffName != "鈴木 浩之" || got.ConfirmedAt == nil || *got.ConfirmedAt != at {
		t.Fatalf("二重に押したら、最初のままのはず: %s", rec.Body.String())
	}
	if n := confirmLogCount(a, id); n != 1 {
		t.Fatalf("二重の確認で操作ログが増えた: %d 件", n)
	}
}

func TestConfirmMessageRefusals(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	kubota := loginAs(a, 5, "staff") // ひまわり組の担任
	guardian := loginAs(a, 6, "guardian")
	id := guardianPost(t, a, h, "お迎えは18時です")
	staffMsg := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/"+confirmRoom+"/messages", `{"body":"承知しました"}`).Body)

	cases := []struct {
		name   string
		c      *http.Cookie
		path   string
		status int
		text   string
	}{
		{"職員のメッセージには付けられない", suzuki, confirmPath(staffMsg), http.StatusBadRequest, "「確認しました」は保護者のメッセージにだけ付けられます。"},
		{"ほかのクラスの担任は読めない", kubota, confirmPath(id), http.StatusForbidden, "このチャンネルを参照する権限がありません"},
		{"保護者は押せない", guardian, confirmPath(id), http.StatusForbidden, "このチャンネルを参照する権限がありません"},
		{"無いメッセージ", suzuki, confirmPath(99999), http.StatusForbidden, "このチャンネルを参照する権限がありません"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rec := chatReq(h, c.c, "POST", c.path, "")
			if rec.Code != c.status || !strings.Contains(rec.Body.String(), c.text) {
				t.Fatalf("status = %d, body = %s; want %d %q", rec.Code, rec.Body.String(), c.status, c.text)
			}
		})
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message WHERE confirmed_at IS NOT NULL`).Scan(&n)
	if n != 0 {
		t.Fatalf("断ったのに %d 件に確認が入った", n)
	}
}

// 読めても書けない職員（フリー：今年度の担任クラスが無い一般）には付けさせない
func TestConfirmMessageRefusesStaffWhoCannotWrite(t *testing.T) {
	a, h := newTestApp(t)
	id := guardianPost(t, a, h, "お願いします")
	// 鈴木（アカウント 3）の担任を外してフリーにする。個人チャットの参加者のままなので、読めるが書けない
	if _, err := a.db.Exec(`DELETE FROM t_class_staff WHERE staff_id = 'S003'`); err != nil {
		t.Fatal(err)
	}
	free := loginAs(a, 3, "staff")
	if _, ok := chatMessagesOf(t, h, free, confirmRoom)[id]; !ok {
		t.Fatal("前提：フリーの職員は個人チャットを読めるはず")
	}
	rec := chatReq(h, free, "POST", confirmPath(id), "")
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "このメッセージに「確認しました」を付けられません。担任か管理者にご依頼ください。") {
		t.Fatalf("status = %d, body = %s; want 403", rec.Code, rec.Body.String())
	}
	if m := chatMessagesOf(t, h, loginAs(a, 1, "staff"), confirmRoom)[id]; m.ConfirmedAt != nil {
		t.Fatal("担任でない職員が付けられてしまった")
	}
}

func TestConfirmMessageAfterEditAndRetract(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	guardian := loginAs(a, 6, "guardian")

	// 保護者が編集しても、確認は残る
	id := guardianPost(t, a, h, "熱は下がりました")
	call(t, h, suzuki, "POST", confirmPath(id), "")
	call(t, h, guardian, "POST", chatMsgPath(id, "edit"), `{"body":"熱は下がりました。登園します"}`)
	m := chatMessagesOf(t, h, guardian, confirmRoom)[id]
	if m.ConfirmedAt == nil || m.EditedAt == nil {
		t.Fatalf("編集のあとも確認が残るはず: %+v", m)
	}

	// 保護者が取り消すと、確認の列は残るが、どちらの画面にも出さない
	call(t, h, guardian, "POST", chatMsgPath(id, "retract"), "")
	for name, c := range map[string]*http.Cookie{"保護者": guardian, "職員": suzuki} {
		m := chatMessagesOf(t, h, c, confirmRoom)[id]
		if m.ConfirmedAt != nil || m.ConfirmedStaffName != "" {
			t.Fatalf("%sの画面に、取り消したメッセージの確認が出ている: %+v", name, m)
		}
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message WHERE chat_message_id = ? AND confirmed_at IS NOT NULL`, id).Scan(&n)
	if n != 1 {
		t.Fatal("確認の列は残すはず")
	}

	// 取り消したメッセージには付けられない（409）
	id2 := guardianPost(t, a, h, "まちがえました")
	call(t, h, guardian, "POST", chatMsgPath(id2, "retract"), "")
	rec := chatReq(h, suzuki, "POST", confirmPath(id2), "")
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "このメッセージはすでに取り消されています") {
		t.Fatalf("取り消したメッセージ: %d %s", rec.Code, rec.Body.String())
	}
}
