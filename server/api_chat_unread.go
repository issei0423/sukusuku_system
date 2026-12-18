package main

import (
	"database/sql"
	"net/http"
	"sort"
)

/*
 * チャットの「まだ読んでいない家庭」（GET /api/chat/messages/{id}/unread-families）
 * 典拠：基本設計書「既読確認」(4-7)、詳細設計書「チャット」(4-14 (6))、同「チャット画面（職員・保護者）」(2-9 (3))、
 *      同「本書で決めたこと」(10) D-37・D-38、要件定義書「緊急連絡先の保持」(4-1-1)・「緊急連絡の扱い」(4-4)、
 *      図/画面詳細図「チャット画面（職員）」(4-1) 項目22
 *
 * 画面側のモック（web/src/api/mock.ts の chatApi.unreadFamilies）も同じ規則にしてある。規則を変えるときは両方を直す。
 * 家庭・読める保護者の作り方は api_chat_readers.go（guardianFamilies・guardianReadOf）と同じ。
 */

// UnreadGuardian は、まだ読んでいない家庭の保護者 1 人（連絡順に並べる）
type UnreadGuardian struct {
	GuardianName string  `json:"guardian_name"`
	Relationship string  `json:"relationship"`
	PhoneNumber1 *string `json:"phone_number1"`
	PhoneNumber2 *string `json:"phone_number2"`
	ContactOrder int     `json:"contact_order"`
}

// UnreadFamily は、まだ読んでいない家庭 1 つ（園児ごと）
type UnreadFamily struct {
	ChildID   string           `json:"child_id"`
	ChildName string           `json:"child_name"`
	ClassName string           `json:"class_name"`
	Guardians []UnreadGuardian `json:"guardians"`
	classID   int64
	childKana string
}

// UnreadFamilies は GET /api/chat/messages/{id}/unread-families の応答
type UnreadFamilies struct {
	FamilyTotal int            `json:"family_total"`
	UnreadCount int            `json:"unread_count"`
	OtherClass  bool           `json:"other_class"`
	Families    []UnreadFamily `json:"families"`
}

