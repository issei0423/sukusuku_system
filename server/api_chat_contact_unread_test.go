package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

/*
 * チャットの「この日の連絡帳について園にたずねる」（連絡帳の引用 quote_contact_date）と、「まだ読んでいない家庭」（unread-families）
 * （GitHub Issue #454、受け入れテスト 03-016・03-020・03-021・02-041）
 * 典拠：基本設計書「園にたずねる」(4-5)・「既読確認」(4-7)、詳細設計書「チャット」(4-14 (2)・(3)・(6))、同「チャットの「確認しました」と引用」(3-8)、
 *      同「本書で決めたこと」(10) D-38、同「本書で足す文言」(4-1 (6))、要件定義書「緊急連絡先の保持」(4-1-1)
 *
 * 画面側のモック（web/src/api/mock.ts）も同じ規則にしてある。web/tests/chatContactUnread.test.ts が同じ観点を確かめる。
 * デモデータ：西田 拓也（アカウント 6・G001）の個人チャットは room 6（西田 太郎 C001）。さくら組のクラスグループは room 3
 * （保護者はアカウント 6・7・9・10 = C001・C002・C004・C005）。園全体は room 1。担任の鈴木はアカウント 3（さくら組）、ひまわり組の担任は 5。
 */

func sendContactQuote(t *testing.T, h http.Handler, c *http.Cookie, room int64, body map[string]any) (int, string, int64) {
	t.Helper()
	b, _ := json.Marshal(body)
	rec := send(t, h, c, "POST", "/api/chat/rooms/"+itoa(room)+"/messages", string(b))
	var ok struct {
		ID int64 `json:"chat_message_id"`
	}
	json.Unmarshal(rec.Body.Bytes(), &ok)
	var e apiError
	json.Unmarshal(rec.Body.Bytes(), &e)
	return rec.Code, e.Message, ok.ID
}

