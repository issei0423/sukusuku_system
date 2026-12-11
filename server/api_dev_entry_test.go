package main

import (
	"encoding/json"
	"net/http"
	"testing"
)

/*
 * 発達チェック入力画面を開くときの前提と、確定したあとの結果の文を選ぶ手がかり
 * 典拠：図/画面詳細図「発達チェック入力画面」(6-2) 項目3・14・15・16、
 *      詳細設計書「職員の画面から成長の記録へ届けるもの」(2-12 (2))・「発達チェックの保存」(4-12 (2))
 *
 * 画面側のモックと同じ規則（web/tests/devEntry.test.ts）。GitHub Issue #306・#270 の 6
 */

type devEntryResp struct {
	Recipient struct {
		ChildID       string   `json:"child_id"`
		ChildName     string   `json:"child_name"`
		Relationships []string `json:"relationships"`
	} `json:"recipient"`
	DraftCheckedOn *string `json:"draftCheckedOn"`
}

func devEntryOf(t *testing.T, h http.Handler, c *http.Cookie, childID string) devEntryResp {
	t.Helper()
	var v devEntryResp
	if err := json.Unmarshal(call(t, h, c, "GET", "/api/children/"+childID+"/development/entry", "").Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	return v
}

// 下書きがあれば、いちばん新しい下書きの実施日を返す。確定した記録は数えない。無ければ null（実施日の初期値は本日）
func TestDevelopmentEntryReturnsLatestDraftDate(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff") // さくら組

	if v := devEntryOf(t, h, teacher, "C010"); v.DraftCheckedOn != nil {
		t.Fatalf("下書きが無いのに実施日が返っている: %s", *v.DraftCheckedOn)
	}
	old, newer := daysFromToday(-200), daysFromToday(-30)
	call(t, h, teacher, "POST", "/api/development/checks", devCheckBody("C010", old, "1"))
	if v := devEntryOf(t, h, teacher, "C010"); v.DraftCheckedOn == nil || *v.DraftCheckedOn != old {
		t.Fatalf("draftCheckedOn = %v, want %s", v.DraftCheckedOn, old)
	}
	call(t, h, teacher, "POST", "/api/development/checks", devCheckBody("C010", newer, "1"))
	if v := devEntryOf(t, h, teacher, "C010"); v.DraftCheckedOn == nil || *v.DraftCheckedOn != newer {
		t.Fatalf("いちばん新しい下書き: draftCheckedOn = %v, want %s", v.DraftCheckedOn, newer)
	}
	// 確定した記録は下書きではない
	call(t, h, teacher, "POST", "/api/development/checks", devCheckBody("C010", today(), "2"))
	if v := devEntryOf(t, h, teacher, "C010"); v.DraftCheckedOn == nil || *v.DraftCheckedOn != newer {
		t.Fatalf("確定した記録を数えている: draftCheckedOn = %v, want %s", v.DraftCheckedOn, newer)
	}
	// 開き直した下書きは、その実施日の記録として読める（月齢の区分はその日で決まる）
	var d struct {
		Check struct {
			CheckedOn string `json:"checked_on"`
			Status    string `json:"status"`
		} `json:"check"`
	}
	json.Unmarshal(call(t, h, teacher, "GET", "/api/children/C010/development/draft?checked_on="+newer, "").Body.Bytes(), &d)
	if d.Check.CheckedOn != newer || d.Check.Status != "1" {
		t.Fatalf("draft = %+v", d.Check)
	}
}

// 宛先は、その園児と、有効な紐づけの保護者の続柄。保護者が未登録なら続柄は空
func TestDevelopmentEntryRecipient(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff")

	v := devEntryOf(t, h, teacher, "C001") // 西田 太郎。父が有効に紐づく
	if v.Recipient.ChildName != "西田 太郎" || len(v.Recipient.Relationships) != 1 || v.Recipient.Relationships[0] != "父" {
		t.Fatalf("C001 の宛先 = %+v", v.Recipient)
	}
	v = devEntryOf(t, h, teacher, "C010") // 紐づく保護者がいない
	if v.Recipient.ChildID != "C010" || len(v.Recipient.Relationships) != 0 {
		t.Fatalf("C010 の宛先 = %+v", v.Recipient)
	}
}

// 参照できる人は、当日の下書きを読むのと同じ（保護者と、担当外の職員は読めない）
func TestDevelopmentEntryAccess(t *testing.T) {
	a, h := newTestApp(t)
	guardian := loginAs(a, 6, "guardian")
	kubota := loginAs(a, 5, "staff") // ひまわり組
	teacher := loginAs(a, 3, "staff")
	path := "/api/children/C001/development/entry"
	expectStatus(t, request(t, h, guardian, "GET", path, ""), http.StatusForbidden)
	expectStatus(t, request(t, h, kubota, "GET", path, ""), http.StatusForbidden)
	call(t, h, teacher, "GET", path, "")
}

// 確定したときの応答に、保護者へ届くかを添える。下書きには添えない
func TestDevelopmentSaveDelivery(t *testing.T) {
	a, h := newTestApp(t)
	teacher := loginAs(a, 3, "staff")
	// 項目 183 は共有する、182 は園が共有を落とした項目（seed.sql の m_share_setting）
	body := func(childID, status, message string, items ...string) string {
		res := ""
		for i, it := range items {
			if i > 0 {
				res += ","
			}
			res += `{"development_item_id":` + it[:3] + `,"result":"` + it[3:] + `"}`
		}
		return `{"child_id":"` + childID + `","checked_on":"` + today() + `","status":"` + status +
			`","results":[` + res + `],"note":"所見","guardian_message":` + message + `}`
	}
	deliveryOf := func(b string) *string {
		var c struct {
			Delivery *string `json:"delivery"`
			Status   string  `json:"status"`
		}
		if err := json.Unmarshal([]byte(b), &c); err != nil {
			t.Fatal(err)
		}
		return c.Delivery
	}
	want := func(label string, got *string, w string) {
		t.Helper()
		if got == nil || *got != w {
			t.Errorf("%s: delivery = %v, want %s", label, got, w)
		}
	}
	post := func(b string) string { return call(t, h, teacher, "POST", "/api/development/checks", b).Body.String() }

	// 下書きは届かない。結果の文を選ぶ必要が無いので添えない
	if d := deliveryOf(post(body("C010", "1", `"ひとこと"`, "1831"))); d != nil {
		t.Errorf("下書きに delivery が付いている: %s", *d)
	}
	// 保護者がいない園児（C010）：届くものがあれば「登録すると読めます」
	want("確認できた＋保護者なし", deliveryOf(post(body("C010", "2", `null`, "1831"))), "unregistered")
	want("ひとこと＋保護者なし", deliveryOf(post(body("C010", "2", `"ひとこと"`, "1833"))), "unregistered")
	// 届くものが無い：共有を落とした項目の「確認できた」・「一部」「未確認」・何も無い（所見は届かない）
	want("共有しない項目の確認できた", deliveryOf(post(body("C010", "2", `null`, "1821"))), "none")
	want("一部・未確認", deliveryOf(post(body("C010", "2", `null`, "1812", "1833"))), "none")
	want("何も無い", deliveryOf(post(body("C010", "2", `null`))), "none")
	// 保護者がいる園児（C001）
	want("確認できた＋保護者あり", deliveryOf(post(body("C001", "2", `null`, "1831"))), "shared")
	want("ひとことだけ＋保護者あり", deliveryOf(post(body("C001", "2", `"ひとこと"`))), "shared")
	want("届くものが無い＋保護者あり", deliveryOf(post(body("C001", "2", `null`, "1823"))), "none")
}