/*
handleUnreadFamilies は、そのメッセージを「まだ読んでいない家庭」を返す。職員だけ。そのチャンネルを読める人だけ。

  - 保護者が参加するチャンネルで、職員が送ったメッセージだけ（保護者が送ったものは 400）
  - 家庭は、そのメッセージを「いま読める」有効な保護者アカウントに紐づく園児ごと（紐づけが有効なもの）。
    まだ読んでいないのは、その家庭の読める保護者の誰も既読の行を持たない家庭（父母のどちらかが読んでいれば届いている）
  - 一般には自クラスの園児の家庭だけを返し、family_total・unread_count も自クラスで数える。ほかのクラスの家庭があるかは other_class で返す。管理者は全家庭
  - 並びはクラス、園児のよみの順。保護者は連絡順
  - 操作ログには残さない（参照）。再送・催促・通知は行わない

【仮置き】取り消したメッセージは、readers と同じく取り消した時刻までの既読で数える（設計は取り消したメッセージを決めていない。web/仮置き値.md）。
外れた職員が、外れたあとの投稿を呼んだら 404（readers と同じ）
*/
func (a *app) handleUnreadFamilies(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireStaff(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, "メッセージの指定が正しくありません")
		return
	}
	var (
		roomID    int64
		senderID  int64
		isDeleted bool
		deletedAt sql.NullString
	)
	if err := a.db.QueryRow(`SELECT chat_room_id, sender_account_id, is_deleted, deleted_at FROM t_chat_message WHERE chat_message_id = ?`,
		id).Scan(&roomID, &senderID, &isDeleted, &deletedAt); err != nil {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	if !a.canRead(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	var visible int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message m WHERE m.chat_message_id = ?`+afterLeftClause,
		id, u.AccountID).Scan(&visible)
	if visible == 0 {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	sc, found := a.chatRoomScopeOf(roomID)
	var senderRole string
	a.db.QueryRow(`SELECT role FROM m_account WHERE account_id = ?`, senderID).Scan(&senderRole)
	if !found || !sc.hasGuardians() || senderRole == roleGuardian {
		writeErr(w, http.StatusBadRequest, msgUnreadFamiliesNotStaffMessage)
		return
	}
	until := ""
	if isDeleted && deletedAt.Valid {
		until = deletedAt.String
	}
	writeJSON(w, http.StatusOK, a.unreadFamiliesOf(u, sc, id, until))
}

// unreadFamiliesOf は、unread-families の応答を作る（u は職員）
func (a *app) unreadFamiliesOf(u *SessionUser, sc chatRoomScope, messageID int64, until string) UnreadFamilies {
	members := a.chatGuardianMembers(sc.roomID)
	read, _ := a.guardianReadOf(sc, members, messageID, until)
	readSet := map[int64]bool{}
	for _, acc := range read {
		readSet[acc] = true
	}
	fams := a.guardianFamilies(sc)

	// 園児ごとに、そのメッセージを読める保護者のアカウントと、誰かが読んだか
	type family struct {
		name     string
		accounts []int64
		read     bool
	}
	byChild := map[string]*family{}
	var order []string
	for _, acc := range members {
		if !a.guardianCanSee(sc, messageID, acc) {
			continue
		}
		for _, f := range fams[acc] {
			x := byChild[f.childID]
			if x == nil {
				x = &family{name: f.name}
				byChild[f.childID] = x
				order = append(order, f.childID)
			}
			x.accounts = append(x.accounts, acc)
			if readSet[acc] {
				x.read = true
			}
		}
	}

	out := UnreadFamilies{Families: []UnreadFamily{}}
	for _, childID := range order {
		x := byChild[childID]
		if !a.canSeeChild(u, childID) {
			out.OtherClass = true
			continue
		}
		out.FamilyTotal++
		if x.read {
			continue
		}
		out.UnreadCount++
		fam := UnreadFamily{ChildID: childID, ChildName: x.name, Guardians: a.unreadGuardians(childID, x.accounts)}
		var className sql.NullString
		var classID sql.NullInt64
		var kana sql.NullString
		a.db.QueryRow(`SELECT cl.class_id, cl.class_name FROM t_class_child cc
			JOIN m_class cl ON cl.class_id = cc.class_id AND cl.fiscal_year = ?
			WHERE cc.child_id = ? ORDER BY cl.class_id LIMIT 1`, fiscalYear, childID).Scan(&classID, &className)
		a.db.QueryRow(`SELECT IFNULL(child_name_kana, child_name) FROM m_child WHERE child_id = ?`, childID).Scan(&kana)
		fam.ClassName, fam.classID, fam.childKana = className.String, classID.Int64, kana.String
		out.Families = append(out.Families, fam)
	}
	sort.SliceStable(out.Families, func(i, j int) bool {
		a, b := out.Families[i], out.Families[j]
		if a.classID != b.classID {
			return a.classID < b.classID
		}
		if a.childKana != b.childKana {
			return a.childKana < b.childKana
		}
		return a.ChildID < b.ChildID
	})
	return out
}

// unreadGuardians は、家庭の保護者（その園児に有効な紐づけがあり、そのメッセージを読める人）を連絡順に返す
func (a *app) unreadGuardians(childID string, accounts []int64) []UnreadGuardian {
	set := map[int64]bool{}
	for _, acc := range accounts {
		set[acc] = true
	}
	out := []UnreadGuardian{}
	rows, err := a.db.Query(`SELECT g.account_id, g.guardian_name, IFNULL(gc.relationship, ''), g.phone_number1, g.phone_number2, gc.contact_order
		FROM t_guardian_child gc JOIN m_guardian g ON g.guardian_id = gc.guardian_id
		WHERE gc.child_id = ? AND gc.link_status = '1'
		ORDER BY gc.contact_order, g.guardian_id`, childID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var (
			acc    int64
			x      UnreadGuardian
			p1, p2 sql.NullString
		)
		if rows.Scan(&acc, &x.GuardianName, &x.Relationship, &p1, &p2, &x.ContactOrder) != nil || !set[acc] {
			continue
		}
		x.PhoneNumber1, x.PhoneNumber2 = nullStr(p1), nullStr(p2)
		out = append(out, x)
	}
	return out
}
