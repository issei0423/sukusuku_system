package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

/*
 * チャンネルの宛先の表示の材料（GET /api/chat/rooms の recipient）
 * （GitHub Issue #454、受け入れテスト 03-003・03-004）
 * 典拠：詳細設計書「チャット」(4-14 (1))・「本書で決めたこと」(10) D-27、図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目19・25
 *
 * 画面側のモック（web/src/api/mock.ts の chatRecipientOf）も同じ規則にしてある。web/tests/chatRecipient.test.ts が同じ観点を確かめる。
 * デモデータ：西田 拓也（アカウント 6・G001）の個人チャットは room 6（西田 太郎 C001）。さくら組のクラスグループは room 3、園全体は room 1。
 * 鈴木（アカウント 3）はさくら組の担任、アカウント 1 は管理者。保護者がいる園児は C001・C002・C004・C005 の 4 家庭。
 */

type recipientView struct {
	Room struct {
		ChatRoomID int64 `json:"chat_room_id"`
	} `json:"room"`
	Recipient map[string]any `json:"recipient"`
}

func recipientsIn(t *testing.T, h http.Handler, c *http.Cookie) map[int64]map[string]any {
	t.Helper()
	var views []recipientView
	body := expectStatus(t, call(t, h, c, "GET", "/api/chat/rooms", ""), http.StatusOK)
	if err := json.Unmarshal([]byte(body), &views); err != nil {
		t.Fatal(err)
	}
	out := map[int64]map[string]any{}
	for _, v := range views {
		out[v.Room.ChatRoomID] = v.Recipient
	}
	return out
}

func TestChatRecipient(t *testing.T) {
	a, h := newTestApp(t)
	suzuki := loginAs(a, 3, "staff")
	admin := loginAs(a, 1, "staff")

	t.Run("個人チャットは園児名・顔写真の有無・届く保護者の続柄", func(t *testing.T) {
		r := recipientsIn(t, h, suzuki)[6]
		if r["kind"] != "child" || r["child_id"] != "C001" || r["child_name"] != "西田 太郎" || r["has_face_photo"] != false {
			t.Fatalf("recipient = %v, want 西田 太郎（child）", r)
		}
		rel, _ := r["relationships"].([]any)
		if len(rel) == 0 {
			t.Fatalf("続柄が空 = %v", r)
		}
	})

	t.Run("保護者が未登録の園児の個人チャットは、続柄が空（画面が「まだ保護者が登録していません」を出す）", func(t *testing.T) {
		a.db.Exec(`UPDATE t_guardian_child SET link_status = '2' WHERE child_id = 'C001'`)
		defer a.db.Exec(`UPDATE t_guardian_child SET link_status = '1' WHERE child_id = 'C001'`)
		r := recipientsIn(t, h, suzuki)[6]
		rel, ok := r["relationships"].([]any)
		if !ok || len(rel) != 0 {
			t.Fatalf("relationships = %v, want 空の配列", r["relationships"])
		}
	})

	t.Run("クラスグループは、そのクラスの家庭の数（有効な紐づけの保護者がいる在籍園児）と、登録していない家庭の数", func(t *testing.T) {
		r := recipientsIn(t, h, suzuki)[3]
		if r["kind"] != "class" || r["class_name"] != "さくら組" || r["family_count"] != float64(4) {
			t.Fatalf("さくら組 = %v, want class・さくら組・4 家庭", r)
		}
		var total int
		a.db.QueryRow(`SELECT COUNT(*) FROM m_child c JOIN t_class_child cc ON cc.child_id = c.child_id AND cc.class_id = 1
			WHERE c.is_deleted = 0 AND c.enrollment_status = '1'`).Scan(&total)
		if got := r["unregistered_count"]; got != float64(total-4) {
			t.Fatalf("unregistered_count = %v, want %d", got, total-4)
		}
	})

	t.Run("紐づけを終えた園児の家庭は数えない", func(t *testing.T) {
		before := recipientsIn(t, h, suzuki)[3]["family_count"]
		a.db.Exec(`UPDATE t_guardian_child SET link_status = '2' WHERE child_id = 'C001'`)
		defer a.db.Exec(`UPDATE t_guardian_child SET link_status = '1' WHERE child_id = 'C001'`)
		after := recipientsIn(t, h, suzuki)[3]["family_count"]
		if before != float64(4) || after != float64(3) {
			t.Fatalf("家庭の数 = %v → %v, want 4 → 3", before, after)
		}
	})

	t.Run("園チャットは、園全体の家庭の数", func(t *testing.T) {
		r := recipientsIn(t, h, admin)[1]
		if r["kind"] != "all" || r["family_count"] != float64(4) {
			t.Fatalf("園全体 = %v, want all・4 家庭", r)
		}
	})

	t.Run("保護者が参加しないチャンネル（職員・目的別グループ）には付けない。保護者の応答にも付けない", func(t *testing.T) {
		rs := recipientsIn(t, h, admin)
		for _, id := range []int64{2, 5} {
			if rs[id] != nil {
				t.Fatalf("チャンネル %d に recipient が付いた = %v", id, rs[id])
			}
		}
		g := loginAs(a, 6, "guardian")
		for id, r := range recipientsIn(t, h, g) {
			if r != nil {
				t.Fatalf("保護者の応答に recipient が付いた（チャンネル %d）= %v", id, r)
			}
		}
	})
}
