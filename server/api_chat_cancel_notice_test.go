package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

/*
 * 取り消し・削除の確認と「対応の記録がない取り消し」の一覧、掲載の知らせの種類（GitHub Issue #454、受け入れテスト 03-028・03-030・03-038）
 * 典拠：図/画面詳細図「共通のダイアログと部品」(1-3) (4) 項目1・2、同「誤送信対応記録画面（管理者）」(4-4) 項目9、
 *      同「チャット画面（保護者・スマートフォン）」(4-2) 項目19、詳細設計書「チャット」(4-14 (7))
 *
 * 画面側のモック（web/src/api/mock.ts）も同じ規則にしてある。web/tests/chatCancelNotice.test.ts が同じ観点を確かめる。
 * 一覧の行の「読んでいた家庭の数」は、削除した時刻までの既読で数える（readers と同じ）。
 */

type pendingRowView struct {
	TargetType        string `json:"target_type"`
	ChatMessageID     int64  `json:"chat_message_id"`
	RoomName          string `json:"room_name"`
	ReadFamilyCount   int    `json:"read_family_count"`
	ReadGuardianCount int    `json:"read_guardian_count"`
}

func pendingRowOf(t *testing.T, h http.Handler, admin *http.Cookie, id int64) (pendingRowView, bool) {
	t.Helper()
	var rows []pendingRowView
	if err := json.Unmarshal(call(t, h, admin, "GET", "/api/chat/misdelivery/pending", "").Body.Bytes(), &rows); err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if r.ChatMessageID == id {
			return r, true
		}
	}
	return pendingRowView{}, false
}

func TestPendingRowHasKindAndReadFamilies(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")

	t.Run("種類は「チャット」（'1'）で、削除した時刻までに読んだ家庭と人数を載せる", func(t *testing.T) {
		id := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/3/messages", `{"body":"（誤送信）受入テスト 一覧の行"}`).Body)
		addRead(t, a, id, 6, now())
		addRead(t, a, id, 7, now())
		expectStatus(t, call(t, h, suzuki, "POST", "/api/chat/messages/"+itoa(id)+"/retract", ""), 200)
		row, ok := pendingRowOf(t, h, admin, id)
		if !ok {
			t.Fatal("取り消したメッセージが「対応の記録がない取り消し」に出ない")
		}
		if row.TargetType != "1" || row.ReadFamilyCount != 2 || row.ReadGuardianCount != 2 {
			t.Fatalf("行 = %+v, want 種類 1・2 家庭・2 名", row)
		}
	})

	t.Run("取り消したあとに読まれた分は数えない。だれも読んでいなければ 0", func(t *testing.T) {
		id := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/3/messages", `{"body":"（誤送信）読まれる前に取り消し"}`).Body)
		expectStatus(t, call(t, h, suzuki, "POST", "/api/chat/messages/"+itoa(id)+"/retract", ""), 200)
		addRead(t, a, id, 9, "2099-01-01T00:00:00")
		row, ok := pendingRowOf(t, h, admin, id)
		if !ok {
			t.Fatal("取り消したメッセージが一覧に出ない")
		}
		if row.ReadFamilyCount != 0 || row.ReadGuardianCount != 0 {
			t.Fatalf("行 = %+v, want 0 家庭・0 名（取り消したあとの既読は数えない）", row)
		}
	})
}

func TestHandoutNoticeCarriesType(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, 1, "staff")
	guardian := loginAs(a, 6, "guardian")
	id := handoutPost(t, h, admin, "受入テスト 知らせの種類", "")

	for name, c := range map[string]*http.Cookie{"職員": admin, "保護者": guardian} {
		var notice *ChatMessage
		for _, m := range chatMessagesOf(t, h, c, "1") {
			m := m
			if m.SourceType == "4" && m.SourceID != nil && *m.SourceID == id {
				notice = &m
			}
		}
		if notice == nil {
			t.Fatalf("%sの画面に掲載の知らせが無い", name)
		}
		if notice.HandoutType == nil || *notice.HandoutType != "1" {
			t.Fatalf("%sの画面：知らせの配布物の種類 = %v, want 1（園だより）", name, notice.HandoutType)
		}
	}
	for _, m := range chatMessagesOf(t, h, admin, "1") {
		if m.SourceType == "1" && m.HandoutType != nil {
			t.Fatalf("手入力のメッセージに配布物の種類が付いた: %d", m.ChatMessageID)
		}
	}
}
