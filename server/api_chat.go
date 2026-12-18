package main

import (
	"database/sql"
	"net/http"
	"strings"
)

/*
 * チャットツール
 * 典拠：基本設計書.md「チャットツール」(4-6)・「チャット」(5-5)
 *      図/画面詳細図.md「チャット画面（職員）」(4-1)・「チャット画面（保護者）」(4-2)
 */

// ChatRoom はチャットルーム（m_chat_room）
type ChatRoom struct {
	ChatRoomID   int64   `json:"chat_room_id"`
	RoomType     string  `json:"room_type"`
	ClassID      *int64  `json:"class_id"`
	RoomName     string  `json:"room_name"`
	IsArchived   bool    `json:"is_archived"`
	ThreadStatus *string `json:"thread_status"`
	// 個人チャットの園児（m_chat_room.child_id）。個人チャットは園児単位で作る（GitHub Issue #163）。
	// 画面が園児から個人チャットを開くために返す（図/画面詳細図「異常時記録画面」(5-2) 項目16「この園児の個人チャット」）。
	// 個人チャットでない部屋は持たない。モック（web/src/api/mockDb.ts の chatRooms）も同じ形で返す
	ChildID *string `json:"child_id,omitempty"`
	// 個人チャットの園児のよみ（m_child.child_name_kana）。職員の一覧の絞り込みを、よみでも当てるために返す
	// （図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目24「クラスと園児名（よみでも）で、チャンネル一覧の個人チャットを絞り込む」）。
	// 職員の応答にだけ入れる。モック（web/src/api/mock.ts の chatApi.rooms）も同じ形で返す
	ChildNameKana *string `json:"child_name_kana,omitempty"`
}

// ChatRoomView は画面が扱うチャンネル。未読件数と投稿可否を添える
type ChatRoomView struct {
	Room   ChatRoom `json:"room"`
	Unread int      `json:"unread"`
	// 園全体は一般には投稿欄を表示しない。保護者は個人チャットのみ送受信できる（画面詳細図 4-1・4-2）
	CanPost bool `json:"canPost"`
	// 参加している保護者の人数。投稿が保護者にも届くことを入力欄の近くで示すために使う
	GuardianCount           int `json:"guardianCount"`
	GuardianRegisteredCount int `json:"guardianRegisteredCount"`
	// 外れたチャンネル。職員は、外れるまでの過去ログだけを読める（投稿はできない）
	// （図/画面詳細図.md「グループ編成画面」(4-3) No.8、基本設計書「チャット」(5-5)）
	Left bool `json:"left"`
	/*
	 * 「この連絡について園にたずねる」で開ける個人チャット。保護者の、園チャット・クラスグループにだけ返す
	 * （詳細設計書「チャット」(4-14 (1))、決めたこと D-36）。空のときは返さない（ボタンを出さない）。
	 * モック（web/src/api/mock.ts の chatApi.rooms）も同じ形で返す
	 */
	AskRooms []AskRoom `json:"ask_rooms,omitempty"`
	/*
	 * 宛先の表示の材料。職員の応答の、保護者が参加するチャンネル（個人チャット・クラスグループ・園チャット）にだけ返す
	 * （詳細設計書「チャット」(4-14 (1))、図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目25）。
	 * 形は api_chat_recipient.go。モック（web/src/api/mock.ts の chatApi.rooms）も同じ形で返す
	 */
	Recipient any `json:"recipient,omitempty"`
}

// AskRoom は、「この連絡について園にたずねる」で開ける個人チャット（園児単位）
type AskRoom struct {
	ChatRoomID int64  `json:"chat_room_id"`
	ChildID    string `json:"child_id"`
	ChildName  string `json:"child_name"`
}

// handleChatRooms は参加しているチャンネルを返す。
//
// 職員は left_at が入っていても参照できる。保護者は入った時点で参照できなくなる（基本設計書 5-5）。
// 外れたチャンネルは閲覧のみとし、外れるまでの過去ログだけを見せる（afterLeftClause。GitHub Issue #161）。
func (a *app) handleChatRooms(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	// 管理者には、参加していないグループも読み取りだけで並べる（過年度のクラスグループを含む。管理者が参加していないものは
	// 外れたチャンネルと同じ閲覧のみの扱いにする）。個人チャットは園児単位で判定するため、参加の行があるものだけ
	// （要件定義書「過去ログの参照範囲」(4-4 (c))「管理者｜すべてのグループ（全年度）」。GitHub Issue #312）
	q := `SELECT r.chat_room_id, r.room_type, r.class_id, r.room_name, r.is_archived, r.thread_status, IFNULL(r.child_id, ''),
	             m.chat_room_id IS NULL OR m.left_at IS NOT NULL, IFNULL(c.child_name_kana, '')
	        FROM m_chat_room r
	        LEFT JOIN m_child c ON c.child_id = r.child_id
	        LEFT JOIN t_chat_member m ON m.chat_room_id = r.chat_room_id AND m.account_id = ?
	       WHERE (m.chat_room_id IS NOT NULL OR (? AND r.room_type IN ` + adminReadOnlyRoomTypes + `))`
	if !u.isStaff() {
		q += ` AND m.left_at IS NULL`
	}
	// 園全体 → 職員 → クラス → 目的別 → 個人 の順に並べる
	q += ` ORDER BY CASE r.room_type WHEN '1' THEN 0 WHEN '5' THEN 1 WHEN '2' THEN 2
	                                 WHEN '3' THEN 3 ELSE 4 END, r.chat_room_id`

	rows, err := a.db.Query(q, u.AccountID, u.isAdmin())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "チャンネルを取得できませんでした")
		return
	}
	views := []ChatRoomView{}
	childIDs := []string{}
	for rows.Next() {
		var (
			room    ChatRoom
			classID sql.NullInt64
			thread  sql.NullString
			childID string
			left    bool
			kana    string
		)
		if rows.Scan(&room.ChatRoomID, &room.RoomType, &classID, &room.RoomName,
			&room.IsArchived, &thread, &childID, &left, &kana) != nil {
			continue
		}
		room.ClassID = nullInt(classID)
		// 旧いデモデータは状態を文言で持っていた。コード値（1:未対応 2:対応済み）へそろえる
		if thread.Valid && thread.String == "未対応" {
			thread.String = "1"
		}
		room.ThreadStatus = nullStr(thread)
		if room.RoomType == "4" && childID != "" {
			room.ChildID = s(childID)
			if u.isStaff() && kana != "" {
				room.ChildNameKana = s(kana)
			}
		}

		canPost := true
		if room.RoomType == "1" {
			canPost = u.isAdmin()
		}
		if u.isGuardian() {
			canPost = room.RoomType == "4"
		}
		// 外れたチャンネルへは投稿できない（図/画面詳細図.md「グループ編成画面」(4-3) No.8）
		if left {
			canPost = false
		}
		views = append(views, ChatRoomView{Room: room, CanPost: canPost, Left: left})
		childIDs = append(childIDs, childID)
	}
	rows.Close()

	// 未読の数え上げはカーソルを閉じたあとに行う（接続を1本に絞っているため。db.go）
	for i := range views {
		// 猶予期間中の保護者は読めるが書けない（GitHub Issue #308）。問い合わせるので、カーソルを閉じたあとに行う
		if views[i].CanPost && a.guardianInGrace(u, views[i].Room.RoomType, childIDs[i]) {
			views[i].CanPost = false
		}
		// 参加していない部屋（管理者が読み取りだけで並べたグループ）は、既読にできないので未読を数えない
		if joined, _ := a.memberState(u.AccountID, views[i].Room.ChatRoomID); joined {
			views[i].Unread = a.unreadCount(u, views[i].Room.ChatRoomID)
		}
		// 届く人数は、実際に読める保護者の数。停止中の保護者はログインできず読めないため数えない
		// （図/画面詳細図.md「チャット画面（職員）」(4-1) No.19、GitHub Issue #171）
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_member m
			JOIN m_account ac ON ac.account_id = m.account_id
			WHERE m.chat_room_id = ? AND m.left_at IS NULL`+activeGuardianWhere,
			views[i].Room.ChatRoomID).Scan(&views[i].GuardianCount)
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_member m JOIN m_account ac ON ac.account_id = m.account_id
			WHERE m.chat_room_id = ? AND m.left_at IS NULL AND ac.role = '3'`,
			views[i].Room.ChatRoomID).Scan(&views[i].GuardianRegisteredCount)
		// 職員には、保護者が参加するチャンネルの宛先を添える（recipient）。外れたチャンネルへは送れないので添えない
		if u.isStaff() && !views[i].Left {
			views[i].Recipient = a.chatRecipientOf(views[i].Room, childIDs[i])
		}
		// 保護者には、閲覧のみの場から「園にたずねる」で開ける個人チャットを添える（ask_rooms）
		if u.isGuardian() && !views[i].Left {
			views[i].AskRooms = a.askRoomsOf(u, views[i].Room.RoomType, views[i].Room.ClassID)
		}
	}
	writeJSON(w, http.StatusOK, views)
}

