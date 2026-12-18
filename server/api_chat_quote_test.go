package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

/*
 * チャットの「この連絡について園にたずねる」（閲覧のみの場から）：たずねられる個人チャット（ask_rooms）と、お知らせの引用
 * （GitHub Issue #454、受け入れテスト 03-014・03-015）
 * 典拠：基本設計書「園にたずねる（閲覧のみの場から）」(4-7)、詳細設計書「チャット」(4-14 (1)・(2)・(3))、
 *      同「チャットの「確認しました」と引用」(3-8)、同「本書で決めたこと」(10) D-36、同「本書で足す文言」(4-1 (6))
 *
 * 画面側のモック（web/src/api/mock.ts）も同じ規則にしてある。web/tests/chatAsk.test.ts が同じ観点を確かめる。
 * デモデータ：さくら組のクラスグループは room 3（担任の鈴木 = アカウント 3 が送った ID 3 のお知らせがある）、園全体は room 1
 * （管理者が送った ID 1 のお知らせがある）、西田 拓也（アカウント 6・G001）の個人チャットは room 6（西田 太郎 C001）。
 * きょうだいの場合は、G001 に遠藤 花子（C002・さくら組・2025-03-12 生まれ）と井上 空（C013・ひまわり組・2024-05-14 生まれ）を足す。
 */

type askRoomJSON struct {
	ChatRoomID int64  `json:"chat_room_id"`
	ChildID    string `json:"child_id"`
	ChildName  string `json:"child_name"`
}

// askRoomsIn は、その利用者の一覧（GET /api/chat/rooms）のうち、指定のチャンネルの ask_rooms を返す。キーが無ければ nil
func askRoomsIn(t *testing.T, h http.Handler, c *http.Cookie, roomID int64) []askRoomJSON {
	t.Helper()
	var views []struct {
		Room struct {
			ChatRoomID int64 `json:"chat_room_id"`
		} `json:"room"`
		AskRooms []askRoomJSON `json:"ask_rooms"`
	}
	body := expectStatus(t, call(t, h, c, "GET", "/api/chat/rooms", ""), http.StatusOK)
	if err := json.Unmarshal([]byte(body), &views); err != nil {
		t.Fatal(err)
	}
	for _, v := range views {
		if v.Room.ChatRoomID == roomID {
			return v.AskRooms
		}
	}
	t.Fatalf("チャンネル %d が一覧に無い", roomID)
	return nil
}

// sendQuoted は、お知らせを引用して送る（POST /api/chat/rooms/{room}/messages）。状態・誤りの文言・作ったメッセージの ID を返す
func sendQuoted(t *testing.T, h http.Handler, c *http.Cookie, room int64, quoteID int64, text string) (int, string, int64) {
	t.Helper()
	b, _ := json.Marshal(map[string]any{"body": text, "quote_message_id": quoteID})
	rec := send(t, h, c, "POST", "/api/chat/rooms/"+itoa(room)+"/messages", string(b))
	var ok struct {
		ID int64 `json:"chat_message_id"`
	}
	json.Unmarshal(rec.Body.Bytes(), &ok)
	var e apiError
	json.Unmarshal(rec.Body.Bytes(), &e)
	return rec.Code, e.Message, ok.ID
}

