package main

import (
	"database/sql"
	"net/http"
	"sort"
	"strings"
)

/*
 * 誤送信への対応の記録
 * 典拠：基本設計書「誤送信への対応」(4-7)、同「チャット」(5-6)（t_misdelivery_record）、
 *      詳細設計書「訂正・取り消し」(4-7 (2))、図/画面詳細図「誤送信対応記録画面（管理者）」(4-4) 項目1・5・9・11
 *
 * チャットの削除（管理者）と、連絡帳の取り消し（出来事・クラスのようす・園から）を、1つの一覧「対応の記録がない取り消し」に載せる。
 * 対象は種類（target_type。1:チャット 2:出来事 3:クラスのようす 4:園から）と ID（target_id）で指す。
 * 外部キーで縛れないため、記録を作るのはこのファイルの handleAddMisdeliveryRecord の1か所だけにし、種類ごとに対象の存在を確かめる。
 * 画面側のモック（web/src/api/mock.ts の retractedWithoutRecord・addMisdeliveryRecord）も同じ規則にしてある。直すときは両方を直す。
 */

// contactMisdeliveryKinds は、連絡帳の取り消しを誤送信の一覧へ載せる3つの表（種類・表・主キーの列・種類の見出し）
var contactMisdeliveryKinds = []struct{ typ, table, idCol, label string }{
	{"2", "t_contact_event", "contact_event_id", ""},
	{"3", "t_contact_class", "contact_class_id", "クラスのようす"},
	{"4", "t_contact_facility", "contact_facility_id", "園から"},
}

// contactEventLabel は、出来事の種類（t_contact_event.event_type）の見出し。誤送信対応記録画面の「連絡帳」の行に、どの記録かを添える
var contactEventLabel = map[string]string{"1": "食事", "2": "排せつ", "3": "体温", "4": "ひとこと", "5": "写真"}

// retractedWithoutRecordClause は、誤送信への対応を記録する取り消しのうち、まだ対応の記録が無いチャットの条件
// （t_chat_message を m とする）。誤送信対応記録画面の「対応の記録がない取り消し」の一覧（handleRetractedWithoutRecord）と、
// 管理者のダッシュボードの件数（countMisdeliveryPending）が同じ範囲を数えるよう、1か所に置く
// （GitHub Issue #141 の 3）。連絡帳の取り消しの条件は contactPendingClause
const retractedWithoutRecordClause = `m.is_deleted = 1
		  AND m.source_type NOT IN ('2','3','4')
		  AND m.sender_account_id NOT IN (SELECT account_id FROM m_account WHERE role = '3')
		  AND m.chat_message_id NOT IN (SELECT target_id FROM t_misdelivery_record WHERE target_type = '1')`

// contactPendingClause は、まだ対応の記録が無い連絡帳の取り消しの条件（表を t とする）。
// 連絡帳の3つの表は、どれも職員が記録したもの（家庭から（t_contact_home）は保護者の入力で、取り消す操作が無い）
func contactPendingClause(typ, idCol string) string {
	return `t.is_deleted = 1 AND t.` + idCol + ` NOT IN (SELECT target_id FROM t_misdelivery_record WHERE target_type = '` + typ + `')`
}