/*
adminReadOnlyRoomTypes は、管理者が参加していなくても読めるチャンネルの種別（SQL の IN の中身）。
グループ（園チャット・クラスグループ・目的別グループ・職員チャット）の全年度。個人チャットは園児単位で
判定し（基本設計書「権限と参照範囲の判定」(4-2)）、参加の行があるものだけにする。
要件定義書「過去ログの参照範囲」(4-4 (c))「管理者｜すべてのグループ（全年度）」（GitHub Issue #312）
*/
const adminReadOnlyRoomTypes = `('1','2','3','5')`

/*
activeGuardianWhere は、参加者（m_account を ac として引く）のうち、読める保護者に絞る条件。

停止中の保護者（紐づけを終えて有効な紐づけがゼロになった人など。基本設計書「クラスと紐づけ」(5-3)）は、
参加の行が残っていてもログインできず、読めない。「この投稿は、保護者 n 名にも届きます」の n と
メンバー欄には入れない（GitHub Issue #171・#141）。
【仮置き】参加の行（left_at）は動かさず、数えるときに除く。停止は紐づけの終了のほか、管理者のアカウント操作でも
起きるため、どの経路でも同じに扱えるようにする。再開すれば、そのまままた数える（web/仮置き値.md）。
*/
const activeGuardianWhere = ` AND ac.role = '3' AND ac.status = '1'`

/*
beforeJoinedClause は、保護者に見せないメッセージを除く条件。

後から登録した保護者には、先に参加していた保護者と園のやりとりを見せない
（基本設計書 第3.1版「チャット」(5-6)）。先に登録していた保護者は、自分の書いたものが
後から加わる人に読まれることを知らないため。職員には適用しない。

ただし、その部屋に保護者がまだ1人も参加していなかった間の投稿は、どの保護者にも見せる。
個人チャットは園児の登録時に作るため、保護者の登録より前から園が書ける（GitHub Issue #140）。
そのあいだ部屋には職員しかおらず、守るべき保護者の発言が無い。境は、保護者の参加の行
（抜けた行も含む）のうち最も早い最初の参加日時（first_joined_at。空なら joined_at）。最初に参加した保護者には何も隠さない。
メッセージの表を m として引く問い合わせに足し、引数にアカウントIDを1つ加える。

時刻は秒の単位で持つため、登録と同じ秒に送られたメッセージは、登録の前か後かを区別できない。
見せない側へ倒す（基本設計書「メッセージの送受信」(4-7)「登録と同じ秒に送られた個人チャットのメッセージは、
後から登録した保護者に見せない」。GitHub Issue #102・#301）。見せる側へ倒すと、登録の直前に送られたものが読めてしまう。
先の保護者と後の保護者が同じ秒に登録したときは、最初の保護者を (最初の参加の日時, アカウントID) の順で決め
（firstGuardianAccountID）、最初でない保護者には、その秒のメッセージを見せない。最初の保護者には何も隠さない。
*/
const beforeJoinedClause = ` AND NOT EXISTS (
	SELECT 1 FROM t_chat_member gm
	  JOIN m_chat_room gr ON gr.chat_room_id = gm.chat_room_id
	 WHERE gm.chat_room_id = m.chat_room_id AND gm.account_id = ?
	   AND gr.room_type = '4' AND m.sent_at <= gm.joined_at
	   AND m.sent_at >= ` + firstGuardianJoinedAt + `
	   AND (gm.joined_at > ` + firstGuardianJoinedAt + ` OR gm.account_id <> ` + firstGuardianAccountID + `))`

// firstGuardianAccountID は、その部屋に保護者が初めて参加した人のアカウントID。参加の日時が同じ秒のときは、アカウントIDの小さいほう
// （先に登録した保護者。登録と同じ秒の境を決めるための順。【仮置き】web/仮置き値.md）
const firstGuardianAccountID = `(SELECT fm.account_id FROM t_chat_member fm
	     JOIN m_account fa ON fa.account_id = fm.account_id
	     WHERE fm.chat_room_id = m.chat_room_id AND fa.role = '3'
	     ORDER BY COALESCE(fm.first_joined_at, fm.joined_at), fm.account_id LIMIT 1)`

// firstGuardianJoinedAt は、その部屋に保護者が初めて参加した日時（抜けた行も含む）。beforeJoinedClause の境。
// 【仮置き】参加し直した行は joined_at が今に書き換わる（決めたこと D-48）ため、最初の参加は first_joined_at（空なら joined_at）で見る
// （api_guardian.go の addChildTx・web/仮置き値.md）
const firstGuardianJoinedAt = `(SELECT MIN(COALESCE(fm.first_joined_at, fm.joined_at)) FROM t_chat_member fm
	     JOIN m_account fa ON fa.account_id = fm.account_id
	     WHERE fm.chat_room_id = m.chat_room_id AND fa.role = '3')`

/*
afterLeftClause は、チャンネルから外れた人に見せないメッセージを除く条件。

外れたあとの投稿は参照させない。読めるのは所属していた期間の過去ログだけである
（図/画面詳細図.md「グループ編成画面」(4-3) No.8「外した参加者は以後の投稿を参照できない」、
基本設計書「メッセージの送受信」(4-6)。GitHub Issue #161）。保護者は外れた時点でチャンネルごと
参照できなくなる（isMember）ため、実際に効くのは職員である。
メッセージの表を m として引く問い合わせに足し、引数にアカウントIDを1つ加える。

【仮置き】時刻は秒の単位で持つため、外れたのと同じ秒に送られたメッセージは、外れる前か後かを
区別できない。見せない側へ倒す（beforeJoinedClause と同じ考え方。web/仮置き値.md）。
*/
const afterLeftClause = ` AND NOT EXISTS (
	SELECT 1 FROM t_chat_member lm
	 WHERE lm.chat_room_id = m.chat_room_id AND lm.account_id = ?
	   AND lm.left_at IS NOT NULL AND m.sent_at >= lm.left_at)`

func (a *app) unreadCount(u *SessionUser, roomID int64) int {
	q := `SELECT COUNT(*) FROM t_chat_message m
		WHERE m.chat_room_id = ? AND m.is_deleted = 0 AND m.sender_account_id <> ?
		  AND NOT EXISTS (SELECT 1 FROM t_chat_read x
		                   WHERE x.chat_message_id = m.chat_message_id AND x.account_id = ?)` + afterLeftClause
	args := []any{roomID, u.AccountID, u.AccountID, u.AccountID}
	if u.isGuardian() {
		q += beforeJoinedClause
		args = append(args, u.AccountID)
	}
	var n int
	a.db.QueryRow(q, args...).Scan(&n)
	return n
}

// memberState は、そのチャンネルへの参加の状態を返す。
// joined は参加の行があるか、left は外れているか（left_at が入っているか）。
func (a *app) memberState(accountID, roomID int64) (joined, left bool) {
	var leftAt sql.NullString
	if err := a.db.QueryRow(`SELECT left_at FROM t_chat_member WHERE chat_room_id = ? AND account_id = ?`,
		roomID, accountID).Scan(&leftAt); err != nil {
		return false, false
	}
	return true, leftAt.Valid
}

// isMember はそのチャンネルを参照できるかを判定する。
// 職員は外れたあとも、所属していた期間の過去ログを参照できる（読む範囲は afterLeftClause で絞る）。
// 保護者は left_at が入った時点で参照できなくなる（基本設計書 5-5）
func (a *app) isMember(u *SessionUser, roomID int64) bool {
	joined, left := a.memberState(u.AccountID, roomID)
	if !joined {
		return false
	}
	return !(left && u.isGuardian())
}

