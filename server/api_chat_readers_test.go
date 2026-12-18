package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

/*
 * チャットの「保護者の既読 n／m 名」・いま読んでいる家庭（readers）・反応した家庭（reacted_families）（GitHub Issue #454、受け入れテスト 03-013・03-022）
 * 典拠：基本設計書「既読確認」(4-7)、詳細設計書「チャット」(4-14 (2)・(7))、図/画面詳細図「チャット画面（職員）」(4-1) 項目4
 *      ナレッジ/決定事項.md 2026-12-11
 *
 * 画面側のモック（web/src/api/mock.ts）も同じ規則にしてある。web/tests/chatReaders.test.ts が同じ観点を確かめる。
 * デモデータ：さくら組（room 3）の保護者はアカウント 6（西田 拓也・C001）・7（遠藤 直人・C002）・9（村田 真一・C004）・10（久保田 和也・C005）。
 * ID 3 は担任（鈴木）が送ったお知らせ。園全体は room 1。
 */

type readersView struct {
	FamilyCount   int `json:"family_count"`
	GuardianCount int `json:"guardian_count"`
}

func readersOf(t *testing.T, h http.Handler, c *http.Cookie, messageID int64) readersView {
	t.Helper()
	var v readersView
	body := expectStatus(t, call(t, h, c, "GET", "/api/chat/messages/"+itoa(messageID)+"/readers", ""), http.StatusOK)
	if err := json.Unmarshal([]byte(body), &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// addRead は、保護者が開いた既読の行を直接足す（規約の再同意が済んでいないアカウントなどでも使えるように）
func addRead(t *testing.T, a *app, messageID, accountID int64, at string) {
	t.Helper()
	if _, err := a.db.Exec(`INSERT INTO t_chat_read (chat_message_id, account_id, read_at) VALUES (?, ?, ?)`,
		messageID, accountID, at); err != nil {
		t.Fatal(err)
	}
}

func TestGuardianReadCountAndTotal(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	endo := loginAs(a, 2, "staff") // 送った本人ではない職員（管理者）

	t.Run("職員が送ったメッセージに、保護者の既読 n／m 名を、職員全員へ添える", func(t *testing.T) {
		// 3 の既読は職員 3 名だけ。保護者は 4 名が読める（6・7・9・10）
		for _, c := range []*http.Cookie{suzuki, endo} {
			m := chatMessagesOf(t, h, c, "3")[3]
			if m.GuardianReadCount == nil || m.GuardianTotal == nil || *m.GuardianReadCount != 0 || *m.GuardianTotal != 4 {
				t.Fatalf("保護者の既読 n／m = %v／%v, want 0／4（職員の既読は数えない）", m.GuardianReadCount, m.GuardianTotal)
			}
		}
		call(t, h, loginAs(a, 6, "guardian"), "POST", "/api/chat/rooms/3/read", "")
		m := chatMessagesOf(t, h, endo, "3")[3]
		if *m.GuardianReadCount != 1 || *m.GuardianTotal != 4 {
			t.Fatalf("保護者が読んだあと = %d／%d, want 1／4", *m.GuardianReadCount, *m.GuardianTotal)
		}
	})

	t.Run("保護者が送ったメッセージには付けない", func(t *testing.T) {
		// 6 の ID 5 は保護者（西田 拓也）が送ったもの
		m := chatMessagesOf(t, h, suzuki, "6")[5]
		if m.GuardianReadCount != nil || m.GuardianTotal != nil {
			t.Fatalf("保護者が送ったメッセージに既読 n／m が付いた: %v／%v", m.GuardianReadCount, m.GuardianTotal)
		}
	})

	t.Run("職員だけのチャンネルには付けない（職員の既読の人数のまま）", func(t *testing.T) {
		m := chatMessagesOf(t, h, endo, "2")[8]
		if m.GuardianReadCount != nil || m.GuardianTotal != nil {
			t.Fatalf("職員チャットに保護者の既読 n／m が付いた: %v／%v", m.GuardianReadCount, m.GuardianTotal)
		}
	})

	t.Run("保護者の応答には入れない", func(t *testing.T) {
		raw := call(t, h, loginAs(a, 6, "guardian"), "GET", "/api/chat/rooms/3/messages", "").Body.String()
		var list []map[string]any
		if err := json.Unmarshal([]byte(raw), &list); err != nil {
			t.Fatal(err)
		}
		for _, m := range list {
			for _, k := range []string{"guardian_read_count", "guardian_total"} {
				if _, has := m[k]; has {
					t.Fatalf("保護者の応答に %s がある", k)
				}
			}
		}
	})

	t.Run("停止した保護者は m に入れない", func(t *testing.T) {
		admin := loginAs(a, 1, "staff")
		call(t, h, admin, "POST", "/api/admin/guardian-links/end", `{"guardian_id":"G005","child_id":"C005"}`)
		m := chatMessagesOf(t, h, suzuki, "3")[3]
		if *m.GuardianTotal != 3 {
			t.Fatalf("m = %d, want 3（アカウント 10 は停止）", *m.GuardianTotal)
		}
	})
}

func TestChatReaders(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")

	t.Run("読んでいる家庭と保護者の人数を返す。職員の既読は数えない", func(t *testing.T) {
		if got := readersOf(t, h, suzuki, 3); got != (readersView{}) {
			t.Fatalf("だれも読んでいない = %+v（職員 3 名の既読を数えている）", got)
		}
		addRead(t, a, 3, 6, now())
		addRead(t, a, 3, 7, now())
		if got := readersOf(t, h, admin, 3); got != (readersView{FamilyCount: 2, GuardianCount: 2}) {
			t.Fatalf("2 家庭が読んだ = %+v, want 2 家庭・2 名", got)
		}
	})

	t.Run("同じ家庭の父母が両方読んでも 1 家庭", func(t *testing.T) {
		// 遠藤 花子（C002）の家庭に遠藤 母が加わる。個人チャット（room 7）の、母が参加したあとのメッセージを、父と母が読む
		var issued struct {
			Code string `json:"code"`
		}
		if err := json.Unmarshal(call(t, h, admin, "POST", "/api/admin/invitations",
			`{"child_id":"C002","valid_days":14}`).Body.Bytes(), &issued); err != nil {
			t.Fatal(err)
		}
		rec := send(t, h, nil, "POST", "/api/signup", `{"code":"`+issued.Code+`","email":"endo.haha@example.jp",
			"password":"endo-5678","guardian_name":"遠藤 母","relationship":"母","terms_agreed":true,"terms_version":"1.1","phone_number1":"090-0000-0000"}`)
		expectStatus(t, rec, http.StatusOK)
		if _, err := a.db.Exec(`UPDATE t_chat_member SET joined_at = replace(datetime(joined_at, '-5 seconds'), ' ', 'T')
			WHERE account_id = (SELECT account_id FROM m_account WHERE email = 'endo.haha@example.jp')`); err != nil {
			t.Fatal(err)
		}
		id := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/7/messages", `{"body":"明日の持ち物です。"}`).Body)
		var haha int64
		a.db.QueryRow(`SELECT account_id FROM m_account WHERE email = 'endo.haha@example.jp'`).Scan(&haha)
		addRead(t, a, id, 7, now())
		addRead(t, a, id, haha, now())
		if got := readersOf(t, h, suzuki, id); got != (readersView{FamilyCount: 1, GuardianCount: 2}) {
			t.Fatalf("父母が読んだ = %+v, want 1 家庭・2 名", got)
		}
		// 保護者の既読 n／m 名は、人（保護者）の単位で数える
		m := chatMessagesOf(t, h, suzuki, "7")[id]
		if *m.GuardianReadCount != 2 || *m.GuardianTotal != 2 {
			t.Fatalf("保護者の既読 n／m = %d／%d, want 2／2", *m.GuardianReadCount, *m.GuardianTotal)
		}
		// 母が参加する前の ID 7 は、母には読めない。m に母を入れない（読んだのは父だけ）
		addRead(t, a, 7, 7, now())
		old := chatMessagesOf(t, h, suzuki, "7")[7]
		if *old.GuardianReadCount != 1 || *old.GuardianTotal != 1 {
			t.Fatalf("母が参加する前のメッセージ = %d／%d, want 1／1", *old.GuardianReadCount, *old.GuardianTotal)
		}
		if got := readersOf(t, h, suzuki, 7); got != (readersView{FamilyCount: 1, GuardianCount: 1}) {
			t.Fatalf("母が参加する前のメッセージ = %+v, want 1 家庭・1 名", got)
		}
	})

	t.Run("取り消したメッセージは、取り消した時刻までの既読で数える", func(t *testing.T) {
		id := sentID(t, call(t, h, suzuki, "POST", "/api/chat/rooms/3/messages", `{"body":"誤って送ったお知らせ"}`).Body)
		addRead(t, a, id, 6, now())
		call(t, h, suzuki, "POST", "/api/chat/messages/"+itoa(id)+"/retract", "")
		addRead(t, a, id, 9, "2099-01-01T00:00:00")
		if got := readersOf(t, h, admin, id); got != (readersView{FamilyCount: 1, GuardianCount: 1}) {
			t.Fatalf("取り消した後の既読を数えた = %+v, want 1 家庭・1 名", got)
		}
	})

	t.Run("保護者の参加しないチャンネルは 0", func(t *testing.T) {
		if got := readersOf(t, h, admin, 8); got != (readersView{}) {
			t.Fatalf("職員チャット = %+v, want 0", got)
		}
	})

	t.Run("保護者は 403。職員でもそのチャンネルを読めなければ 403。メッセージが無ければ 404", func(t *testing.T) {
		if r := chatReq(h, loginAs(a, 6, "guardian"), "GET", "/api/chat/messages/3/readers", ""); r.Code != http.StatusForbidden {
			t.Fatalf("保護者の status = %d, want 403", r.Code)
		}
		// アカウント 5（久保田・ひまわり組の担任）はさくら組のクラスグループに参加していない
		if r := chatReq(h, loginAs(a, 5, "staff"), "GET", "/api/chat/messages/3/readers", ""); r.Code != http.StatusForbidden {
			t.Fatalf("参加していない職員の status = %d, want 403", r.Code)
		}
		if r := chatReq(h, suzuki, "GET", "/api/chat/messages/99999/readers", ""); r.Code != http.StatusNotFound {
			t.Fatalf("無いメッセージの status = %d, want 404", r.Code)
		}
	})

	t.Run("操作ログに残さない", func(t *testing.T) {
		var before, after int
		a.db.QueryRow(`SELECT COUNT(*) FROM t_operation_log`).Scan(&before)
		readersOf(t, h, suzuki, 3)
		a.db.QueryRow(`SELECT COUNT(*) FROM t_operation_log`).Scan(&after)
		if before != after {
			t.Fatalf("操作ログが %d 件増えた", after-before)
		}
	})
}

func reactionOf(list []reactionSummary, kind string) *reactionSummary {
	for i := range list {
		if list[i].ReactionType == kind {
			return &list[i]
		}
	}
	return nil
}

func TestReactedFamilies(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")
	g6 := loginAs(a, 6, "guardian")

	// 保護者 6（西田・C001）と 9（村田・C004）が「1」、6 は「2」も付ける。職員（鈴木）も「1」を付ける
	call(t, h, g6, "POST", "/api/chat/messages/3/reactions", `{"reaction_type":"1"}`)
	call(t, h, g6, "POST", "/api/chat/messages/3/reactions", `{"reaction_type":"2"}`)
	call(t, h, loginAs(a, 9, "guardian"), "POST", "/api/chat/messages/3/reactions", `{"reaction_type":"1"}`)
	call(t, h, suzuki, "POST", "/api/chat/messages/3/reactions", `{"reaction_type":"1"}`)

	t.Run("職員には、反応した家庭の園児名を返す。職員のリアクションは家庭に数えない", func(t *testing.T) {
		for _, c := range []*http.Cookie{suzuki, admin} {
			list := chatMessagesOf(t, h, c, "3")[3].Reactions
			one, two := reactionOf(list, "1"), reactionOf(list, "2")
			if one == nil || one.Count != 3 || one.ReactedFamilies == nil ||
				len(*one.ReactedFamilies) != 2 || (*one.ReactedFamilies)[0] != "西田 太郎" || (*one.ReactedFamilies)[1] != "村田 美咲" {
				t.Fatalf("リアクション 1 = %+v", one)
			}
			if two == nil || two.ReactedFamilies == nil || len(*two.ReactedFamilies) != 1 || (*two.ReactedFamilies)[0] != "西田 太郎" {
				t.Fatalf("リアクション 2 = %+v", two)
			}
		}
	})

	t.Run("家庭は重複させない（父母が両方押しても 1 つ）", func(t *testing.T) {
		// 西田 太郎（C001）の家庭に、もう 1 人の保護者を加え、同じ「1」を付けさせる
		for _, q := range []string{
			`INSERT INTO m_account (account_id, email, password_hash, role, status, is_temp_password, failed_login_count,
				terms_version, terms_agreed_at, created_at, updated_at)
				VALUES (50, 'nishida.m@example.jp', '!pass1234', '3', '1', 0, 0, '1.1', '2025-06-10T10:00:00', '2025-06-10T10:00:00', '2025-06-10T10:00:00')`,
			`INSERT INTO m_guardian (guardian_id, account_id, guardian_name, created_at, updated_at)
				VALUES ('G050', 50, '西田 母', '2025-06-10T10:00:00', '2025-06-10T10:00:00')`,
			`INSERT INTO t_guardian_child (guardian_id, child_id, relationship, link_status, linked_at)
				VALUES ('G050', 'C001', '母', '1', '2025-06-10T10:00:00')`,
			`INSERT INTO t_chat_reaction (chat_message_id, account_id, reaction_type) VALUES (3, 50, '1')`,
		} {
			if _, err := a.db.Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		one := reactionOf(chatMessagesOf(t, h, suzuki, "3")[3].Reactions, "1")
		if one.Count != 4 || len(*one.ReactedFamilies) != 2 {
			t.Fatalf("父母が両方押した = 件数 %d・家庭 %v, want 4 件・2 家庭", one.Count, *one.ReactedFamilies)
		}
	})

	t.Run("園全体でも、家庭をクラスで絞らない", func(t *testing.T) {
		call(t, h, g6, "POST", "/api/chat/messages/1/reactions", `{"reaction_type":"3"}`)
		call(t, h, loginAs(a, 10, "guardian"), "POST", "/api/chat/messages/1/reactions", `{"reaction_type":"3"}`)
		got := reactionOf(chatMessagesOf(t, h, suzuki, "1")[1].Reactions, "3")
		if got == nil || got.ReactedFamilies == nil || len(*got.ReactedFamilies) != 2 {
			t.Fatalf("園全体の反応した家庭 = %+v", got)
		}
	})

	t.Run("保護者には数だけ返す（誰が反応したかは見せない）", func(t *testing.T) {
		raw := call(t, h, g6, "GET", "/api/chat/rooms/3/messages", "").Body.String()
		var list []struct {
			ChatMessageID int64            `json:"chat_message_id"`
			Reactions     []map[string]any `json:"reactions"`
		}
		if err := json.Unmarshal([]byte(raw), &list); err != nil {
			t.Fatal(err)
		}
		seen := false
		for _, m := range list {
			for _, r := range m.Reactions {
				seen = true
				if _, has := r["reacted_families"]; has {
					t.Fatalf("保護者の応答に reacted_families がある: %v", r)
				}
			}
		}
		if !seen {
			t.Fatal("リアクションが返っていない")
		}
	})

	t.Run("職員だけのチャンネルでは、反応した家庭は空の配列", func(t *testing.T) {
		call(t, h, suzuki, "POST", "/api/chat/messages/8/reactions", `{"reaction_type":"1"}`)
		one := reactionOf(chatMessagesOf(t, h, suzuki, "2")[8].Reactions, "1")
		if one == nil || one.ReactedFamilies == nil || len(*one.ReactedFamilies) != 0 {
			t.Fatalf("職員チャットのリアクション = %+v", one)
		}
	})
}
