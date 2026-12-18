package main

import (
	"database/sql"
	"net/http"
	"sort"
)

/*
 * チャットの「保護者の既読 n／m 名」・いま読んでいる家庭・反応した家庭
 * 典拠：基本設計書「既読確認」(4-7)、詳細設計書「チャット」(4-14 (2)・(7))、
 *      図/画面詳細図「チャット画面（職員）」(4-1) 項目4・末尾の注記
 *      ナレッジ/決定事項.md 2026-12-11「受け入れテストの第2段の、設計が決めていない6つを推しで決めた」
 *
 * 画面側のモック（web/src/api/mock.ts の chatReadersOf・guardianReadOf・reactedFamilies）も同じ規則にしてある。
 * 数え方を変えるときは両方を直す。
 */

// chatRoomScope は、家庭の作り方に要る、チャンネルの種別と範囲
type chatRoomScope struct {
	roomID   int64
	roomType string
	classID  sql.NullInt64
	childID  string
}

// hasGuardians は、保護者が参加するチャンネルか（園全体・クラスグループ・個人チャット。基本設計書「チャット」(5-5)）
func (s chatRoomScope) hasGuardians() bool {
	return s.roomType == "1" || s.roomType == "2" || s.roomType == "4"
}

func (a *app) chatRoomScopeOf(roomID int64) (chatRoomScope, bool) {
	sc := chatRoomScope{roomID: roomID}
	var child sql.NullString
	if err := a.db.QueryRow(`SELECT room_type, class_id, child_id FROM m_chat_room WHERE chat_room_id = ?`, roomID).
		Scan(&sc.roomType, &sc.classID, &child); err != nil {
		return sc, false
	}
	sc.childID = child.String
	return sc, true
}

// chatFamily は家庭。園児 1 人が 1 家庭（決めたこと D-27）。名前は園児名で示す
type chatFamily struct {
	childID string
	name    string
}

/*
guardianFamilies は、保護者アカウントごとの家庭を返す。そのチャンネルに関わる園児で、紐づけが有効なものだけ
（詳細設計書「チャット」(4-14 (6))「家庭」：個人チャットはその園児の 1 家庭、クラスグループはそのクラスの在籍園児、
園チャットは在籍園児）。クラスで絞らない（一般も自クラスに限らない）。
並びは園児のよみの順。メンバーの参加状態は見ない（反応したあとに外れた保護者も、家庭は引ける）。
*/
func (a *app) guardianFamilies(sc chatRoomScope) map[int64][]chatFamily {
	out := map[int64][]chatFamily{}
	q := `SELECT g.account_id, c.child_id, c.child_name
		FROM t_guardian_child gc
		JOIN m_guardian g ON g.guardian_id = gc.guardian_id
		JOIN m_child c ON c.child_id = gc.child_id AND c.is_deleted = 0
		WHERE gc.link_status = '1'`
	var args []any
	switch sc.roomType {
	case "4":
		q += ` AND c.child_id = ?`
		args = append(args, sc.childID)
	case "2":
		q += ` AND c.enrollment_status = '1' AND c.child_id IN (SELECT child_id FROM t_class_child WHERE class_id = ?)`
		args = append(args, sc.classID.Int64)
	case "1":
		q += ` AND c.enrollment_status = '1'`
	default:
		return out
	}
	rows, err := a.db.Query(q+` ORDER BY IFNULL(c.child_name_kana, c.child_name), c.child_id`, args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var (
			acc int64
			f   chatFamily
		)
		if rows.Scan(&acc, &f.childID, &f.name) == nil {
			out[acc] = append(out[acc], f)
		}
	}
	return out
}

// chatGuardianMembers は、そのチャンネルにいま参加している、読める保護者（停止中を除く）のアカウント ID
func (a *app) chatGuardianMembers(roomID int64) []int64 {
	ids, err := queryIDs(a.db, `SELECT m.account_id FROM t_chat_member m
		JOIN m_account ac ON ac.account_id = m.account_id
		WHERE m.chat_room_id = ? AND m.left_at IS NULL`+activeGuardianWhere+` ORDER BY m.account_id`, roomID)
	if err != nil {
		return nil
	}
	return ids
}