// canRead は、そのチャンネルのメッセージを読めるか。参加していれば isMember と同じ。
// 管理者は、参加していないグループも読める（書けない。書けるのは isParticipant の人だけ。GitHub Issue #312）
func (a *app) canRead(u *SessionUser, roomID int64) bool {
	if a.isMember(u, roomID) {
		return true
	}
	if !u.isAdmin() {
		return false
	}
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM m_chat_room WHERE chat_room_id = ? AND room_type IN `+adminReadOnlyRoomTypes,
		roomID).Scan(&n)
	return n > 0
}

/*
isParticipant は、いまそのチャンネルに参加しているか（外れていないか）を判定する。

投稿・編集・取消・リアクション・未対応の切り替え・メンバー一覧の取得は、いまの参加者に限る。
外れた職員は過去ログを読めるだけで、書くことはできない（基本設計書「メッセージの送受信」(4-6)
「閲覧のみの権限では拒否する」、図/画面詳細図.md 4-3 No.8。GitHub Issue #161）。
*/
func (a *app) isParticipant(u *SessionUser, roomID int64) bool {
	joined, left := a.memberState(u.AccountID, roomID)
	return joined && !left
}

// leftRoomMessage は、外れたチャンネルへ書こうとしたときの知らせ
const leftRoomMessage = "このチャンネルからは外れているため、閲覧のみです"

// msgChatGraceReadOnly は、猶予期間中の保護者がチャットへ書こうとしたときの知らせ（基本設計書「メッセージ一覧」(4-12)「猶予期間中の送信」）
const msgChatGraceReadOnly = "卒園・退園したお子さまのやりとりは、読むことだけができます。"

/*
guardianInGrace は、保護者が、そのチャンネルについて猶予期間中（紐づけが 3:猶予中）で、書けない状態かを返す。
猶予中の保護者は卒園・退園した自児の個人チャットの過去ログを読めるが、書けない
（基本設計書「権限チェックの実装方針」(6-2)・「メッセージ一覧」(4-12)。GitHub Issue #308）。
個人チャットは、その園児との紐づけで判定する。園チャット・クラスグループは、有効な紐づけが1つも無く、
猶予中の紐づけがあるとき（園児単位に分けられないため。保護者はもともとこれらへは書けない）。
モックは web/src/api/mock.ts の guardianInGrace が同じ規則を持つ。
*/
func (a *app) guardianInGrace(u *SessionUser, roomType, childID string) bool {
	if !u.isGuardian() || u.GuardianID == nil {
		return false
	}
	if roomType == "4" {
		var status string
		if a.db.QueryRow(`SELECT link_status FROM t_guardian_child WHERE guardian_id = ? AND child_id = ?`,
			*u.GuardianID, childID).Scan(&status) != nil {
			return false
		}
		return status == "3"
	}
	var active, grace int
	a.db.QueryRow(`SELECT COALESCE(SUM(link_status = '1'), 0), COALESCE(SUM(link_status = '3'), 0)
		FROM t_guardian_child WHERE guardian_id = ?`, *u.GuardianID).Scan(&active, &grace)
	return active == 0 && grace > 0
}

/*
writeChatOtherNames は、職員が保護者の参加するチャンネル（園チャット・クラスグループ・個人チャット）へ送る・直すときの
他児の名前の注意（409 other_child_names）を返す。返したら true。保護者の送信と、職員だけのチャンネル（目的別グループ・職員チャット）は照合しない。
個人チャットは宛先の園児以外の在籍園児、クラスグループ・園チャットは在籍園児の全員が相手
（詳細設計書「チャット画面（職員・保護者）」(2-9 (5))・「他児の名前の照合」(4-5 (2))、基本設計書「送る時点の守り」(4-2)）。
連絡帳のひとことと同じ照合（writeOtherNames）を使う。GitHub Issue #299
*/
func (a *app) writeChatOtherNames(w http.ResponseWriter, u *SessionUser, roomType, childID, text string, ack []string) bool {
	if !u.isStaff() || (roomType != "1" && roomType != "2" && roomType != "4") {
		return false
	}
	if roomType == "4" && childID != "" {
		return a.writeOtherNames(w, text, "body", []string{childID}, false, ack)
	}
	return a.writeOtherNames(w, text, "body", nil, true, ack)
}

// ChatMessage はメッセージ（t_chat_message）
type ChatMessage struct {
	ChatMessageID    int64   `json:"chat_message_id"`
	ChatRoomID       int64   `json:"chat_room_id"`
	SenderAccountID  int64   `json:"sender_account_id"`
	Body             string  `json:"body"`
	SourceType       string  `json:"source_type"`
	SourceID         *int64  `json:"source_id"`
	SentAt           string  `json:"sent_at"`
	EditedAt         *string `json:"edited_at"`
	IsDeleted        bool    `json:"is_deleted"`
	DeletedAt        *string `json:"deleted_at"`
	DeletedAccountID *int64  `json:"deleted_account_id"`
	// 画面が使う導出値
	SenderName string `json:"sender_name"`
	/*
	 * 送信者のロール（m_account.role。1:管理者 2:一般 3:保護者）。職員か保護者かを吹き出しに添えるために返す。
	 * 職員と保護者に同じ氏名の人がいると、氏名だけでは誰の発言か分からない（GitHub Issue #141）
	 */
	SenderRole string `json:"sender_role"`
	/*
	 * 既読は人数で示す。保護者の応答には項目ごと入れない（基本設計書 5-5。詳細設計書「チャット」(4-14 (2))
	 * 「保護者の応答には、既読の人数・誰が読んだか・確認した職員の名前を入れない」）。職員の応答には 0 のときも入れる
	 */
	ReadCount *int `json:"read_count,omitempty"`
	/*
	 * 「確認しました」の時刻（t_chat_message.confirmed_at）。全員に返す。取り消したメッセージには出さない
	 * （詳細設計書「チャットの「確認しました」と引用」(3-8)・「チャット」(4-14 (2))）
	 */
	ConfirmedAt *string `json:"confirmed_at"`
	// 「確認しました」を押した職員の名前。職員の応答にだけ入れる（保護者には confirmed_staff_id も返さない）
	ConfirmedStaffName string `json:"confirmed_staff_name,omitempty"`
	/*
	 * 保護者の既読 n／m 名（職員にだけ返す。保護者側には返さない）。保護者が参加するチャンネルで、職員が送ったメッセージについて返す。
	 * GuardianTotal は、いまそのメッセージを読める有効な保護者アカウントの数。GuardianReadCount はそのうち既読の行がある人の数。
	 * 職員の既読は数えない（詳細設計書「チャット」(4-14 (2))、基本設計書「既読確認」(4-7)。api_chat_readers.go の chatReadersOf）
	 */
	GuardianReadCount *int `json:"guardian_read_count,omitempty"`
	GuardianTotal     *int `json:"guardian_total,omitempty"`
	/*
	 * 引用（園にたずねる）。保護者が個人チャットへ送るときに付け、送った時点で決まって変えない（詳細設計書「チャット」(3-8)）。
	 * QuoteContactDate は連絡帳の引用の日付。QuoteMessageID は閲覧のみの場のお知らせの引用で、QuoteExcerpt（元の本文の先頭40文字）・
	 * QuoteRoomName・QuoteRoomID（元のチャンネル。職員が元のチャンネルへ移るために添える。【仮置き】QuoteRoomID は設計の項目に無い。web/仮置き値.md）は、読む人がいま元のメッセージを読めるときだけ入れる。
	 * 元が取り消されていれば QuoteDeleted が真で、QuoteExcerpt は入れない（詳細設計書「チャット」(4-14 (2))。api_chat_quote.go）
	 */
	QuoteContactDate *string `json:"quote_contact_date"`
	/*
	 * 職員の応答だけ。連絡帳の引用から、その園児の連絡帳（園児）画面へ移れるか（contactAccess の Read）。
	 * 設計は、その園児の連絡帳を読めない職員には押せない形で出すと定める（詳細設計書「チャット画面」(2-9 (4))）。
	 * 【仮置き】この項目は設計の項目に無い（web/仮置き値.md）
	 */
	QuoteContactReadable *bool   `json:"quote_contact_readable,omitempty"`
	QuoteMessageID       *int64  `json:"quote_message_id"`
	QuoteExcerpt         *string `json:"quote_excerpt,omitempty"`
	QuoteRoomName        *string `json:"quote_room_name,omitempty"`
	QuoteRoomID          *int64  `json:"quote_room_id,omitempty"`
	QuoteDeleted         bool    `json:"quote_deleted"`
	// リアクションの集計。種別ごとの人数と、自分が付けているか
	Reactions []reactionSummary `json:"reactions"`
	/*
	 * 掲載の知らせ（source_type = '4'）の配布物の種類（t_handout.handout_type）。知らせのカードに「種類と題名」を出すため
	 * （図/画面詳細図「チャット画面（保護者・スマートフォン）」(4-2) 項目19）。ほかのメッセージには入れない。
	 * 【仮置き】この項目は設計の項目に無い（web/仮置き値.md）
	 */
	HandoutType *string `json:"handout_type,omitempty"`
}

// reactionSummary はメッセージに付いたリアクションの集計（t_chat_reaction から導く）
type reactionSummary struct {
	ReactionType string `json:"reaction_type"`
	Count        int    `json:"count"`
	Mine         bool   `json:"mine"`
	/*
	 * その種別を付けた保護者の家庭の園児名。職員の応答にだけ入れる（保護者には数だけを返す）。家庭は重複させず、
	 * 職員のリアクションは数えない。クラスで絞らない（詳細設計書「チャット」(4-14 (2))。api_chat_readers.go の reactedFamilies）
	 */
	ReactedFamilies *[]string `json:"reacted_families,omitempty"`
}

/*
reactionTypes はリアクションの種別。

【仮置き】要件定義書「チャットツール」(4-3) は「メッセージに絵文字で反応する」とだけ定め、
使える絵文字を定めていない。画面側（web/src/api/codes.ts の REACTION）と同じ並びにしてある。
*/
var reactionTypes = []string{"1", "2", "3", "4"}

func (a *app) reactionsOf(messageID, accountID int64, families map[int64][]chatFamily, staffView bool) []reactionSummary {
	out := []reactionSummary{}
	rows, err := a.db.Query(`SELECT reaction_type, COUNT(*), SUM(CASE WHEN account_id = ? THEN 1 ELSE 0 END)
		FROM t_chat_reaction WHERE chat_message_id = ? GROUP BY reaction_type ORDER BY reaction_type`,
		accountID, messageID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var (
			x    reactionSummary
			mine int
		)
		if rows.Scan(&x.ReactionType, &x.Count, &mine) == nil {
			x.Mine = mine > 0
			out = append(out, x)
		}
	}
	rows.Close()
	// 職員にだけ、どの家庭が反応したかを添える（カーソルを閉じたあとに問い合わせる）
	if staffView {
		for i := range out {
			names := a.reactedFamilies(messageID, out[i].ReactionType, families)
			out[i].ReactedFamilies = &names
		}
	}
	return out
}

func (a *app) handleChatMessages(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	roomID, valid := pathInt64(r, "id")
	if !valid || !a.canRead(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}

	// 既読の人数に数える人は、チャンネルの種別で決まる（readCountRoles）。読めなければ数え方を決められない
	scope, found := a.chatRoomScopeOf(roomID)
	if !found {
		writeErr(w, http.StatusInternalServerError, "メッセージを取得できませんでした")
		return
	}
	roomType := scope.roomType

	// 外れた職員には、外れたあとの投稿を返さない（GitHub Issue #161）。送信者のロールも一緒に引く
	q := `SELECT m.chat_message_id, m.chat_room_id, m.sender_account_id, m.body,
		m.source_type, m.source_id, m.sent_at, m.edited_at, m.is_deleted, m.deleted_at, m.deleted_account_id,
		IFNULL(sa.role, ''), m.confirmed_staff_id, m.confirmed_at, m.quote_message_id, m.quote_contact_date
		FROM t_chat_message m LEFT JOIN m_account sa ON sa.account_id = m.sender_account_id
		WHERE m.chat_room_id = ?` + afterLeftClause
	args := []any{roomID, u.AccountID}
	// 保護者には、自分が参加するより前の個人チャットのやりとりを返さない
	if u.isGuardian() {
		q += beforeJoinedClause
		args = append(args, u.AccountID)
	}
	rows, err := a.db.Query(q+` ORDER BY m.sent_at, m.chat_message_id`, args...)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "メッセージを取得できませんでした")
		return
	}
	out := []ChatMessage{}
	confirmedBy := []string{} // out と同じ並びの、確認した職員の ID（職員の応答にだけ名前へ直して入れる）
	for rows.Next() {
		var (
			m         ChatMessage
			sourceID  sql.NullInt64
			editedAt  sql.NullString
			deletedAt sql.NullString
			delAcc    sql.NullInt64
			confStaff sql.NullString
			confAt    sql.NullString
			quoteID   sql.NullInt64
			quoteDate sql.NullString
		)
		if rows.Scan(&m.ChatMessageID, &m.ChatRoomID, &m.SenderAccountID, &m.Body,
			&m.SourceType, &sourceID, &m.SentAt, &editedAt, &m.IsDeleted, &deletedAt, &delAcc, &m.SenderRole,
			&confStaff, &confAt, &quoteID, &quoteDate) != nil {
			continue
		}
		m.QuoteMessageID = nullInt(quoteID)
		m.QuoteContactDate = nullStr(quoteDate)
		m.SourceID = nullInt(sourceID)
		m.EditedAt = nullStr(editedAt)
		m.DeletedAt = nullStr(deletedAt)
		m.DeletedAccountID = nullInt(delAcc)
		// 取り消したメッセージには、確認の列が残っていても出さない（詳細設計書 (3-8)）
		if !m.IsDeleted {
			m.ConfirmedAt = nullStr(confAt)
			confirmedBy = append(confirmedBy, confStaff.String)
		} else {
			confirmedBy = append(confirmedBy, "")
		}
		out = append(out, m)
	}
	rows.Close()

	// 送信者名と既読の数え上げはカーソルを閉じたあとに行う
	readers := readCountRoles(roomType)
	// 保護者の既読 n／m 名と、反応した家庭は、保護者が参加するチャンネルの職員の画面にだけ添える。
	// 部屋ごとに1回だけ、読める保護者と家庭の対応を引く（メッセージごとには引かない）
	var (
		guardians []int64
		families  map[int64][]chatFamily
	)
	if u.isStaff() && scope.hasGuardians() {
		guardians = a.chatGuardianMembers(roomID)
		families = a.guardianFamilies(scope)
	}
	for i := range out {
		out[i].SenderName = a.accountName(out[i].SenderAccountID)
		// 掲載の知らせには、配布物の種類を添える（取り消した知らせには出さない。痕跡だけにするため）
		if out[i].SourceType == "4" && out[i].SourceID != nil && !out[i].IsDeleted {
			var ht string
			if a.db.QueryRow(`SELECT handout_type FROM t_handout WHERE handout_id = ?`, *out[i].SourceID).Scan(&ht) == nil {
				out[i].HandoutType = &ht
			}
		}
		if u.isStaff() && out[i].QuoteContactDate != nil && scope.roomType == "4" {
			can := a.contactAccess(u, scope.childID).Read
			out[i].QuoteContactReadable = &can
		}
		// 引用したお知らせの冒頭などは、読む人がいま元を読めるときだけ添える
		if out[i].QuoteMessageID != nil {
			q := a.quoteOf(u, *out[i].QuoteMessageID)
			out[i].QuoteExcerpt, out[i].QuoteRoomName, out[i].QuoteRoomID, out[i].QuoteDeleted = q.Excerpt, q.RoomName, q.RoomID, q.Deleted
		}
		// 確認した職員の名前は職員にだけ返す（保護者の応答には入れない）
		if u.isStaff() && confirmedBy[i] != "" && out[i].ConfirmedAt != nil {
			out[i].ConfirmedStaffName = a.staffName(confirmedBy[i])
		}
		// 既読は保護者側には表示しない。そもそも返さない（基本設計書 5-5）
		if u.isStaff() {
			var n int
			a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_read r JOIN m_account ac ON ac.account_id = r.account_id
				WHERE r.chat_message_id = ? AND ac.role IN (`+readers+`)`,
				out[i].ChatMessageID).Scan(&n)
			out[i].ReadCount = &n
			// 職員が送った、まだ取り消していないメッセージに「保護者の既読 n／m 名」を添える（送った本人に限らない）
			if scope.hasGuardians() && !out[i].IsDeleted && out[i].SenderRole != roleGuardian {
				read, total := a.guardianReadOf(scope, guardians, out[i].ChatMessageID, "")
				readN, totalN := len(read), total
				out[i].GuardianReadCount, out[i].GuardianTotal = &readN, &totalN
			}
		}
		out[i].Reactions = a.reactionsOf(out[i].ChatMessageID, u.AccountID, families, u.isStaff())
	}
	writeJSON(w, http.StatusOK, out)
}