// personalRoomOf は、園児の個人チャットの ID
func personalRoomOf(t *testing.T, a *app, childID string) int64 {
	t.Helper()
	var id int64
	if err := a.db.QueryRow(`SELECT chat_room_id FROM m_chat_room WHERE room_type = '4' AND child_id = ?`, childID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// linkSibling は、G001（アカウント 6）に、もう1人の園児を有効な紐づけで足し、その個人チャットへ参加させる。個人チャットの ID を返す
func linkSibling(t *testing.T, a *app, childID string) int64 {
	t.Helper()
	room := personalRoomOf(t, a, childID)
	if _, err := a.db.Exec(`INSERT INTO t_guardian_child (guardian_id, child_id, relationship, link_status, linked_at)
		VALUES ('G001', ?, '父', '1', '2026-04-01T09:00:00')`, childID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.db.Exec(`INSERT INTO t_chat_member (chat_room_id, account_id, joined_at, left_at) VALUES (?, 6, '2026-04-01T09:00:00', NULL)`, room); err != nil {
		t.Fatal(err)
	}
	return room
}

func TestAskRooms(t *testing.T) {
	a, h := newTestApp(t)
	g := loginAs(a, 6, "guardian")

	t.Run("園チャットもクラスグループも、紐づけが有効な自児の個人チャットが1つ", func(t *testing.T) {
		for _, room := range []int64{1, 3} {
			got := askRoomsIn(t, h, g, room)
			if len(got) != 1 || got[0] != (askRoomJSON{ChatRoomID: 6, ChildID: "C001", ChildName: "西田 太郎"}) {
				t.Fatalf("room %d の ask_rooms = %+v, want 西田 太郎の個人チャット(room 6)", room, got)
			}
		}
	})

	t.Run("個人チャットと、職員には返さない", func(t *testing.T) {
		if got := askRoomsIn(t, h, g, 6); got != nil {
			t.Fatalf("個人チャットの ask_rooms = %+v, want なし", got)
		}
		for _, room := range []int64{1, 3, 6} {
			if got := askRoomsIn(t, h, loginAs(a, 3, "staff"), room); got != nil {
				t.Fatalf("職員の ask_rooms = %+v, want なし", got)
			}
		}
	})

	t.Run("きょうだいは年上の子から並ぶ。クラスグループはそのクラスの子だけ", func(t *testing.T) {
		a, h := newTestApp(t)
		g := loginAs(a, 6, "guardian")
		linkSibling(t, a, "C002") // さくら組
		linkSibling(t, a, "C013") // ひまわり組。いちばん年上
		idsOf := func(room int64) string {
			ids := []string{}
			for _, x := range askRoomsIn(t, h, g, room) {
				ids = append(ids, x.ChildID)
			}
			return strings.Join(ids, ",")
		}
		if got := idsOf(1); got != "C013,C002,C001" {
			t.Fatalf("園チャットの ask_rooms = %s, want C013,C002,C001（年上から）", got)
		}
		if got := idsOf(3); got != "C002,C001" {
			t.Fatalf("さくら組の ask_rooms = %s, want C002,C001（ひまわり組の C013 は入れない）", got)
		}
	})

	t.Run("猶予中だけの紐づけと、外れた個人チャットは入れない", func(t *testing.T) {
		a, h := newTestApp(t)
		g := loginAs(a, 6, "guardian")
		a.db.Exec(`UPDATE t_guardian_child SET link_status = '3' WHERE guardian_id = 'G001' AND child_id = 'C001'`)
		if got := askRoomsIn(t, h, g, 1); got != nil {
			t.Fatalf("猶予中の ask_rooms = %+v, want なし（ボタンを出さない）", got)
		}
		a.db.Exec(`UPDATE t_guardian_child SET link_status = '1' WHERE guardian_id = 'G001' AND child_id = 'C001'`)
		a.db.Exec(`UPDATE t_chat_member SET left_at = '2026-09-01T00:00:00' WHERE chat_room_id = 6 AND account_id = 6`)
		if got := askRoomsIn(t, h, g, 1); got != nil {
			t.Fatalf("個人チャットから外れたあとの ask_rooms = %+v, want なし", got)
		}
	})
}

func TestQuoteNotice(t *testing.T) {
	a, h := newTestApp(t)
	g := loginAs(a, 6, "guardian")
	suzuki := loginAs(a, 3, "staff")

	t.Run("お知らせを引用して送れる。冒頭・チャンネル名は保護者にも職員にも返り、元のチャンネルも返る", func(t *testing.T) {
		code, msg, id := sendQuoted(t, h, g, 6, 3, "受入テスト 持ち物は何ですか")
		if code != http.StatusOK || id == 0 {
			t.Fatalf("引用つきの送信 = %d %q", code, msg)
		}
		for who, c := range map[string]*http.Cookie{"保護者": g, "職員": suzuki} {
			m := chatMessagesOf(t, h, c, "6")[id]
			if m.QuoteMessageID == nil || *m.QuoteMessageID != 3 {
				t.Fatalf("%s: quote_message_id = %v, want 3", who, m.QuoteMessageID)
			}
			if m.QuoteExcerpt == nil || *m.QuoteExcerpt != "9時に園庭でお願いします。" {
				t.Fatalf("%s: quote_excerpt = %v", who, m.QuoteExcerpt)
			}
			if m.QuoteRoomName == nil || *m.QuoteRoomName != "さくら組" || m.QuoteDeleted {
				t.Fatalf("%s: quote_room_name = %v, quote_deleted = %v", who, m.QuoteRoomName, m.QuoteDeleted)
			}
			if m.QuoteRoomID == nil || *m.QuoteRoomID != 3 {
				t.Fatalf("%s: quote_room_id = %v, want 3", who, m.QuoteRoomID)
			}
		}
		// 保護者が個人チャットへ送ったので未対応に戻る（既存の規則）
		var st string
		a.db.QueryRow(`SELECT thread_status FROM m_chat_room WHERE chat_room_id = 6`).Scan(&st)
		if st != "1" {
			t.Fatalf("thread_status = %q, want 1", st)
		}
		// 引用を持たないメッセージには、引用の項目が無い
		plain := chatMessagesOf(t, h, g, "6")[4]
		if plain.QuoteMessageID != nil || plain.QuoteExcerpt != nil || plain.QuoteDeleted {
			t.Fatalf("引用の無いメッセージに引用が付いた: %+v", plain)
		}
	})

	t.Run("冒頭は先頭の40文字まで", func(t *testing.T) {
		a.db.Exec(`UPDATE t_chat_message SET body = ? WHERE chat_message_id = 1`, strings.Repeat("あ", 39)+"いうえお")
		_, _, id := sendQuoted(t, h, g, 6, 1, "受入テスト 長い引用")
		m := chatMessagesOf(t, h, g, "6")[id]
		if m.QuoteExcerpt == nil || *m.QuoteExcerpt != strings.Repeat("あ", 39)+"い" {
			t.Fatalf("quote_excerpt = %v, want 先頭の40文字", m.QuoteExcerpt)
		}
	})

	t.Run("引用できないもの（個人チャット・参加していないチャンネル・職員チャット・無いメッセージ）は400", func(t *testing.T) {
		// ID 4 は自分の個人チャット、7 は遠藤 花子の個人チャット、8 は職員チャットのメッセージ
		var himawari int64
		a.db.Exec(`INSERT INTO t_chat_message (chat_room_id, sender_account_id, body, source_type, sent_at, is_deleted) VALUES (4, 5, 'ひまわり組のお知らせ', '1', '2026-09-01T10:00:00', 0)`)
		a.db.QueryRow(`SELECT MAX(chat_message_id) FROM t_chat_message`).Scan(&himawari)
		for name, id := range map[string]int64{"自分の個人チャットのメッセージ": 4, "ほかの家庭の個人チャット": 7, "参加していないクラスのお知らせ": himawari, "職員チャット": 8, "ないメッセージ": 99999, "0": 0} {
			code, msg, _ := sendQuoted(t, h, g, 6, id, "受入テスト 引用できない")
			if code != http.StatusBadRequest || msg != msgQuoteUnreadable {
				t.Fatalf("%s: = %d %q, want 400 %q", name, code, msg, msgQuoteUnreadable)
			}
		}
		var n int
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message WHERE body = '受入テスト 引用できない'`).Scan(&n)
		if n != 0 {
			t.Fatalf("引用の検査で止めたのに %d 件保存された", n)
		}
	})

	t.Run("送り先が、そのチャンネルの ask_rooms に入っていなければ400", func(t *testing.T) {
		a, h := newTestApp(t)
		g := loginAs(a, 6, "guardian")
		himawariKid := linkSibling(t, a, "C013") // ひまわり組の子
		// さくら組のお知らせ（ID 3）を、ひまわり組の子の個人チャットへ引用して送る
		code, msg, _ := sendQuoted(t, h, g, himawariKid, 3, "受入テスト 別の子")
		if code != http.StatusBadRequest || msg != msgQuoteUnreadable {
			t.Fatalf("さくら組のお知らせをひまわり組の子で引用 = %d %q, want 400", code, msg)
		}
		// 園全体のお知らせ（ID 1）は、どちらの子でも引用できる
		if code, msg, _ := sendQuoted(t, h, g, himawariKid, 1, "受入テスト 園全体"); code != http.StatusOK {
			t.Fatalf("園全体のお知らせをひまわり組の子で引用 = %d %q, want 200", code, msg)
		}
	})

	t.Run("引用を付けられるのは、保護者が個人チャットへ送るときだけ", func(t *testing.T) {
		code, msg, _ := sendQuoted(t, h, suzuki, 6, 3, "受入テスト 職員の引用")
		if code != http.StatusBadRequest || msg != msgBadRequest {
			t.Fatalf("職員の引用 = %d %q, want 400 %q", code, msg, msgBadRequest)
		}
		// 保護者が閲覧のみの場へ引用つきで送る（投稿できないので 403）
		code, _, _ = sendQuoted(t, h, g, 3, 3, "受入テスト 保護者がクラスへ")
		if code != http.StatusForbidden {
			t.Fatalf("保護者がクラスグループへ = %d, want 403", code)
		}
	})

	t.Run("元を読めない職員には、冒頭とチャンネルを返さない", func(t *testing.T) {
		_, _, id := sendQuoted(t, h, g, 6, 3, "受入テスト 外れた職員")
		// 鈴木が、お知らせより前に、さくら組のクラスグループから外れていた
		a.db.Exec(`UPDATE t_chat_member SET left_at = '2026-09-01T00:00:00' WHERE chat_room_id = 3 AND account_id = 3`)
		m := chatMessagesOf(t, h, suzuki, "6")[id]
		if m.QuoteMessageID == nil || *m.QuoteMessageID != 3 {
			t.Fatalf("quote_message_id = %v, want 3（引用の列は残す）", m.QuoteMessageID)
		}
		if m.QuoteExcerpt != nil || m.QuoteRoomName != nil || m.QuoteRoomID != nil || m.QuoteDeleted {
			t.Fatalf("読めない職員に引用の中身を返した: %v %v %v %v", m.QuoteExcerpt, m.QuoteRoomName, m.QuoteRoomID, m.QuoteDeleted)
		}
		a.db.Exec(`UPDATE t_chat_member SET left_at = NULL WHERE chat_room_id = 3 AND account_id = 3`)
	})

	t.Run("引用した元が取り消されたら、取り消されたメッセージの表示にし、冒頭を返さない。新しい引用は400", func(t *testing.T) {
		a, h := newTestApp(t)
		g := loginAs(a, 6, "guardian")
		suzuki := loginAs(a, 3, "staff")
		_, _, id := sendQuoted(t, h, g, 6, 3, "受入テスト 取り消す前の引用")
		expectStatus(t, call(t, h, suzuki, "POST", "/api/chat/messages/3/retract", ""), http.StatusOK)
		for who, c := range map[string]*http.Cookie{"保護者": g, "職員": suzuki} {
			m := chatMessagesOf(t, h, c, "6")[id]
			if m.QuoteMessageID == nil || *m.QuoteMessageID != 3 || !m.QuoteDeleted || m.QuoteExcerpt != nil {
				t.Fatalf("%s: 取り消された引用 = id %v, deleted %v, excerpt %v", who, m.QuoteMessageID, m.QuoteDeleted, m.QuoteExcerpt)
			}
		}
		code, msg, _ := sendQuoted(t, h, g, 6, 3, "受入テスト 取り消したあとの引用")
		if code != http.StatusBadRequest || msg != msgQuoteRetracted {
			t.Fatalf("取り消したお知らせの引用 = %d %q, want 400 %q", code, msg, msgQuoteRetracted)
		}
		var n int
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message WHERE body = '受入テスト 取り消したあとの引用'`).Scan(&n)
		if n != 0 {
			t.Fatalf("取り消したお知らせを引用したメッセージが %d 件保存された", n)
		}
	})

	t.Run("編集しても引用は変わらない", func(t *testing.T) {
		_, _, id := sendQuoted(t, h, g, 6, 3, "受入テスト 編集前")
		expectStatus(t, call(t, h, g, "POST", "/api/chat/messages/"+strconv.FormatInt(id, 10)+"/edit", `{"body":"受入テスト 編集後"}`), http.StatusOK)
		m := chatMessagesOf(t, h, g, "6")[id]
		if m.Body != "受入テスト 編集後" || m.QuoteMessageID == nil || *m.QuoteMessageID != 3 {
			t.Fatalf("編集後 = %q, quote %v", m.Body, m.QuoteMessageID)
		}
	})
}

// 一般が園チャットへ送ると 403。文言は、保護者が書けないチャンネルと同じ（受け入れテスト 03-011。モックの chatApi.send も同じ文）
func TestGeneralStaffCannotPostToSchoolWide(t *testing.T) {
	a, h := newTestApp(t)
	for name, c := range map[string]*http.Cookie{"一般": loginAs(a, 3, "staff"), "保護者": loginAs(a, 6, "guardian")} {
		rec := send(t, h, c, "POST", "/api/chat/rooms/1/messages", `{"body":"受入テスト 園チャットへ"}`)
		if rec.Code != http.StatusForbidden || messageOf(t, rec.Body.String()).Message != "このチャンネルへは投稿できません" {
			t.Fatalf("%sが園チャットへ送る = %d %s, want 403 このチャンネルへは投稿できません", name, rec.Code, rec.Body.String())
		}
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message WHERE body = '受入テスト 園チャットへ'`).Scan(&n)
	if n != 0 {
		t.Fatalf("保存された: %d 件", n)
	}
}