// guardianCanSee は、その保護者がそのメッセージをいま読めるか。個人チャットは、参加した時点以降と、保護者がまだ1人もいなかった間
// （beforeJoinedClause）。そのほかのチャンネルは、参加していれば読める
func (a *app) guardianCanSee(sc chatRoomScope, messageID, accountID int64) bool {
	if sc.roomType != "4" {
		return true
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message m WHERE m.chat_message_id = ?`+beforeJoinedClause,
		messageID, accountID).Scan(&n)
	return n > 0
}

/*
guardianReadOf は、そのメッセージを読める保護者（members のうち、いま読める人）の数 total と、そのうち既読の行がある保護者のアカウント ID を返す。
職員の既読は数えない。until が空でなければ、その時刻までの既読で数える（取り消したあとは、取り消した時刻まで。詳細設計書「訂正・取り消し」(4-7 (2))）。
*/
func (a *app) guardianReadOf(sc chatRoomScope, members []int64, messageID int64, until string) (read []int64, total int) {
	q := `SELECT account_id FROM t_chat_read WHERE chat_message_id = ?`
	args := []any{messageID}
	if until != "" {
		q += ` AND read_at <= ?`
		args = append(args, until)
	}
	readIDs, err := queryIDs(a.db, q, args...)
	if err != nil {
		return nil, 0
	}
	readSet := map[int64]bool{}
	for _, id := range readIDs {
		readSet[id] = true
	}
	for _, id := range members {
		if !a.guardianCanSee(sc, messageID, id) {
			continue
		}
		total++
		if readSet[id] {
			read = append(read, id)
		}
	}
	return read, total
}

/*
chatReadersOf は、そのメッセージをいま読んでいる家庭の数と保護者の人数（詳細設計書「チャット」(4-14 (7))）。
guardians は、そのメッセージを読める有効な保護者アカウントのうち、既読の行がある人の数（職員の既読は数えない）。
families は、その人たちが属する家庭（紐づけが有効な園児）の数。同じ家庭の父母が両方読んでいても 1 家庭。
until が空でなければ、その時刻までの既読で数える（取り消したメッセージ）。
*/
func (a *app) chatReadersOf(messageID int64, until string) (families, guardians int) {
	var roomID int64
	if a.db.QueryRow(`SELECT chat_room_id FROM t_chat_message WHERE chat_message_id = ?`, messageID).Scan(&roomID) != nil {
		return 0, 0
	}
	sc, ok := a.chatRoomScopeOf(roomID)
	if !ok || !sc.hasGuardians() {
		return 0, 0
	}
	read, _ := a.guardianReadOf(sc, a.chatGuardianMembers(roomID), messageID, until)
	fam := a.guardianFamilies(sc)
	seen := map[string]bool{}
	for _, acc := range read {
		for _, f := range fam[acc] {
			seen[f.childID] = true
		}
	}
	return len(seen), len(read)
}

// handleChatReaders は GET /api/chat/messages/{id}/readers。取り消し・削除の確認に「いま保護者 n 家庭（m 名）が読んでいます」を出す数
// （詳細設計書「チャット」(4-14 (7))）。職員で、そのチャンネルを読める人だけ。保護者は 403。クラスで絞らない。氏名・電話番号は返さない。操作ログは残さない。
// 【仮置き】取り消したメッセージは、取り消した時刻までの既読で数える。外れた職員が、外れたあとの投稿を呼んだら 404（web/仮置き値.md）
func (a *app) handleChatReaders(w http.ResponseWriter, r *http.Request) {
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
		isDeleted bool
		deletedAt sql.NullString
	)
	if err := a.db.QueryRow(`SELECT chat_room_id, is_deleted, deleted_at FROM t_chat_message WHERE chat_message_id = ?`,
		id).Scan(&roomID, &isDeleted, &deletedAt); err != nil {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	if !a.canRead(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	// 外れた職員には、外れたあとの投稿は見えない。見つからないときと同じ応答にする（afterLeftClause）
	var visible int
	a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message m WHERE m.chat_message_id = ?`+afterLeftClause,
		id, u.AccountID).Scan(&visible)
	if visible == 0 {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	until := ""
	if isDeleted && deletedAt.Valid {
		until = deletedAt.String
	}
	families, guardians := a.chatReadersOf(id, until)
	writeJSON(w, http.StatusOK, map[string]int{"family_count": families, "guardian_count": guardians})
}

/*
reactedFamilies は、そのメッセージにその種別のリアクションを付けた保護者の家庭の園児名（職員の画面だけ）。
同じ家庭は重複させない（父母が両方押しても 1 つ）。職員のリアクションは数えない。園児の ID の順に並べる。
families は guardianFamilies の結果。
*/
func (a *app) reactedFamilies(messageID int64, reactionType string, families map[int64][]chatFamily) []string {
	names := []string{}
	ids, err := queryIDs(a.db, `SELECT r.account_id FROM t_chat_reaction r
		JOIN m_account ac ON ac.account_id = r.account_id AND ac.role = '3'
		WHERE r.chat_message_id = ? AND r.reaction_type = ? ORDER BY r.account_id`, messageID, reactionType)
	if err != nil {
		return names
	}
	seen := map[string]bool{}
	var picked []chatFamily
	for _, acc := range ids {
		for _, f := range families[acc] {
			if !seen[f.childID] {
				seen[f.childID] = true
				picked = append(picked, f)
			}
		}
	}
	sort.SliceStable(picked, func(i, j int) bool { return picked[i].childID < picked[j].childID })
	for _, f := range picked {
		names = append(names, f.name)
	}
	return names
}
