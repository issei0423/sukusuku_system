package main

import (
	"database/sql"
)

/*
 * チャットの「園にたずねる」（閲覧のみの場から）の引用と、たずねられる個人チャット（ask_rooms）
 * 典拠：基本設計書「園にたずねる（閲覧のみの場から）」(4-7)、詳細設計書「チャット」(4-14 (1)・(2)・(3))、
 *      同「チャットの「確認しました」と引用」(3-8)、同「チャット画面（職員・保護者）」(2-9 (4)・(6)・(7))、
 *      同「本書で決めたこと」(10) D-36、同「本書で足す文言」(4-1 (6))
 *
 * 画面側のモック（web/src/api/mock.ts の askRoomsOf・quoteOf・quoteMessageError）も同じ規則にしてある。
 * 規則を変えるときは両方を直す。連絡帳の引用（quote_contact_date）は、同じ引用の形（chatQuote）に足す。
 */

// quoteExcerptRunes は、引用に添える元の本文の長さ（先頭の文字数。詳細設計書「チャット」(4-14 (2))）
const quoteExcerptRunes = 40

/*
askRoomsOf は、保護者が、その閲覧のみの場（園チャット・クラスグループ）から「この連絡について園にたずねる」で開ける個人チャット。
園チャットは紐づけが有効な自児の全員、クラスグループはそのクラスに在籍する、紐づけが有効な自児（決めたこと D-36）。
年上の子から並べる。個人チャットに参加していない（外れた）ものは入れない（送れない場所へ案内しないため）。
閲覧のみの場でないチャンネルと、保護者でない人には nil を返す。
*/
func (a *app) askRoomsOf(u *SessionUser, roomType string, classID *int64) []AskRoom {
	if !u.isGuardian() || u.GuardianID == nil || (roomType != "1" && roomType != "2") {
		return nil
	}
	q := `SELECT r.chat_room_id, c.child_id, c.child_name
		FROM t_guardian_child gc
		JOIN m_child c ON c.child_id = gc.child_id AND c.is_deleted = 0
		JOIN m_chat_room r ON r.room_type = '4' AND r.child_id = c.child_id
		JOIN t_chat_member m ON m.chat_room_id = r.chat_room_id AND m.account_id = ? AND m.left_at IS NULL
		WHERE gc.guardian_id = ? AND gc.link_status = '1'`
	args := []any{u.AccountID, *u.GuardianID}
	if roomType == "2" {
		if classID == nil {
			return nil
		}
		q += ` AND c.child_id IN (SELECT child_id FROM t_class_child WHERE class_id = ?)`
		args = append(args, *classID)
	}
	rows, err := a.db.Query(q+` ORDER BY c.birth_date, c.child_id`, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []AskRoom
	for rows.Next() {
		var x AskRoom
		if rows.Scan(&x.ChatRoomID, &x.ChildID, &x.ChildName) == nil {
			out = append(out, x)
		}
	}
	return out
}

/*
quoteMessageError は、保護者が個人チャット（toRoomID）へ送るときの、引用するお知らせ（quoteID）の検査。
誤りがなければ空の文言を返す。誤りは 400。
  - メッセージがあり、園チャットかクラスグループのもので、保護者がいま読める
  - 送り先の個人チャットが、そのチャンネルの ask_rooms に入っている
  - 元が取り消されていない（取り消されていれば別の文言）

詳細設計書「チャット」(4-14 (3))
*/
func (a *app) quoteMessageError(u *SessionUser, toRoomID, quoteID int64) string {
	var (
		srcRoom  int64
		srcType  string
		srcClass sql.NullInt64
		deleted  bool
	)
	if a.db.QueryRow(`SELECT m.chat_room_id, r.room_type, r.class_id, m.is_deleted
		FROM t_chat_message m JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
		WHERE m.chat_message_id = ?`, quoteID).Scan(&srcRoom, &srcType, &srcClass, &deleted) != nil {
		return msgQuoteUnreadable
	}
	if (srcType != "1" && srcType != "2") || !a.isMember(u, srcRoom) || !a.messageVisibleTo(u, quoteID) {
		return msgQuoteUnreadable
	}
	inAsk := false
	for _, x := range a.askRoomsOf(u, srcType, nullInt(srcClass)) {
		if x.ChatRoomID == toRoomID {
			inAsk = true
		}
	}
	if !inAsk {
		return msgQuoteUnreadable
	}
	if deleted {
		return msgQuoteRetracted
	}
	return ""
}

// chatQuote は、メッセージに添える引用の表示（一覧の応答 ChatMessage に入れる）。
// 元のお知らせの冒頭・チャンネル名・チャンネルの ID は、読む人がいま元のメッセージを読めるときだけ入れる（読めなければ null）。
// 元が取り消されていれば Deleted が真で、冒頭は null
type chatQuote struct {
	Excerpt  *string
	RoomName *string
	RoomID   *int64
	Deleted  bool
}

// quoteOf は、読む人 u に見せる、引用したお知らせの表示を返す。
// 読めないときは、取り消されたかどうかも含めて何も添えない（読めないお知らせの様子を知らせない。
// 設計は、読めない職員には冒頭を出さず「園からのお知らせについて」だけを出すと定める。詳細設計書「チャット画面」(2-9 (4))）
func (a *app) quoteOf(u *SessionUser, quoteID int64) chatQuote {
	var (
		out      chatQuote
		srcRoom  int64
		body     string
		roomName string
		deleted  bool
	)
	if a.db.QueryRow(`SELECT m.chat_room_id, m.body, m.is_deleted, r.room_name
		FROM t_chat_message m JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
		WHERE m.chat_message_id = ?`, quoteID).Scan(&srcRoom, &body, &deleted, &roomName) != nil {
		return out
	}
	if !a.canRead(u, srcRoom) || !a.messageVisibleTo(u, quoteID) {
		return out
	}
	out.RoomName, out.RoomID, out.Deleted = &roomName, &srcRoom, deleted
	if !deleted {
		r := []rune(body)
		if len(r) > quoteExcerptRunes {
			r = r[:quoteExcerptRunes]
		}
		ex := string(r)
		out.Excerpt = &ex
	}
	return out
}