// countMisdeliveryPending は「対応の記録がない取り消し」の件数（ダッシュボードの数）。一覧と同じ範囲を数える
func (a *app) countMisdeliveryPending() (int, error) {
	total := 0
	var n int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM t_chat_message m WHERE ` + retractedWithoutRecordClause).Scan(&n); err != nil {
		return 0, err
	}
	total += n
	for _, k := range contactMisdeliveryKinds {
		if err := a.db.QueryRow(`SELECT COUNT(*) FROM ` + k.table + ` t WHERE ` + contactPendingClause(k.typ, k.idCol)).Scan(&n); err != nil {
			return 0, err
		}
		total += n
	}
	return total, nil
}

// misdeliveryReadCounts は、連絡帳の取り消しの行について、取り消した時点で読んでいた家庭の数と保護者の人数を返す。
// 取り消したときに行へ残した数（cancel_read_*）を写す。空（列を足す前に取り消した行）のときは、取り消した時刻までに
// 開いた t_contact_read で数え直し、数え直せなければ 0（詳細設計書「訂正・取り消し」(4-7 (2))）。
// クラスのようすは、取り消す経路が無く、数え直す範囲も決まっていないため、空なら 0
func (a *app) misdeliveryReadCounts(typ, childID, contactDate, createdAt, cancelledAt string, fam, gua sql.NullInt64) (int, int) {
	if fam.Valid && gua.Valid {
		return int(fam.Int64), int(gua.Int64)
	}
	if typ == "3" || childID == "" {
		return 0, 0
	}
	return a.readersOfUntil([]string{childID}, contactDate, createdAt, cancelledAt)
}

// misdeliveryPendingRow は、「対応の記録がない取り消し」の1行（詳細設計書「訂正・取り消し」(4-7 (2)) の「承認待ちの一覧の1行の形」）
type misdeliveryPendingRow struct {
	// 1:チャット 2:出来事 3:クラスのようす 4:園から
	TargetType string `json:"target_type"`
	TargetID   int64  `json:"target_id"`
	// 種類が1のときだけ（target_id と同じ値）。第2.x版の画面が持っていた名前
	ChatMessageID *int64 `json:"chat_message_id"`
	// 見出し。チャットはチャンネル名、連絡帳は園児名かクラス名
	RoomName string `json:"room_name"`
	// 連絡帳のページの日付と、記録の種類（食事・排せつ・園から など）。チャットは空
	PageDate  *string `json:"page_date"`
	ItemLabel string  `json:"item_label"`
	// 送った（記録した）時刻と、取り消した（削除した）時刻
	SentAt     string  `json:"sent_at"`
	DeletedAt  *string `json:"deleted_at"`
	SenderName string  `json:"sender_name"`
	// 取り消した時点で読んでいた家庭の数と保護者の人数（システムが数える。図/画面詳細図 (4-4) 項目9）
	ReadFamilyCount   int `json:"read_family_count"`
	ReadGuardianCount int `json:"read_guardian_count"`
	// 送信者の名前を引くためのもの（応答には出さない）
	senderID int64
}

// pendingMisdeliveries は、チャットの削除と連絡帳の取り消しを含めた、まだ対応の記録が無い取り消しの一覧
func (a *app) pendingMisdeliveries() ([]misdeliveryPendingRow, error) {
	out := []misdeliveryPendingRow{}
	// チャット。削除した時刻までの既読で数える（取り消したあとに読まれた分は数えない。詳細設計書「チャット」(4-14 (7))）
	rows, err := a.db.Query(`SELECT m.chat_message_id, IFNULL(r.room_name, '―'), m.sent_at, m.deleted_at, m.sender_account_id
		FROM t_chat_message m
		LEFT JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
		WHERE ` + retractedWithoutRecordClause)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var (
			x         misdeliveryPendingRow
			id        int64
			deletedAt sql.NullString
		)
		if rows.Scan(&id, &x.RoomName, &x.SentAt, &deletedAt, &x.senderID) == nil {
			x.TargetType, x.TargetID, x.ChatMessageID = "1", id, i64(id)
			x.DeletedAt = nullStr(deletedAt)
			out = append(out, x)
		}
	}
	rows.Close()
	for i := range out {
		out[i].SenderName = a.accountName(out[i].senderID)
		until := ""
		if out[i].DeletedAt != nil {
			until = *out[i].DeletedAt
		}
		out[i].ReadFamilyCount, out[i].ReadGuardianCount = a.chatReadersOf(out[i].TargetID, until)
	}
	// 連絡帳（出来事・クラスのようす・園から）。取り消した時刻は、取り消したときに更新した updated_at（取り消した行は直せない）
	for _, k := range contactMisdeliveryKinds {
		eventType := `''`
		childCol := `t.child_id`
		if k.typ == "2" {
			eventType = `t.event_type`
		}
		if k.typ == "3" {
			childCol = `''`
		}
		crows, err := a.db.Query(`SELECT t.` + k.idCol + `, ` + childCol + `, t.class_id, t.contact_date, ` + eventType + `,
			t.recorded_at, t.created_at, t.updated_at, t.staff_id, t.cancel_read_family_count, t.cancel_read_guardian_count
			FROM ` + k.table + ` t WHERE ` + contactPendingClause(k.typ, k.idCol))
		if err != nil {
			return nil, err
		}
		// 接続を1本しか使わない DB でも止まらないよう、行を読み切って閉じてから、名前と数を引く
		type contactRow struct {
			id, classID                  int64
			childID, evType              string
			date, sentAt, createdAt      string
			cancelledAt, staffID         string
			cancelFamily, cancelGuardian sql.NullInt64
		}
		raw := []contactRow{}
		for crows.Next() {
			var c contactRow
			if crows.Scan(&c.id, &c.childID, &c.classID, &c.date, &c.evType, &c.sentAt, &c.createdAt, &c.cancelledAt, &c.staffID,
				&c.cancelFamily, &c.cancelGuardian) == nil {
				raw = append(raw, c)
			}
		}
		crows.Close()
		for _, c := range raw {
			x := misdeliveryPendingRow{TargetType: k.typ, TargetID: c.id, SentAt: c.sentAt, PageDate: s(c.date), DeletedAt: s(c.cancelledAt)}
			x.SenderName = a.staffName(c.staffID)
			if k.typ == "3" {
				x.RoomName = a.className(c.classID)
			} else {
				x.RoomName = a.childName(c.childID)
			}
			x.ItemLabel = k.label
			if k.typ == "2" {
				x.ItemLabel = contactEventLabel[c.evType]
			}
			x.ReadFamilyCount, x.ReadGuardianCount = a.misdeliveryReadCounts(k.typ, c.childID, c.date, c.createdAt, c.cancelledAt, c.cancelFamily, c.cancelGuardian)
			out = append(out, x)
		}
	}
	// 【仮置き】並びは送信の新しい順、同じ時刻はあとで送ったもの（番号の大きいもの）を先にする
	// （web/仮置き値.md「一覧の並び順」。モック（web/src/api/mock.ts の retractedWithoutRecord）も同じ並びにした。GitHub Issue #177 の 7）。
	// 種類をまたいで番号が重なるときは、種類の小さいほうを先にする
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].SentAt != out[j].SentAt {
			return out[i].SentAt > out[j].SentAt
		}
		if out[i].TargetID != out[j].TargetID {
			return out[i].TargetID > out[j].TargetID
		}
		return out[i].TargetType < out[j].TargetType
	})
	return out, nil
}

// handleRetractedWithoutRecord は、取消済みで、まだ対応を記録していないものを返す（チャットの削除と連絡帳の取り消し）。
// 「取り消した」だけで終わらせず、読んでいた家庭の数ととった対応を残させるため。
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
	out, err := a.pendingMisdeliveries()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "取消メッセージを取得できませんでした")
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// misdeliveryHeading は、記録済みの行の見出し（チャットはチャンネル名、連絡帳は園児名かクラス名）
func (a *app) misdeliveryHeading(typ string, id int64) string {
	switch typ {
	case "1":
		var n string
		if a.db.QueryRow(`SELECT IFNULL(r.room_name, '―') FROM t_chat_message m LEFT JOIN m_chat_room r ON r.chat_room_id = m.chat_room_id
			WHERE m.chat_message_id = ?`, id).Scan(&n) != nil {
			return "―"
		}
		return n
	case "3":
		var classID int64
		if a.db.QueryRow(`SELECT class_id FROM t_contact_class WHERE contact_class_id = ?`, id).Scan(&classID) != nil {
			return "―"
		}
		return a.className(classID)
	case "2", "4":
		table, idCol := "t_contact_event", "contact_event_id"
		if typ == "4" {
			table, idCol = "t_contact_facility", "contact_facility_id"
		}
		var childID string
		if a.db.QueryRow(`SELECT child_id FROM `+table+` WHERE `+idCol+` = ?`, id).Scan(&childID) != nil {
			return "―"
		}
		return a.childName(childID)
	}
	return "―"
}

// handleMisdeliveryRecords は記録済みの一覧（図/画面詳細図 (4-4) 項目11：発生日時・種類・見出し・読んでいた家庭の数・とった対応・記録者）
func (a *app) handleMisdeliveryRecords(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAdmin(w, r); !ok {
		return
	}
	rows, err := a.db.Query(`SELECT misdelivery_record_id, target_type, target_id, chat_message_id, occurred_at,
		was_read, read_family_count, response, staff_id
		FROM t_misdelivery_record ORDER BY occurred_at DESC, misdelivery_record_id DESC`)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "誤送信対応の記録を取得できませんでした")
		return
	}
	type row struct {
		MisdeliveryRecordID int64  `json:"misdelivery_record_id"`
		TargetType          string `json:"target_type"`
		TargetID            int64  `json:"target_id"`
		ChatMessageID       *int64 `json:"chat_message_id"`
		OccurredAt          string `json:"occurred_at"`
		WasRead             bool   `json:"was_read"`
		ReadFamilyCount     int    `json:"read_family_count"`
		Response            string `json:"response"`
		StaffID             string `json:"staff_id"`
		RoomName            string `json:"room_name"`
		StaffName           string `json:"staff_name"`
	}
	out := []row{}
	for rows.Next() {
		var (
			x    row
			chat sql.NullInt64
		)
		if rows.Scan(&x.MisdeliveryRecordID, &x.TargetType, &x.TargetID, &chat, &x.OccurredAt,
			&x.WasRead, &x.ReadFamilyCount, &x.Response, &x.StaffID) == nil {
			if chat.Valid {
				x.ChatMessageID = i64(chat.Int64)
			}
			out = append(out, x)
		}
	}
	rows.Close()
	for i := range out {
		out[i].RoomName = a.misdeliveryHeading(out[i].TargetType, out[i].TargetID)
		out[i].StaffName = a.staffName(out[i].StaffID)
	}
	writeJSON(w, http.StatusOK, out)
}

// misdeliveryTargetCounts は、記録する対象の取り消しの存在を確かめ、取り消した時点で読んでいた家庭の数を返す。
// 対象が無ければ ok = false。種類が1なら削除した時刻までの t_chat_read、連絡帳なら取り消したときに残した数（misdeliveryReadCounts）
func (a *app) misdeliveryTargetCounts(typ string, id int64) (families int, ok bool) {
	if typ == "1" {
		var deletedAt sql.NullString
		if a.db.QueryRow(`SELECT deleted_at FROM t_chat_message WHERE chat_message_id = ?`, id).Scan(&deletedAt) != nil {
			return 0, false
		}
		families, _ = a.chatReadersOf(id, deletedAt.String)
		return families, true
	}
	for _, k := range contactMisdeliveryKinds {
		if k.typ != typ {
			continue
		}
		childCol := `child_id`
		if typ == "3" {
			childCol = `''`
		}
		var (
			childID, date, createdAt, cancelledAt string
			fam, gua                              sql.NullInt64
		)
		if a.db.QueryRow(`SELECT `+childCol+`, contact_date, created_at, updated_at, cancel_read_family_count, cancel_read_guardian_count
			FROM `+k.table+` WHERE `+k.idCol+` = ?`, id).Scan(&childID, &date, &createdAt, &cancelledAt, &fam, &gua) != nil {
			return 0, false
		}
		families, _ = a.misdeliveryReadCounts(typ, childID, date, createdAt, cancelledAt, fam, gua)
		return families, true
	}
	return 0, false
}

// handleAddMisdeliveryRecord は誤送信への対応を記録する（管理者だけ）。
// 要求は { target_type, target_id, occurred_at, response }。chat_message_id だけが送られたときは種類 1 として読む
// （詳細設計書「訂正・取り消し」(4-7 (2))）。取り消した時点で読んでいた家庭の数と既読の有無は、システムが入れる
// （図/画面詳細図 (4-4) 項目5。記録する人が確かめて入れるものではない）ため、要求の was_read は読まない
func (a *app) handleAddMisdeliveryRecord(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		TargetType    string `json:"target_type"`
		TargetID      int64  `json:"target_id"`
		ChatMessageID int64  `json:"chat_message_id"`
		OccurredAt    string `json:"occurred_at"`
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
	typ, id := req.TargetType, req.TargetID
	if typ == "" {
		typ = "1"
		if id == 0 {
			id = req.ChatMessageID
		}
	}
	if typ != "1" && typ != "2" && typ != "3" && typ != "4" {
		writeErr(w, http.StatusBadRequest, "対象の種類が正しくありません")
		return
	}
	families, found := a.misdeliveryTargetCounts(typ, id)
	if !found {
		writeErr(w, http.StatusNotFound, "記録する取り消しが見つかりません")
		return
	}
	var chatID any
	if typ == "1" {
		chatID = id
	}
	if _, err := a.db.Exec(`INSERT INTO t_misdelivery_record
		(target_type, target_id, chat_message_id, occurred_at, was_read, read_family_count, response, staff_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		typ, id, chatID, req.OccurredAt, families > 0, families, req.Response, u.staff()); err != nil {
		writeErr(w, http.StatusInternalServerError, "記録に失敗しました")
		return
	}
	a.log(u.AccountID, fnChat, opCreate, "t_misdelivery_record", i64(id), nil, nil,
		s("誤送信への対応を記録"))
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