/*
readCountRoles は、既読の人数に数える人のロール（SQL の IN の中身）を返す。

既読確認は、園が送ったものを保護者が開いたかを職員が確かめるためのもの（要件定義書「チャットツール」(4-3)
「既読確認」、基本設計書「既読確認」(4-6)「保護者がメッセージを開いた時点で既読を記録する」）。
保護者が参加するチャンネル（園全体・クラスグループ・個人チャット。基本設計書「チャット」(5-5)）では、
保護者の既読だけを数える。職員の既読を混ぜると、「保護者 n 名にも届きます」と並んだ「既読 3」が、
3 家庭が読んだと読めてしまう（GitHub Issue #171）。誤送信のときに既読が付いていたかを判断する材料
（同「誤送信への対応」(4-6)）も、保護者が読んだかである。
【仮置き】職員だけのチャンネル（職員チャット・目的別グループ）には保護者がいないため、職員の既読を数える。
設計は職員どうしの既読を定めていない（web/仮置き値.md）。
*/
func readCountRoles(roomType string) string {
	switch roomType {
	case "1", "2", "4":
		return `'3'`
	default:
		return `'1', '2'`
	}
}

/*
handleToggleReaction はリアクションを付ける・外す。同じ種別をもう一度選ぶと外れる。

全ロールが使える（要件定義書「チャットツール」(4-3)）。
既読を保護者側に表示しないため、「読みました」を一言で返す手段にもなる。
*/
func (a *app) handleToggleReaction(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, "メッセージの指定が正しくありません")
		return
	}
	var req struct {
		ReactionType string `json:"reaction_type"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !oneOf(req.ReactionType, reactionTypes...) {
		writeErr(w, http.StatusBadRequest, "リアクションの指定が正しくありません")
		return
	}
	var (
		roomID    int64
		isDeleted bool
	)
	if err := a.db.QueryRow(`SELECT chat_room_id, is_deleted FROM t_chat_message WHERE chat_message_id = ?`,
		id).Scan(&roomID, &isDeleted); err != nil {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	if !a.isMember(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	// 外れたチャンネルの過去ログには反応できない。閲覧のみである（GitHub Issue #161）
	if !a.isParticipant(u, roomID) {
		writeForbidden(w, leftRoomMessage)
		return
	}
	// 後から登録した保護者には、登録より前のメッセージを見せない。見えないものには反応もできない
	// （GitHub Issue #100）。存在を知らせないよう、見つからないときと同じ応答にする
	if u.isGuardian() {
		var visible int
		a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message m WHERE m.chat_message_id = ?`+beforeJoinedClause,
			id, u.AccountID).Scan(&visible)
		if visible == 0 {
			writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
			return
		}
	}
	if isDeleted {
		writeErr(w, http.StatusConflict, "取り消したメッセージには反応できません")
		return
	}
	res, err := a.db.Exec(`DELETE FROM t_chat_reaction
		WHERE chat_message_id = ? AND account_id = ? AND reaction_type = ?`, id, u.AccountID, req.ReactionType)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "リアクションを保存できませんでした")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err := a.db.Exec(`INSERT INTO t_chat_reaction (chat_message_id, account_id, reaction_type)
			VALUES (?, ?, ?)`, id, u.AccountID, req.ReactionType); err != nil {
			writeErr(w, http.StatusInternalServerError, "リアクションを保存できませんでした")
			return
		}
	}
	// そのメッセージを見られる人の画面へ知らせる（events.go）
	a.notifyMessage(roomID, id)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