func TestContactQuote(t *testing.T) {
	a, h := newTestApp(t)
	g := loginAs(a, 6, "guardian")
	suzuki := loginAs(a, 3, "staff")
	count := func() (n int) {
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message`).Scan(&n)
		return
	}

	t.Run("その日の連絡帳を引用して送れる。保護者にも職員にも日付が返り、職員には連絡帳へ移れるかが返る", func(t *testing.T) {
		code, msg, id := sendContactQuote(t, h, g, 6, map[string]any{"body": "受入テスト 連絡帳の質問", "quote_contact_date": today()})
		if code != http.StatusOK || id == 0 {
			t.Fatalf("連絡帳の引用つきの送信 = %d %q", code, msg)
		}
		for who, c := range map[string]*http.Cookie{"保護者": g, "職員": suzuki} {
			m := chatMessagesOf(t, h, c, "6")[id]
			if m.QuoteContactDate == nil || *m.QuoteContactDate != today() {
				t.Fatalf("%s: quote_contact_date = %v, want %s", who, m.QuoteContactDate, today())
			}
			if m.QuoteMessageID != nil {
				t.Fatalf("%s: お知らせの引用まで付いた", who)
			}
		}
		if m := chatMessagesOf(t, h, suzuki, "6")[id]; m.QuoteContactReadable == nil || !*m.QuoteContactReadable {
			t.Fatalf("担任の quote_contact_readable = %v, want true", m.QuoteContactReadable)
		}
		if m := chatMessagesOf(t, h, g, "6")[id]; m.QuoteContactReadable != nil {
			t.Fatalf("保護者の応答に quote_contact_readable がある")
		}
		// 保護者が個人チャットへ送ったので未対応に戻る（既存の規則）
		var st string
		a.db.QueryRow(`SELECT thread_status FROM m_chat_room WHERE chat_room_id = 6`).Scan(&st)
		if st != "1" {
			t.Fatalf("thread_status = %q, want 1", st)
		}
		// 引用の無いメッセージには付かない
		if plain := chatMessagesOf(t, h, g, "6")[4]; plain.QuoteContactDate != nil {
			t.Fatalf("引用の無いメッセージに連絡帳の引用が付いた")
		}
	})

	t.Run("連絡帳のその日のページが空でも、過去の日は引用できる", func(t *testing.T) {
		if code, msg, _ := sendContactQuote(t, h, g, 6, map[string]any{"body": "受入テスト 空の日", "quote_contact_date": "2026-01-05"}); code != http.StatusOK {
			t.Fatalf("過去の日の引用 = %d %q", code, msg)
		}
	})

	t.Run("日付の形が違う・今日より先は400で、保存しない", func(t *testing.T) {
		before := count()
		for name, d := range map[string]string{"形が違う": "12/17", "ない日": "2026-02-30", "空": "", "明日以降": "2099-01-01"} {
			code, msg, _ := sendContactQuote(t, h, g, 6, map[string]any{"body": "受入テスト " + name, "quote_contact_date": d})
			if code != http.StatusBadRequest || msg != msgContactBadDate {
				t.Fatalf("%s: = %d %q, want 400 %q", name, code, msg, msgContactBadDate)
			}
		}
		if count() != before {
			t.Fatalf("誤りの送信が保存された")
		}
	})

	t.Run("2つの引用を同時に付けない。職員・個人チャット以外は引用できない（400）", func(t *testing.T) {
		before := count()
		code, msg, _ := sendContactQuote(t, h, g, 6, map[string]any{"body": "受入テスト 2つ", "quote_contact_date": today(), "quote_message_id": 3})
		if code != http.StatusBadRequest || msg != msgBadRequest {
			t.Fatalf("2つの引用 = %d %q, want 400 %q", code, msg, msgBadRequest)
		}
		if code, msg, _ := sendContactQuote(t, h, suzuki, 6, map[string]any{"body": "受入テスト 職員", "quote_contact_date": today()}); code != http.StatusBadRequest || msg != msgBadRequest {
			t.Fatalf("職員の引用 = %d %q, want 400 %q", code, msg, msgBadRequest)
		}
		if count() != before {
			t.Fatalf("誤りの送信が保存された")
		}
	})

	t.Run("紐づけが有効でない保護者は403（連絡帳に書けない）", func(t *testing.T) {
		a.db.Exec(`UPDATE t_guardian_child SET link_status = '2' WHERE guardian_id = 'G001' AND child_id = 'C001'`)
		defer a.db.Exec(`UPDATE t_guardian_child SET link_status = '1' WHERE guardian_id = 'G001' AND child_id = 'C001'`)
		before := count()
		code, msg, _ := sendContactQuote(t, h, g, 6, map[string]any{"body": "受入テスト 終了", "quote_contact_date": today()})
		if code != http.StatusForbidden || msg != "このチャンネルへは投稿できません" {
			t.Fatalf("終了した紐づけ = %d %q, want 403", code, msg)
		}
		if count() != before {
			t.Fatalf("誤りの送信が保存された")
		}
	})
}

type unreadFamiliesView struct {
	FamilyTotal int  `json:"family_total"`
	UnreadCount int  `json:"unread_count"`
	OtherClass  bool `json:"other_class"`
	Families    []struct {
		ChildID   string `json:"child_id"`
		ChildName string `json:"child_name"`
		ClassName string `json:"class_name"`
		Guardians []struct {
			GuardianName string  `json:"guardian_name"`
			Relationship string  `json:"relationship"`
			PhoneNumber1 *string `json:"phone_number1"`
			PhoneNumber2 *string `json:"phone_number2"`
			ContactOrder int     `json:"contact_order"`
		} `json:"guardians"`
	} `json:"families"`
}

func unreadOf(t *testing.T, h http.Handler, c *http.Cookie, messageID int64) unreadFamiliesView {
	t.Helper()
	var v unreadFamiliesView
	body := expectStatus(t, chatReq(h, c, "GET", "/api/chat/messages/"+itoa(messageID)+"/unread-families", ""), http.StatusOK)
	if err := json.Unmarshal([]byte(body), &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func (v unreadFamiliesView) ids() string {
	s := ""
	for i, f := range v.Families {
		if i > 0 {
			s += ","
		}
		s += f.ChildID
	}
	return s
}

func TestUnreadFamilies(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")

	t.Run("まだ読んでいない家庭を、園児のよみの順に、保護者の氏名・続柄・連絡先つきで返す", func(t *testing.T) {
		v := unreadOf(t, h, suzuki, 3)
		if v.FamilyTotal != 4 || v.UnreadCount != 4 || v.OtherClass {
			t.Fatalf("家庭 = %d・未読 %d・other_class %v, want 4・4・false", v.FamilyTotal, v.UnreadCount, v.OtherClass)
		}
		// えんどう（C002）・くぼた（C005）・にしだ（C001）・むらた（C004）
		if got := v.ids(); got != "C002,C005,C001,C004" {
			t.Fatalf("並び = %s, want C002,C005,C001,C004（よみの順）", got)
		}
		f := v.Families[0]
		if f.ChildName != "遠藤 花子" || f.ClassName != "さくら組" || len(f.Guardians) != 1 {
			t.Fatalf("1 件目 = %+v", f)
		}
		g := f.Guardians[0]
		if g.GuardianName != "遠藤 直人" || g.Relationship == "" || g.PhoneNumber1 == nil || *g.PhoneNumber1 != "090-0000-0002" || g.PhoneNumber2 != nil {
			t.Fatalf("保護者 = %+v", g)
		}
	})

	t.Run("家庭の誰かが読めば、その家庭は出さない。父母のどちらかが読んでいれば届いている", func(t *testing.T) {
		for _, q := range []string{
			`INSERT INTO m_account (account_id, email, password_hash, role, status, is_temp_password, failed_login_count,
				terms_version, terms_agreed_at, created_at, updated_at)
				VALUES (50, 'nishida.m@example.jp', '!pass1234', '3', '1', 0, 0, '1.1', '2025-06-10T10:00:00', '2025-06-10T10:00:00', '2025-06-10T10:00:00')`,
			`INSERT INTO m_guardian (guardian_id, account_id, guardian_name, phone_number1, phone_number2, created_at, updated_at)
				VALUES ('G050', 50, '西田 母', '090-5555-0000', '03-1111-2222', '2025-06-10T10:00:00', '2025-06-10T10:00:00')`,
			`INSERT INTO t_guardian_child (guardian_id, child_id, relationship, link_status, linked_at, contact_order)
				VALUES ('G050', 'C001', '母', '1', '2025-06-10T10:00:00', 2)`,
			`INSERT INTO t_chat_member (chat_room_id, account_id, joined_at, left_at) VALUES (3, 50, '2025-06-10T10:00:00', NULL)`,
		} {
			if _, err := a.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		v := unreadOf(t, h, suzuki, 3)
		if v.FamilyTotal != 4 || v.UnreadCount != 4 {
			t.Fatalf("母が加わっても家庭の数は変わらない = %d・%d", v.FamilyTotal, v.UnreadCount)
		}
		for _, f := range v.Families {
			if f.ChildID == "C001" {
				if len(f.Guardians) != 2 || f.Guardians[0].GuardianName != "西田 拓也" || f.Guardians[1].GuardianName != "西田 母" ||
					f.Guardians[1].PhoneNumber2 == nil || *f.Guardians[1].PhoneNumber2 != "03-1111-2222" {
					t.Fatalf("C001 の保護者 = %+v, want 連絡順に 父・母", f.Guardians)
				}
			}
		}
		// 母だけが読んでも、西田 太郎の家庭は届いている
		addRead(t, a, 3, 50, now())
		v = unreadOf(t, h, suzuki, 3)
		if v.FamilyTotal != 4 || v.UnreadCount != 3 || v.ids() != "C002,C005,C004" {
			t.Fatalf("母が読んだあと = 家庭 %d・未読 %d・%s, want 4・3・C002,C005,C004", v.FamilyTotal, v.UnreadCount, v.ids())
		}
		addRead(t, a, 3, 7, now())
		if got := unreadOf(t, h, admin, 3); got.UnreadCount != 2 || got.ids() != "C005,C004" {
			t.Fatalf("遠藤も読んだあと = %d・%s", got.UnreadCount, got.ids())
		}
	})

	t.Run("全員が読めば 0 家庭", func(t *testing.T) {
		for _, acc := range []int64{6, 9, 10} {
			addRead(t, a, 3, acc, now())
		}
		v := unreadOf(t, h, suzuki, 3)
		if v.UnreadCount != 0 || len(v.Families) != 0 || v.FamilyTotal != 4 {
			t.Fatalf("全員読んだ = %+v", v)
		}
	})

	t.Run("一般は自クラスの家庭だけ。ほかのクラスの家庭があれば other_class。管理者は全家庭", func(t *testing.T) {
		a, h := newTestApp(t)
		suzuki := loginAs(a, 3, "staff")
		admin := loginAs(a, 1, "staff")
		// 園全体（room 1）に、ひまわり組の家庭（井上 空 C013）を加える
		v := unreadOf(t, h, suzuki, 1)
		if v.FamilyTotal != 4 || v.UnreadCount != 4 || v.OtherClass {
			// デモデータの C013 には保護者がいないので、ほかのクラスの家庭は無い
			t.Fatalf("鈴木 = %+v", v)
		}
		for _, q := range []string{
			`INSERT INTO m_account (account_id, email, password_hash, role, status, is_temp_password, failed_login_count,
				terms_version, terms_agreed_at, created_at, updated_at)
				VALUES (60, 'inoue@example.jp', '!pass1234', '3', '1', 0, 0, '1.1', '2025-06-10T10:00:00', '2025-06-10T10:00:00', '2025-06-10T10:00:00')`,
			`INSERT INTO m_guardian (guardian_id, account_id, guardian_name, phone_number1, created_at, updated_at)
				VALUES ('G060', 60, '井上 父', '090-6000-0000', '2025-06-10T10:00:00', '2025-06-10T10:00:00')`,
			`INSERT INTO t_guardian_child (guardian_id, child_id, relationship, link_status, linked_at, contact_order)
				VALUES ('G060', 'C013', '父', '1', '2025-06-10T10:00:00', 1)`,
			`INSERT INTO t_chat_member (chat_room_id, account_id, joined_at, left_at) VALUES (1, 60, '2025-06-10T10:00:00', NULL)`,
		} {
			if _, err := a.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		v = unreadOf(t, h, suzuki, 1)
		if v.FamilyTotal != 4 || v.UnreadCount != 4 || !v.OtherClass {
			t.Fatalf("鈴木（さくら組）= %+v, want 自クラスの 4 家庭と other_class", v)
		}
		for _, f := range v.Families {
			if f.ChildID == "C013" {
				t.Fatalf("一般にひまわり組の家庭（電話番号まで）を返した")
			}
		}
		v = unreadOf(t, h, admin, 1)
		if v.FamilyTotal != 5 || v.UnreadCount != 5 || v.OtherClass || v.ids() != "C002,C013,C005,C001,C004" && v.ids() != "C002,C005,C001,C004,C013" {
			t.Fatalf("管理者 = %d・%d・%s・%v, want 全 5 家庭", v.FamilyTotal, v.UnreadCount, v.ids(), v.OtherClass)
		}
	})

	t.Run("個人チャットは 1 家庭", func(t *testing.T) {
		// room 6 のメッセージは保護者が送ったものが多い。担任（鈴木）が送ったものを選ぶ
		var id int64
		a.db.QueryRow(`SELECT chat_message_id FROM t_chat_message WHERE chat_room_id = 6 AND sender_account_id = 3 ORDER BY chat_message_id LIMIT 1`).Scan(&id)
		if id == 0 {
			sid := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/6/messages", `{"body":"連絡です。"}`).Body)
			id = sid
		}
		got := unreadOf(t, h, suzuki, id)
		if got.FamilyTotal != 1 || got.ids() != "C001" {
			t.Fatalf("個人チャット = %d・%s, want 1・C001", got.FamilyTotal, got.ids())
		}
	})

	t.Run("保護者が送ったメッセージと職員だけのチャンネルは400", func(t *testing.T) {
		for name, id := range map[string]int64{"保護者が送った": 5, "職員チャット": 8} {
			rec := chatReq(h, suzuki, "GET", "/api/chat/messages/"+itoa(id)+"/unread-families", "")
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("%s: status = %d, want 400 (%s)", name, rec.Code, rec.Body.String())
			}
			var e apiError
			json.Unmarshal(rec.Body.Bytes(), &e)
			if e.Message != msgUnreadFamiliesNotStaffMessage {
				t.Fatalf("%s: message = %q", name, e.Message)
			}
		}
	})

	t.Run("保護者は403。読めない職員は403。無いメッセージは404", func(t *testing.T) {
		if r := chatReq(h, loginAs(a, 6, "guardian"), "GET", "/api/chat/messages/3/unread-families", ""); r.Code != http.StatusForbidden {
			t.Fatalf("保護者の status = %d, want 403", r.Code)
		}
		// アカウント 5（ひまわり組の担任）はさくら組のクラスグループに参加していない
		if r := chatReq(h, loginAs(a, 5, "staff"), "GET", "/api/chat/messages/3/unread-families", ""); r.Code != http.StatusForbidden {
			t.Fatalf("参加していない職員の status = %d, want 403", r.Code)
		}
		if r := chatReq(h, suzuki, "GET", "/api/chat/messages/99999/unread-families", ""); r.Code != http.StatusNotFound {
			t.Fatalf("無いメッセージの status = %d, want 404", r.Code)
		}
	})

	t.Run("停止した保護者は数えない。操作ログに残さない", func(t *testing.T) {
		a, h := newTestApp(t)
		suzuki := loginAs(a, 3, "staff")
		call(t, h, loginAs(a, 1, "staff"), "POST", "/api/admin/guardian-links/end", `{"guardian_id":"G005","child_id":"C005"}`)
		var before, after int
		a.db.QueryRow(`SELECT COUNT(*) FROM t_operation_log`).Scan(&before)
		v := unreadOf(t, h, suzuki, 3)
		a.db.QueryRow(`SELECT COUNT(*) FROM t_operation_log`).Scan(&after)
		if v.FamilyTotal != 3 || v.ids() != "C002,C001,C004" {
			t.Fatalf("停止後 = %d・%s, want 3・C002,C001,C004", v.FamilyTotal, v.ids())
		}
		if before != after {
			t.Fatalf("操作ログが %d 件増えた", after-before)
		}
	})
}
