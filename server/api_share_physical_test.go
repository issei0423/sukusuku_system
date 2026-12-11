package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

/*
共有範囲設定の「身体測定」の行（図/画面詳細図「共有範囲設定画面（管理者）」(6-5) 項目8、
詳細設計書「身体測定・共有範囲の経路」(4-12 (4))）と、職員のチャットの一覧が返す園児のよみ
（図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目24）。
モックの同じ観点は web/tests/shareSettingPhysical.test.ts にある。
*/

type shareSettingsResp struct {
	Items         []json.RawMessage `json:"items"`
	SharePhysical bool              `json:"share_physical"`
}

func TestShareSettingsPhysicalRow(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	guardian := loginAs(a, accGuardian, "guardian")

	var s shareSettingsResp
	decode(t, call(t, h, admin, "GET", "/api/development/share-settings", ""), &s)
	if !s.SharePhysical || len(s.Items) == 0 {
		t.Fatalf("既定は「共有する」で、発達の項目も返る: %+v", s)
	}
	if g, _ := readGrowth(t, h, guardian, "/api/children/C001/growth"); !g.SharePhysical {
		t.Fatal("既定では、保護者の成長の記録に身体測定が届く")
	}

	// 共有しないにする：設定が 0 になり、保護者の成長の記録の身長・体重が空になる。項目の表（m_share_setting）には書かない
	if rec := call(t, h, admin, "POST", "/api/development/share-settings", `{"share_physical":false}`); rec.Code != 200 {
		t.Fatalf("切り替え: %d %s", rec.Code, rec.Body.String())
	}
	if got := a.settingText("growth.share_physical", ""); got != "0" {
		t.Errorf("growth.share_physical = %q, want 0", got)
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM m_share_setting WHERE development_item_id = 0`).Scan(&n)
	if n != 0 {
		t.Error("身体測定の行を項目の表へ書いた")
	}
	decode(t, call(t, h, admin, "GET", "/api/development/share-settings", ""), &s)
	if s.SharePhysical {
		t.Error("読み直しても「共有する」のまま")
	}
	if g, _ := readGrowth(t, h, guardian, "/api/children/C001/growth"); g.SharePhysical || len(g.Measurements) != 0 {
		t.Errorf("共有しない身体測定が保護者に出ている: %+v", g.Measurements)
	}

	// 同じ値をもう一度送っても、操作ログは増やさない。戻すと 1 本増え、保護者の画面へも戻る
	call(t, h, admin, "POST", "/api/development/share-settings", `{"share_physical":false}`)
	call(t, h, admin, "POST", "/api/development/share-settings", `{"share_physical":true}`)
	logs := map[string]string{}
	rows, _ := a.db.Query(`SELECT before_value, after_value FROM t_operation_log
		WHERE function_type = '9' AND operation_type = '2' AND target_table = 'm_setting'`)
	for rows.Next() {
		var b, af string
		rows.Scan(&b, &af)
		logs[b] = af
	}
	rows.Close()
	if len(logs) != 2 || logs[`{"growth.share_physical":"1"}`] != `{"growth.share_physical":"0"}` ||
		logs[`{"growth.share_physical":"0"}`] != `{"growth.share_physical":"1"}` {
		t.Errorf("操作ログは 9・2（m_setting）が切り替えごとに 1 本: %v", logs)
	}
	if g, _ := readGrowth(t, h, guardian, "/api/children/C001/growth"); !g.SharePhysical {
		t.Error("共有するに戻しても保護者に届かない")
	}
}

// 発達の項目の切り替えは、今までどおり 4・2 で残る（身体測定の行と混ざらない）
func TestShareSettingsItemStillWorks(t *testing.T) {
	a, h := newTestApp(t)
	admin := loginAs(a, accAdmin, "staff")
	var id int64
	a.db.QueryRow(`SELECT development_item_id FROM m_development_item ORDER BY development_item_id LIMIT 1`).Scan(&id)
	body, _ := json.Marshal(map[string]any{"development_item_id": id, "is_shareable": false})
	if rec := call(t, h, admin, "POST", "/api/development/share-settings", string(body)); rec.Code != 200 {
		t.Fatalf("項目の切り替え: %d %s", rec.Code, rec.Body.String())
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_operation_log WHERE function_type = '4' AND operation_type = '2' AND target_table = 'm_share_setting'`).Scan(&n)
	if n != 1 {
		t.Errorf("項目の操作ログ（4・2）= %d, want 1", n)
	}
	if got := a.settingText("growth.share_physical", ""); got != "1" {
		t.Errorf("項目の切り替えが身体測定の設定を変えた: %q", got)
	}
}

// 職員のチャンネル一覧は、個人チャットの園児のよみを返す（絞り込みをよみでも当てるため）。保護者の応答には入れない
func TestChatRoomsCarryChildKanaForStaffOnly(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, accTeacher, "staff")
	guardian := loginAs(a, accGuardian, "guardian")
	var want string
	a.db.QueryRow(`SELECT child_name_kana FROM m_child WHERE child_id = 'C001'`).Scan(&want)
	if want == "" {
		t.Fatal("デモデータの C001 によみが無い")
	}
	kanaOf := func(c *http.Cookie) (string, bool) {
		var views []ChatRoomView
		decode(t, call(t, h, c, "GET", "/api/chat/rooms", ""), &views)
		for _, v := range views {
			if v.Room.RoomType == "4" && v.Room.ChildID != nil && *v.Room.ChildID == "C001" {
				if v.Room.ChildNameKana == nil {
					return "", true
				}
				return *v.Room.ChildNameKana, true
			}
		}
		return "", false
	}
	if got, found := kanaOf(teacher); !found || got != want {
		t.Errorf("職員の応答のよみ = %q (found=%v), want %q", got, found, want)
	}
	if got, found := kanaOf(guardian); !found || got != "" {
		t.Errorf("保護者の応答によみが入っている: %q (found=%v)", got, found)
	}
	// 個人チャットでない部屋にはよみが付かない
	var views []ChatRoomView
	decode(t, call(t, h, teacher, "GET", "/api/chat/rooms", ""), &views)
	for _, v := range views {
		if v.Room.RoomType != "4" && v.Room.ChildNameKana != nil {
			t.Errorf("個人チャットでない部屋によみが付いた: %+v", v.Room)
		}
	}
}