/*
handleSetThreadStatus は個人チャットのスレッドを「未対応／対応済み」に切り替える。

職員だけが切り替えられる。保護者から新しく受信したときは自動で未対応へ戻る
（要件定義書「チャットツール」(4-3)）。欠席・遅刻・お迎え時間の変更をチャットで受ける想定のため、
園の側で見落とさない仕組みはこの状態に頼っている。
*/
func (a *app) handleSetThreadStatus(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireStaff(w, r)
	if !ok {
		return
	}
	roomID, valid := pathInt64(r, "id")
	if !valid || !a.isMember(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	// 外れた個人チャット（前のクラスの家庭など）の状態は切り替えられない（GitHub Issue #161・#162）
	if !a.isParticipant(u, roomID) {
		writeForbidden(w, leftRoomMessage)
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !oneOf(req.Status, "1", "2") {
		writeErr(w, http.StatusBadRequest, "状態の指定が正しくありません")
		return
	}
	var roomType string
	a.db.QueryRow(`SELECT room_type FROM m_chat_room WHERE chat_room_id = ?`, roomID).Scan(&roomType)
	if roomType != "4" {
		writeErr(w, http.StatusBadRequest, "未対応／対応済みを持つのは個人チャットだけです")
		return
	}
	if _, err := a.db.Exec(`UPDATE m_chat_room SET thread_status = ? WHERE chat_room_id = ?`,
		req.Status, roomID); err != nil {
		writeErr(w, http.StatusInternalServerError, "状態を切り替えられませんでした")
		return
	}
	after := "対応済み"
	if req.Status == "1" {
		after = "未対応"
	}
	a.log(u.AccountID, fnChat, opUpdate, "m_chat_room", i64(roomID), nil, nil, s(after))
	// 未対応／対応済みは職員の画面にだけ出る。保護者には送らない（events.go）
	a.notifyThreadStatus(roomID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *app) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	roomID, valid := pathInt64(r, "id")
	if !valid || !a.isMember(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	/*
	 * 既読にするのは読めるメッセージだけ。外れた職員の、外れたあとの投稿は含めない（GitHub Issue #161）。
	 * 後から登録した保護者の、登録より前の個人チャットのやりとりも含めない。見えていないものを既読にすると、
	 * 誤送信のときに既読が付いていたかの判断を誤らせる（基本設計書「既読確認」(4-6)「保護者がメッセージを
	 * 開いた時点で既読を記録する」・「チャット」(5-5)。GitHub Issue #171）。未読の数え方（unreadCount）と同じ範囲
	 */
	q := `INSERT OR IGNORE INTO t_chat_read (chat_message_id, account_id, read_at)
		SELECT m.chat_message_id, ?, ? FROM t_chat_message m
		 WHERE m.chat_room_id = ? AND m.is_deleted = 0 AND m.sender_account_id <> ?` + afterLeftClause
	args := []any{u.AccountID, now(), roomID, u.AccountID, u.AccountID}
	if u.isGuardian() {
		q += beforeJoinedClause
		args = append(args, u.AccountID)
	}
	res, err := a.db.Exec(q, args...)
	// 新しく既読にしたものがあれば知らせる（events.go）。何も増えなかったときは送らない。
	// 画面はチャンネルを開くたび・メッセージが届くたびに既読にするため
	if err == nil {
		if n, _ := res.RowsAffected(); n > 0 {
			a.notifyRead(roomID, u)
		}
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *app) handleSendMessage(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	roomID, valid := pathInt64(r, "id")
	if !valid || !a.isMember(u, roomID) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	// 外れたチャンネルへは投稿できない。閲覧のみの権限では拒否する
	// （基本設計書「メッセージの送受信」(4-6)、図/画面詳細図.md 4-3 No.8。GitHub Issue #161）
	if !a.isParticipant(u, roomID) {
		writeForbidden(w, leftRoomMessage)
		return
	}
	// 書ける状態か（権限）を、本文の検査より先に確かめる（基本設計書「権限チェックの実装方針」(6-2) の書き込みの判定）
	var roomType, childID string
	a.db.QueryRow(`SELECT room_type, IFNULL(child_id, '') FROM m_chat_room WHERE chat_room_id = ?`, roomID).Scan(&roomType, &childID)
	// 猶予期間中の保護者は、読めるが書けない（基本設計書「メッセージ一覧」(4-12)「猶予期間中の送信」。GitHub Issue #308）
	if a.guardianInGrace(u, roomType, childID) {
		writeForbidden(w, msgChatGraceReadOnly)
		return
	}
	var req struct {
		Body              string   `json:"body"`
		AcknowledgedNames []string `json:"acknowledged_names"`
		// 園にたずねる（閲覧のみの場から）の引用。保護者が個人チャットへ送るときだけ（詳細設計書「チャット」(4-14 (3))）
		QuoteMessageID *int64 `json:"quote_message_id"`
		// 園にたずねる（連絡帳から）の引用。日付（YYYY-MM-DD）。園児はルームの園児
		QuoteContactDate *string `json:"quote_contact_date"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Body) == "" {
		writeErr(w, http.StatusBadRequest, "メッセージを入力してください")
		return
	}
	// 編集と同じ上限（基本設計書「入力項目の制約値」(4-9)）。文字数は符号位置で数える（詳細設計書「検査の共通の規則」(4-1 (5))）
	if tooLong(req.Body, 1000) {
		writeErr(w, http.StatusBadRequest, "本文は1,000文字以内で入力してください。")
		return
	}
	// 園全体は管理者のみが投稿できる。保護者は個人チャットのみ
	// 文言は、保護者が書けないチャンネルと同じ（詳細設計書「チャット」(4-14 (3))の403「このチャンネルへは投稿できません」。
	// モックの chatApi.send も同じ文。受け入れテスト 03-011。GitHub Issue #454）
	if roomType == "1" && !u.isAdmin() {
		writeForbidden(w, "このチャンネルへは投稿できません")
		return
	}
	if u.isGuardian() && roomType != "4" {
		writeForbidden(w, "このチャンネルへは投稿できません")
		return
	}
	// 引用は、保護者が個人チャットへ送るときだけ（画面の不具合でしか起きない誤りは、読み取れない要求として返す）。
	// 引用先は、送る保護者がいま読める園チャット・クラスグループのお知らせで、送り先がそのチャンネルの ask_rooms に入っていること
	// （詳細設計書「チャット」(4-14 (3))）
	if req.QuoteMessageID != nil || req.QuoteContactDate != nil {
		// 2つの引用を同時に付けない
		if !u.isGuardian() || roomType != "4" || (req.QuoteMessageID != nil && req.QuoteContactDate != nil) {
			writeErr(w, http.StatusBadRequest, msgBadRequest)
			return
		}
	}
	if req.QuoteMessageID != nil {
		if msg := a.quoteMessageError(u, roomID, *req.QuoteMessageID); msg != "" {
			writeErr(w, http.StatusBadRequest, msg)
			return
		}
	}
	// 連絡帳の引用は、日付の形で、サーバの今日まで。そのルームの園児の連絡帳に書ける（紐づけが有効な）保護者だけ
	// （詳細設計書「チャット」(4-14 (3))）。連絡帳のその日のページが空でも引用は付けられる
	if req.QuoteContactDate != nil {
		if !isISODate(*req.QuoteContactDate) || *req.QuoteContactDate > today() {
			writeErr(w, http.StatusBadRequest, msgContactBadDate)
			return
		}
		if !a.contactAccess(u, childID).Write {
			writeForbidden(w, "このチャンネルへは投稿できません")
			return
		}
	}
	// 保護者が参加するチャンネルへ職員が送るときは、段2の「送る時点の守り」の他児の名前の注意を通す
	// （基本設計書「送る時点の守り」(4-2) 処理3・「メッセージの送受信」(4-7) 処理6。GitHub Issue #299）
	if a.writeChatOtherNames(w, u, roomType, childID, req.Body, req.AcknowledgedNames) {
		return
	}

	// メッセージと未対応への戻しは、どちらも入れるか、どちらも入れない。メッセージだけが入ると、
	// 保護者から届いたのに「対応済み」のまま残り、職員の未対応の一覧に出ない
	tx, err := a.db.Begin()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "送信に失敗しました")
		return
	}
	defer tx.Rollback()
	// 引用した元が、確かめてから書き込むまでの間に取り消されたときは、取り消されたものを引用して残さない
	if req.QuoteMessageID != nil {
		var gone bool
		if tx.QueryRow(`SELECT is_deleted FROM t_chat_message WHERE chat_message_id = ?`, *req.QuoteMessageID).Scan(&gone) != nil || gone {
			writeErr(w, http.StatusBadRequest, msgQuoteRetracted)
			return
		}
	}
	res, err := tx.Exec(`INSERT INTO t_chat_message
		(chat_room_id, sender_account_id, body, source_type, sent_at, is_deleted, quote_message_id, quote_contact_date)
		VALUES (?, ?, ?, '1', ?, 0, ?, ?)`, roomID, u.AccountID, req.Body, now(), req.QuoteMessageID, req.QuoteContactDate)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "送信に失敗しました")
		return
	}
	id, _ := res.LastInsertId()
	// 保護者から新しく受信した個人チャットは、自動で未対応へ戻す（要件定義書「チャットツール」(4-3)）
	if u.isGuardian() && roomType == "4" {
		if _, err := tx.Exec(`UPDATE m_chat_room SET thread_status = '1' WHERE chat_room_id = ?`, roomID); err != nil {
			writeErr(w, http.StatusInternalServerError, "送信に失敗しました")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeErr(w, http.StatusInternalServerError, "送信に失敗しました")
		return
	}
	// 操作ログは、ほかの書き込み（お子さまの追加・グループの作成など）と同じく確定のあとに書く
	a.log(u.AccountID, fnChat, opCreate, "t_chat_message", i64(id), nil, nil, s("送信"))
	// いまの参加者の画面へ知らせる（events.go）
	a.notifyRoomPost(roomID)
	writeJSON(w, http.StatusOK, map[string]int64{"chat_message_id": id})
}

// handleRetractMessage は取消。本文を残さず、取消の事実だけを残す
// （基本設計書「誤送信への対応」(4-6)）
func (a *app) handleRetractMessage(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, "メッセージの指定が正しくありません")
		return
	}
	var sender, roomID int64
	var body string
	var isDeleted bool
	if err := a.db.QueryRow(`SELECT sender_account_id, chat_room_id, body, is_deleted FROM t_chat_message
		WHERE chat_message_id = ?`, id).Scan(&sender, &roomID, &body, &isDeleted); err != nil {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	if sender != u.AccountID && !u.isAdmin() {
		writeForbidden(w, "自分が送信したメッセージのみ取り消せます")
		return
	}
	// 外れたチャンネルのメッセージは、送った本人でも取り消せない（閲覧のみ。GitHub Issue #161）。
	// 誤送信への対応は管理者が行う（基本設計書「誤送信への対応」(4-6)）ため、管理者は参加を問わない
	if !u.isAdmin() && !a.isParticipant(u, roomID) {
		writeForbidden(w, leftRoomMessage)
		return
	}
	// 取り消した日時と操作ログを上書き・重複させない（GitHub Issue #100）
	if isDeleted {
		writeErr(w, http.StatusConflict, "このメッセージはすでに取り消されています")
		return
	}
	// 確かめてから書き込むまでに、同じメッセージの取消が割り込むことがある（2つのタブで同時に押すなど）。
	// 取り消し済みでないことを書き込みの条件にし、負けた側は上と同じ 409 を返す
	res, err := a.db.Exec(`UPDATE t_chat_message
		SET is_deleted = 1, body = '', deleted_at = ?, deleted_account_id = ?
		WHERE chat_message_id = ? AND is_deleted = 0`, now(), u.AccountID, id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "取消に失敗しました")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "このメッセージはすでに取り消されています")
		return
	}
	a.log(u.AccountID, fnChat, opDelete, "t_chat_message", i64(id), nil, s(body), s("取消"))
	a.notifyMessage(roomID, id)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *app) handleEditMessage(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, "メッセージの指定が正しくありません")
		return
	}
	var req struct {
		Body              string   `json:"body"`
		AcknowledgedNames []string `json:"acknowledged_names"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	// 空の本文は受け付けない。上限は新規送信と同じ（基本設計書「入力項目の制約値」(4-9)）。符号位置で数える（4-1 (5)）
	if strings.TrimSpace(req.Body) == "" {
		writeErr(w, http.StatusBadRequest, "本文を入力してください")
		return
	}
	if tooLong(req.Body, 1000) {
		writeErr(w, http.StatusBadRequest, "本文は1,000文字以内で入力してください。")
		return
	}

	var sender, roomID int64
	var before string
	var isDeleted bool
	var roomType, childID string
	if err := a.db.QueryRow(`SELECT m.sender_account_id, m.chat_room_id, m.body, m.is_deleted, r.room_type, IFNULL(r.child_id, '')
		FROM t_chat_message m JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
		WHERE m.chat_message_id = ?`, id).Scan(&sender, &roomID, &before, &isDeleted, &roomType, &childID); err != nil {
		writeErr(w, http.StatusNotFound, "メッセージが見つかりません")
		return
	}
	/*
	 * 編集できるのは送信者本人。園チャット（room_type=1）だけは例外で、管理者同士なら互いに編集できる
	 * （基本設計書「メッセージの編集」(4-6)）。園全体への発信は園としての意思表示であり、
	 * 発信者個人のものではないため。園チャットへ投稿できるのは管理者だけなので、
	 * 送信者の権限を改めて調べる必要はない
	 */
	if sender != u.AccountID && !(roomType == "1" && u.isAdmin()) {
		writeForbidden(w, "自分が送信したメッセージのみ編集できます")
		return
	}
	// 外れたチャンネルのメッセージは、送った本人でも編集できない。編集はいまの参加者が読む本文を
	// 書き換えるため、投稿と同じく閲覧のみの権限では拒否する（GitHub Issue #161）
	if !a.isParticipant(u, roomID) {
		writeForbidden(w, leftRoomMessage)
		return
	}
	// 猶予期間中の保護者は、読めるが書けない。編集は送った本文を書き換えるので、送信と同じに止める（GitHub Issue #308）
	if a.guardianInGrace(u, roomType, childID) {
		writeForbidden(w, msgChatGraceReadOnly)
		return
	}
	// 取り消し済みのものは編集できない（基本設計書「メッセージの編集」(4-6)）
	if isDeleted {
		writeErr(w, http.StatusConflict, "取り消したメッセージは編集できません")
		return
	}
	// 保護者が参加するチャンネルで職員が直すときも、他児の名前の注意を通す
	// （基本設計書「メッセージの編集」(4-7) 処理5。GitHub Issue #299）
	if a.writeChatOtherNames(w, u, roomType, childID, req.Body, req.AcknowledgedNames) {
		return
	}
	// 確かめてから書き込むまでに、取消が割り込むことがある。そのまま書くと、取り消したメッセージに本文が戻る。
	// 取り消し済みでないことを書き込みの条件にし、負けた側は上と同じ 409 を返す
	res, err := a.db.Exec(`UPDATE t_chat_message SET body = ?, edited_at = ? WHERE chat_message_id = ? AND is_deleted = 0`,
		req.Body, now(), id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "編集に失敗しました")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeErr(w, http.StatusConflict, "取り消したメッセージは編集できません")
		return
	}
	a.log(u.AccountID, fnChat, opUpdate, "t_chat_message", i64(id), nil, s(before), s(req.Body))
	a.notifyMessage(roomID, id)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

type memberView struct {
	AccountID int64  `json:"account_id"`
	Name      string `json:"name"`
	// 保護者が入っているチャンネルかを画面で示すために返す
	Role string `json:"role"`
	// 続柄。職員にだけ返す。お迎えに来る人が誰なのかを職員が確かめられるようにするため
	// （基本設計書「チャット」(5-5)）
	Relationship *string `json:"relationship"`
}

func (a *app) handleChatMembers(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireUser(w, r)
	if !ok {
		return
	}
	roomID, _ := pathInt64(r, "id")
	// 参加していないチャンネルのメンバーは返さない。ほかの家庭の保護者の氏名や続柄が読めてしまう
	// （GitHub Issue #95）。外れた人にも、いまの参加者は返さない（外れたあとのことは見せない。#161）。
	// 管理者は、グループ編成のために全チャンネルを参照できる
	// 要件定義書「チャットツール」(4-3)：メンバー一覧は管理者・一般のみ。
	// 保護者が参加中でも、ほかの家庭の氏名を返さない。
	if !u.isStaff() || (!u.isAdmin() && !a.isParticipant(u, roomID)) {
		writeForbidden(w, "このチャンネルを参照する権限がありません")
		return
	}
	// 停止中の保護者は、読めないため並べない（activeGuardianWhere と同じ考え方。GitHub Issue #171・#141）。
	// 停止中の職員は除かない。目的別グループの編成は、いまの参加者を初期値にして送るため（groupMemberError）
	rows, err := a.db.Query(`SELECT m.account_id FROM t_chat_member m
		JOIN m_account ac ON ac.account_id = m.account_id
		WHERE m.chat_room_id = ? AND m.left_at IS NULL AND NOT (ac.role = '3' AND ac.status <> '1')
		ORDER BY m.account_id`, roomID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "メンバーを取得できませんでした")
		return
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()

	out := []memberView{}
	for _, id := range ids {
		var role string
		a.db.QueryRow(`SELECT role FROM m_account WHERE account_id = ?`, id).Scan(&role)
		m := memberView{AccountID: id, Name: a.accountName(id), Role: role}
		if role == roleGuardian && u.isStaff() {
			m.Relationship = a.relationshipOf(id)
		}
		out = append(out, m)
	}
	writeJSON(w, http.StatusOK, out)
}

// relationshipOf は保護者アカウントの続柄を返す。有効な紐づけのものを、重複を除いて並べる
func (a *app) relationshipOf(accountID int64) *string {
	rows, err := a.db.Query(`SELECT DISTINCT gc.relationship FROM t_guardian_child gc
		JOIN m_guardian g ON g.guardian_id = gc.guardian_id
		WHERE g.account_id = ? AND gc.link_status = '1' ORDER BY gc.relationship`, accountID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	list := []string{}
	for rows.Next() {
		var rel string
		if rows.Scan(&rel) == nil && rel != "" {
			list = append(list, rel)
		}
	}
	if len(list) == 0 {
		return nil
	}
	return s(strings.Join(list, "・"))
}

// ---- グループ編成（基本設計書「画面の一覧」(3-2)） ----

// handleGroupCandidates は、目的別グループへ入れられる相手（有効な職員）を返す。
// グループの編成は一般（保育士）にも認めている（基本設計書の権限一覧「グループの作成・メンバー編成」）。
// 管理者向けのアカウント一覧（/api/admin/accounts）は一般には返さないため、候補を別に用意する。
// 目的別グループは職員だけのものなので、保護者は含めない（基本設計書「チャット」(5-5)）。
func (a *app) handleGroupCandidates(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireStaff(w, r); !ok {
		return
	}
	rows, err := a.db.Query(`SELECT account_id, role FROM m_account
		WHERE role IN ('1', '2') AND status = '1' ORDER BY account_id`)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "候補を取得できませんでした")
		return
	}
	type row struct {
		AccountID int64  `json:"account_id"`
		Name      string `json:"name"`
		Role      string `json:"role"`
	}
	out := []row{}
	for rows.Next() {
		var x row
		if rows.Scan(&x.AccountID, &x.Role) == nil {
			out = append(out, x)
		}
	}
	rows.Close()
	for i := range out {
		out[i].Name = a.accountName(out[i].AccountID)
	}
	writeJSON(w, http.StatusOK, out)
}

/*
handleChatGroups は、グループ編成画面に並べる目的別グループを返す。

管理者にはすべてのグループを返す（要件定義書「チャットツール」(4-3) (c)「管理者：すべてのグループ」）。
一般（保育士）には、いま参加しているグループだけを返す。編成できるのはそれだけであり（handleUpdateGroupMembers）、
参加していないグループのメンバーは返さない（handleChatMembers）ため、出しても名前だけが並んで何もできない
（図/画面詳細図.md「グループ編成画面」(4-3)「参照できないグループはチャンネル一覧に出さない」。GitHub Issue #172）。
外されたグループの過去ログは、チャット画面の「外れたチャンネル（閲覧のみ）」から読める。
*/
func (a *app) handleChatGroups(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireStaff(w, r)
	if !ok {
		return
	}
	q := `SELECT r.chat_room_id, r.room_type, r.class_id, r.room_name, r.is_archived, r.thread_status
	        FROM m_chat_room r WHERE r.room_type = '3'`
	args := []any{}
	if !u.isAdmin() {
		q += ` AND EXISTS (SELECT 1 FROM t_chat_member m
		                    WHERE m.chat_room_id = r.chat_room_id AND m.account_id = ? AND m.left_at IS NULL)`
		args = append(args, u.AccountID)
	}
	rows, err := a.db.Query(q+` ORDER BY r.chat_room_id`, args...)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "グループを取得できませんでした")
		return
	}
	defer rows.Close()
	out := []ChatRoom{}
	for rows.Next() {
		var (
			g       ChatRoom
			classID sql.NullInt64
			thread  sql.NullString
		)
		if rows.Scan(&g.ChatRoomID, &g.RoomType, &classID, &g.RoomName, &g.IsArchived, &thread) != nil {
			continue
		}
		g.ClassID = nullInt(classID)
		g.ThreadStatus = nullStr(thread)
		out = append(out, g)
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *app) handleCreateGroup(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireStaff(w, r)
	if !ok {
		return
	}
	var req struct {
		Name       string  `json:"name"`
		AccountIDs []int64 `json:"account_ids"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		writeErr(w, http.StatusBadRequest, "グループ名を入力してください")
		return
	}
	if tooLong(req.Name, 50) {
		writeErr(w, http.StatusBadRequest, "グループ名は50文字以内で入力してください")
		return
	}
	seen := map[int64]bool{u.AccountID: true}
	for _, id := range req.AccountIDs {
		seen[id] = true
	}
	// 入れられるのは有効な職員だけ。保護者は入れない（GitHub Issue #161）
	if msg := a.groupMemberError(seen, nil); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}

	tx, err := a.db.Begin()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "グループを作成できませんでした")
		return
	}
	defer tx.Rollback()
	res, err := tx.Exec(`INSERT INTO m_chat_room (room_type, room_name, is_archived)
		VALUES ('3', ?, 0)`, req.Name)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "グループを作成できませんでした")
		return
	}
	roomID, _ := res.LastInsertId()
	for id := range seen {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO t_chat_member (chat_room_id, account_id, joined_at)
			VALUES (?, ?, ?)`, roomID, id, now()); err != nil {
			writeErr(w, http.StatusInternalServerError, "グループを作成できませんでした")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeErr(w, http.StatusInternalServerError, "グループを作成できませんでした")
		return
	}
	a.log(u.AccountID, fnChat, opCreate, "m_chat_room", i64(roomID), nil, nil,
		s("グループ「"+req.Name+"」を作成"))
	// 加えた人のチャンネルの一覧に出す（events.go）
	a.notifyRoomMembers(roomID)
	writeJSON(w, http.StatusOK, map[string]int64{"chat_room_id": roomID})
}

/*
groupMemberError は、目的別グループへ入れられない相手が含まれていれば、その理由を返す。

入れられるのは職員だけで、保護者は入れない（基本設計書「チャット」(5-5)「保護者は目的別グループへ
入れない」、図/画面詳細図.md「グループ編成画面」(4-3) No.6「候補に出すのは職員のみ」）。
新しく加えるのは有効な職員に限る。候補（handleGroupCandidates）と同じ範囲である。

【仮置き】すでに参加している職員は、停止していてもそのまま残せる（current に含めて渡す）。
停止は目的別グループの参加を変えない（手で編成するものであるため。chat_membership.go）。
画面は編成の初期値にいまの参加者を入れて送ってくるので、ここで断ると、停止した職員がいる
グループを誰も編成できなくなる。
*/
func (a *app) groupMemberError(ids map[int64]bool, current map[int64]bool) string {
	for id := range ids {
		var role, status string
		if err := a.db.QueryRow(`SELECT role, status FROM m_account WHERE account_id = ?`, id).
			Scan(&role, &status); err != nil {
			return "存在しないアカウントが含まれています"
		}
		if role != roleAdmin && role != roleGeneralStaff {
			return "目的別グループに入れられるのは職員だけです。保護者は入れられません"
		}
		if status != "1" && !current[id] {
			return "停止している職員は加えられません"
		}
	}
	return ""
}

/*
handleUpdateGroupMembers はメンバーを編成する。
退出は left_at を入れて所属期間を残す。過去ログの参照範囲の判定に用いるため（基本設計書 5-5）。

編成できるのは目的別グループだけである。クラス・個人・職員・園全体のチャンネルの参加者は、
担任の割り当てとアカウントから自動で決まり、手で編集しない（要件定義書「チャットツール」(4-3)
機能一覧「グループの作成・メンバー編成｜目的別グループのみ」・(a)、chat_membership.go）。

【仮置き】一般（保育士）は、いま参加している目的別グループだけを編成できる。参加していない
グループに自分を加えられると、所属したことのないグループの過去ログが読めてしまう
（要件定義書 4-3 (c)「所属したことのないグループは…参照できない」）。管理者はすべてのグループを
参照できる（同 (c)）ため、参加していなくても編成できる。GitHub Issue #161。
*/
func (a *app) handleUpdateGroupMembers(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireStaff(w, r)
	if !ok {
		return
	}
	roomID, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, "グループの指定が正しくありません")
		return
	}
	var req struct {
		AccountIDs []int64 `json:"account_ids"`
	}
	if !readJSON(w, r, &req) {
		return
	}

	var roomType string
	if err := a.db.QueryRow(`SELECT room_type FROM m_chat_room WHERE chat_room_id = ?`, roomID).
		Scan(&roomType); err != nil {
		writeErr(w, http.StatusNotFound, "グループが見つかりません")
		return
	}
	if roomType != "3" {
		writeErr(w, http.StatusBadRequest,
			"メンバーを編成できるのは目的別グループだけです。クラス・個人・職員・園全体のチャンネルの参加者は、担任の割り当てとアカウントから自動で決まります")
		return
	}
	if !u.isAdmin() && !a.isParticipant(u, roomID) {
		writeForbidden(w, "参加していないグループは編成できません")
		return
	}

	target := map[int64]bool{}
	for _, id := range req.AccountIDs {
		target[id] = true
	}
	ids, err := queryIDs(a.db, `SELECT account_id FROM t_chat_member
		WHERE chat_room_id = ? AND left_at IS NULL`, roomID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "メンバーを取得できませんでした")
		return
	}
	current := map[int64]bool{}
	for _, id := range ids {
		current[id] = true
	}
	if msg := a.groupMemberError(target, current); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}

	tx, err := a.db.Begin()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "メンバーを編成できませんでした")
		return
	}
	defer tx.Rollback()
	// 外れた人は left_at を入れる。レコードは消さない
	for id := range current {
		if target[id] {
			continue
		}
		if _, err := tx.Exec(`UPDATE t_chat_member SET left_at = ? WHERE chat_room_id = ? AND account_id = ?`,
			now(), roomID, id); err != nil {
			writeErr(w, http.StatusInternalServerError, "メンバーを編成できませんでした")
			return
		}
	}
	// 加わった人は入れ直す。参加を続ける人の joined_at は動かさない
	for id := range target {
		if current[id] {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO t_chat_member (chat_room_id, account_id, joined_at, left_at)
			VALUES (?, ?, ?, NULL)
			ON CONFLICT(chat_room_id, account_id) DO UPDATE SET left_at = NULL, joined_at = excluded.joined_at`,
			roomID, id, now()); err != nil {
			writeErr(w, http.StatusInternalServerError, "メンバーを編成できませんでした")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeErr(w, http.StatusInternalServerError, "メンバーを編成できませんでした")
		return
	}
	a.log(u.AccountID, fnChat, opUpdate, "t_chat_member", i64(roomID), nil, nil, s("メンバーを編成"))
	// 加わった人・外れた人の一覧を読み直させる。外れた職員の一覧にも、閲覧のみとして残る（isMember。events.go）
	a.notifyRoomMembers(roomID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// ---- 誤送信への対応の記録（基本設計書「誤送信への対応」(4-6)、5-5） ----

func (a *app) handleMisdeliveryRecords(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAdmin(w, r); !ok {
		return
	}
	rows, err := a.db.Query(`SELECT d.misdelivery_record_id, d.chat_message_id, d.occurred_at,
		d.was_read, d.response, d.staff_id, IFNULL(r.room_name, '―')
		FROM t_misdelivery_record d
		LEFT JOIN t_chat_message m ON m.chat_message_id = d.chat_message_id
		LEFT JOIN m_chat_room    r ON r.chat_room_id    = m.chat_room_id
		ORDER BY d.occurred_at DESC`)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "誤送信対応の記録を取得できませんでした")
		return
	}
	type row struct {
		MisdeliveryRecordID int64  `json:"misdelivery_record_id"`
		ChatMessageID       int64  `json:"chat_message_id"`
		OccurredAt          string `json:"occurred_at"`
		WasRead             bool   `json:"was_read"`
		Response            string `json:"response"`
		StaffID             string `json:"staff_id"`
		RoomName            string `json:"room_name"`
		StaffName           string `json:"staff_name"`
	}
	out := []row{}
	for rows.Next() {
		var x row
		if rows.Scan(&x.MisdeliveryRecordID, &x.ChatMessageID, &x.OccurredAt,
			&x.WasRead, &x.Response, &x.StaffID, &x.RoomName) == nil {
			out = append(out, x)
		}
	}
	rows.Close()
	for i := range out {
		out[i].StaffName = a.staffName(out[i].StaffID)
	}
	writeJSON(w, http.StatusOK, out)
}

// retractedWithoutRecordClause は、誤送信への対応を記録する取り消しのうち、まだ対応の記録が無いものの条件
// （t_chat_message を m とする）。誤送信対応記録画面の「対応の記録がない取り消し」の一覧（handleRetractedWithoutRecord）と、
// 管理者のダッシュボードの件数（api_dashboard.go の handleStaffSummary）が同じ範囲を数えるよう、1か所に置く
// （GitHub Issue #141 の 3）。それぞれの条件のわけは、下の handleRetractedWithoutRecord に書いた
const retractedWithoutRecordClause = `m.is_deleted = 1
		  AND m.source_type NOT IN ('2','3','4')
		  AND m.sender_account_id NOT IN (SELECT account_id FROM m_account WHERE role = '3')
		  AND m.chat_message_id NOT IN (SELECT chat_message_id FROM t_misdelivery_record)`

// handleRetractedWithoutRecord は取消済みで、まだ対応を記録していないメッセージを返す。
// 「取り消した」だけで終わらせず、既読の有無と対応を残させるため。
// 配布物の掲載の知らせ（source_type = 4）は対象にしない。配布物を取り下げると知らせも
// 取り消されるが、それは人が打ったメッセージの誤送信ではなく、取り下げとして操作ログに残る
// （基本設計書「誤送信への対応」(4-6)。GitHub Issue #98）。
// 日誌・発達身体の共有の知らせ（source_type = 2・3）も対象にしない。日誌を園内の記録にしたときに、システムが
// まとめて取り消したもので、人の誤送信ではない（詳細設計書「変える表」(5-3)。db_diary.go の ensureInternalDiary）。
// 【仮置き】保護者が送ったメッセージも対象にしない。誤送信への対応は、園が他児の記録などを誤って
// 別の保護者へ送ったときのもの（同 (4-6) の利用タイミング）であり、保護者の打ちまちがいの取消は当たらない。
// 対象にすると、園長が何か記録するまで一覧に残り続ける（GitHub Issue #171。web/仮置き値.md）
func (a *app) handleRetractedWithoutRecord(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAdmin(w, r); !ok {
		return
	}
	// 【仮置き】並びは送信の新しい順、同じ時刻はあとで送ったもの（メッセージの番号の大きいもの）を先にする
	// （web/仮置き値.md「一覧の並び順」）。モック（web/src/api/mock.ts の retractedWithoutRecord）も同じ並びにした
	// （GitHub Issue #177 の 7）
	rows, err := a.db.Query(`SELECT m.chat_message_id, IFNULL(r.room_name, '―'), m.sent_at,
		m.deleted_at, m.sender_account_id
		FROM t_chat_message m
		LEFT JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
		WHERE ` + retractedWithoutRecordClause + `
		ORDER BY m.sent_at DESC, m.chat_message_id DESC`)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "取消メッセージを取得できませんでした")
		return
	}
	type row struct {
		// 種類。'1' がチャット（連絡帳の取り消しを同じ一覧へ載せるときに '2'〜'4' を足す。詳細設計書「チャット」(4-14 (7))）
		TargetType    string  `json:"target_type"`
		ChatMessageID int64   `json:"chat_message_id"`
		RoomName      string  `json:"room_name"`
		SentAt        string  `json:"sent_at"`
		DeletedAt     *string `json:"deleted_at"`
		SenderName    string  `json:"sender_name"`
		// 取り消した（削除した）時刻までに読んでいた家庭の数と保護者の人数（システムが数える。図/画面詳細図 (4-4) 項目9）
		ReadFamilyCount   int `json:"read_family_count"`
		ReadGuardianCount int `json:"read_guardian_count"`
		senderID          int64
	}
	out := []row{}
	for rows.Next() {
		var (
			x         row
			deletedAt sql.NullString
		)
		if rows.Scan(&x.ChatMessageID, &x.RoomName, &x.SentAt, &deletedAt, &x.senderID) == nil {
			x.DeletedAt = nullStr(deletedAt)
			x.TargetType = "1"
			out = append(out, x)
		}
	}
	rows.Close()
	for i := range out {
		out[i].SenderName = a.accountName(out[i].senderID)
		// 削除した時刻までの既読で数える（取り消したあとに読まれた分は数えない。詳細設計書「チャット」(4-14 (7))）
		until := ""
		if out[i].DeletedAt != nil {
			until = *out[i].DeletedAt
		}
		out[i].ReadFamilyCount, out[i].ReadGuardianCount = a.chatReadersOf(out[i].ChatMessageID, until)
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *app) handleAddMisdeliveryRecord(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		ChatMessageID int64  `json:"chat_message_id"`
		OccurredAt    string `json:"occurred_at"`
		WasRead       bool   `json:"was_read"`
		Response      string `json:"response"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Response) == "" {
		writeErr(w, http.StatusBadRequest, msgMisdeliveryResponseRequired)
		return
	}
	if tooLong(req.Response, 1000) {
		writeErr(w, http.StatusBadRequest, "とった対応は1,000文字以内で入力してください。")
		return
	}
	// 発生日時は必須（図/画面詳細図.md「誤送信対応記録画面（管理者）」(4-4) 項目3）。
	// 空のときに記録した時刻を入れると、監査の記録が事実と違う時刻になるため断る（GitHub Issue #178 の 1）
	if req.OccurredAt == "" {
		writeErr(w, http.StatusBadRequest, "発生日時を入力してください")
		return
	}
	if !isISODateTime(req.OccurredAt) {
		writeErr(w, http.StatusBadRequest, "発生日時の形式が正しくありません")
		return
	}
	if _, err := a.db.Exec(`INSERT INTO t_misdelivery_record
		(chat_message_id, occurred_at, was_read, response, staff_id) VALUES (?, ?, ?, ?, ?)`,
		req.ChatMessageID, req.OccurredAt, req.WasRead, req.Response, u.staff()); err != nil {
		writeErr(w, http.StatusInternalServerError, "記録に失敗しました")
		return
	}
	a.log(u.AccountID, fnChat, opCreate, "t_misdelivery_record", i64(req.ChatMessageID), nil, nil,
		s("誤送信への対応を記録"))
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
