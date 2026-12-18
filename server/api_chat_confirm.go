package main

import (
	"database/sql"
	"net/http"
)

/*
チャットの「確認しました」（POST /api/chat/messages/{id}/confirm）。

職員が、保護者のメッセージに「確認しました」を付ける。押した職員と時刻を t_chat_message の confirmed_staff_id・confirmed_at に残す。
外す操作は持たない。保護者が編集しても確認は残り、保護者が取り消すと確認の列は残すがどの画面にも出さない
（基本設計書「確認しました」(4-7)、詳細設計書「チャットの「確認しました」と引用」(3-8)・「チャット」(4-14 (5))）。
モックは web/src/api/mock.ts の chatApi.confirmMessage が同じ規則を持つ。
GitHub Issue #454（受け入れテスト 03-017・03-018・03-023）
*/

// 詳細設計書「チャット」(4-14 (5)) で足した文言（誤りの応答）
const (
	msgConfirmGuardianOnly = "「確認しました」は保護者のメッセージにだけ付けられます。"
	msgConfirmNotWritable  = "このメッセージに「確認しました」を付けられません。担任か管理者にご依頼ください。"
	msgChatRoomForbidden   = "このチャンネルを参照する権限がありません"
	msgChatAlreadyRetract  = "このメッセージはすでに取り消されています"
)

func (a *app) handleConfirmMessage(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	var (
		roomID                  int64
		roomType, childID, role string
		isDeleted               bool
	)
	// 職員で、メッセージがあり、そのメッセージを読める人だけ（無い・読めない・保護者が呼んだ、はどれも同じ 403）
	if !valid || !u.isStaff() ||
		a.db.QueryRow(`SELECT m.chat_room_id, r.room_type, IFNULL(r.child_id, ''), IFNULL(sa.role, ''), m.is_deleted
			FROM t_chat_message m
			JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
			LEFT JOIN m_account sa ON sa.account_id = m.sender_account_id
			WHERE m.chat_message_id = ?`, id).Scan(&roomID, &roomType, &childID, &role, &isDeleted) != nil ||
		!a.canRead(u, roomID) || !a.messageVisibleTo(u, id) {
		writeForbidden(w, msgChatRoomForbidden)
		return
	}
	if isDeleted {
		writeErr(w, http.StatusConflict, msgChatAlreadyRetract)
		return
	}
	// 付けられるのは、保護者が送ったメッセージだけ
	if role != roleGuardian {
		writeErr(w, http.StatusBadRequest, msgConfirmGuardianOnly)
		return
	}
	// 個人チャットは、その園児について書ける職員（いまの担任と管理者。フリーと、引き継ぎ猶予中の前の担任は読めても書けない）
	if roomType != "4" || childID == "" || !a.contactAccess(u, childID).Write {
		writeForbidden(w, msgConfirmNotWritable)
		return
	}

	// すでに確認済みなら書き換えない（最初に押した職員のまま）。知らせも送らない。同時に押されたら先の1つが残る
	res, err := a.db.Exec(`UPDATE t_chat_message SET confirmed_staff_id = ?, confirmed_at = ?
		WHERE chat_message_id = ? AND confirmed_at IS NULL AND is_deleted = 0`, u.staff(), now(), id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "確認に失敗しました")
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		a.log(u.AccountID, fnChat, opUpdate, "t_chat_message", i64(id), nil, nil, s(jsonText(map[string]string{"確認": "確認しました"})))
		a.notifyMessage(roomID, id)
	}
	m, err := a.confirmedMessageOf(u, id)
	if err != nil {
		// 書き込みのあいだに取り消された
		writeErr(w, http.StatusConflict, msgChatAlreadyRetract)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

/*
confirmedMessageOf は、「確認しました」の応答に返す1件（職員の応答）。リアクションと既読の人数は一覧（handleChatMessages）が持つので、
ここでは空にしておく（画面は押したあと一覧を読み直す）。取り消したメッセージは返さない（sql.ErrNoRows）。
*/
func (a *app) confirmedMessageOf(u *SessionUser, id int64) (ChatMessage, error) {
	var (
		m         ChatMessage
		sourceID  sql.NullInt64
		editedAt  sql.NullString
		confStaff sql.NullString
		confAt    sql.NullString
	)
	err := a.db.QueryRow(`SELECT m.chat_message_id, m.chat_room_id, m.sender_account_id, m.body, m.source_type, m.source_id,
		m.sent_at, m.edited_at, IFNULL(sa.role, ''), m.confirmed_staff_id, m.confirmed_at
		FROM t_chat_message m LEFT JOIN m_account sa ON sa.account_id = m.sender_account_id
		WHERE m.chat_message_id = ? AND m.is_deleted = 0`, id).
		Scan(&m.ChatMessageID, &m.ChatRoomID, &m.SenderAccountID, &m.Body, &m.SourceType, &sourceID,
			&m.SentAt, &editedAt, &m.SenderRole, &confStaff, &confAt)
	if err != nil {
		return m, err
	}
	m.SourceID = nullInt(sourceID)
	m.EditedAt = nullStr(editedAt)
	m.SenderName = a.accountName(m.SenderAccountID)
	m.ConfirmedAt = nullStr(confAt)
	if u.isStaff() && confStaff.String != "" && m.ConfirmedAt != nil {
		m.ConfirmedStaffName = a.staffName(confStaff.String)
	}
	m.Reactions = []reactionSummary{}
	return m, nil
}
