package main

/*
 * チャンネルの宛先の表示の材料（GET /api/chat/rooms の recipient）
 * 典拠：詳細設計書「チャット」(4-14 (1))・「チャット画面（職員・保護者）」(2-9 (5))・「本書で決めたこと」(10) D-27、
 *      図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目19・25、基本設計書「送る時点の守り」(4-2) 処理1
 *
 * 個人チャットは園児名・顔写真の有無・届く保護者の続柄（連絡帳の宛先 contactRecipient と同じ作り）、
 * クラスグループは「さくら組の n 家庭に届きます」の n、園チャットは「園全体の n 家庭に届きます」の n。
 * 家庭の数は、その範囲に在籍し、有効な紐づけの保護者が1人以上いる園児の数（決めたこと D-27）。
 * 登録していない園児の数も添える。画面側のモック（web/src/api/mock.ts の chatRecipientOf）も同じ規則にしてある。
 */

// chatRecipientChild は、個人チャットの宛先
type chatRecipientChild struct {
	Kind string `json:"kind"`
	contactRecipient
}

// chatRecipientClass は、クラスグループの宛先
type chatRecipientClass struct {
	Kind              string `json:"kind"`
	ClassName         string `json:"class_name"`
	FamilyCount       int    `json:"family_count"`
	UnregisteredCount int    `json:"unregistered_count"`
}

// chatRecipientAll は、園チャットの宛先
type chatRecipientAll struct {
	Kind              string `json:"kind"`
	FamilyCount       int    `json:"family_count"`
	UnregisteredCount int    `json:"unregistered_count"`
}

// chatRecipientOf は、そのチャンネルの宛先。保護者が参加しないチャンネル（職員・目的別グループ）は nil（返さない）
func (a *app) chatRecipientOf(room ChatRoom, childID string) any {
	switch room.RoomType {
	case "4":
		if childID == "" {
			return nil
		}
		return chatRecipientChild{Kind: "child", contactRecipient: *a.recipientOf(childID)}
	case "2":
		if room.ClassID == nil {
			return nil
		}
		families, unregistered := a.chatFamilyCounts(room.ClassID)
		return chatRecipientClass{Kind: "class", ClassName: a.className(*room.ClassID), FamilyCount: families, UnregisteredCount: unregistered}
	case "1":
		families, unregistered := a.chatFamilyCounts(nil)
		return chatRecipientAll{Kind: "all", FamilyCount: families, UnregisteredCount: unregistered}
	}
	return nil
}

/*
chatFamilyCounts は、家庭の数と、まだ登録していない家庭の数（決めたこと D-27）。classID を渡すとそのクラスの在籍園児、nil なら園全体の在籍園児。
guardianFamilies（既読・反応の家庭）と同じ範囲の園児を数える。
*/
func (a *app) chatFamilyCounts(classID *int64) (families, unregistered int) {
	q := `SELECT COUNT(*), IFNULL(SUM(EXISTS(SELECT 1 FROM t_guardian_child gc WHERE gc.child_id = c.child_id AND gc.link_status = '1')), 0)
		FROM m_child c WHERE c.is_deleted = 0 AND c.enrollment_status = '1'`
	var args []any
	if classID != nil {
		q += ` AND c.child_id IN (SELECT child_id FROM t_class_child WHERE class_id = ?)`
		args = append(args, *classID)
	}
	var total int
	if a.db.QueryRow(q, args...).Scan(&total, &families) != nil {
		return 0, 0
	}
	return families, total - families
}
