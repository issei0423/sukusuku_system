package main

/*
 * 設定画面（管理者）の「クラス」の区画の経路
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (6))・「クラス」(4-10 (6))、基本設計書「クラスと紐づけ」(5-3)・「職員の情報の変更」(4-3)
 *
 * - 一覧：GET /api/classes?fiscal_year=YYYY&with_staff=1（管理者だけ。担任と在籍の人数を添える）
 * - 作る・直す・担任の割り当て：POST /api/classes。今年度と来年度だけ。過年度は読むだけ（参照範囲の判定に使うため）
 * - クラスを消す操作は置かない（園児・担任・記録が結び付くため）
 * - 【要決定】1人の職員が複数クラスの担任を兼ねる扱い。決まるまで1人1クラスとして、同じ年度のほかのクラスから外して移す
 *
 * モック側は web/src/api/mock.ts の classSettingsApi。規則を変えるときは両方を直す（GitHub Issue #302）
 */

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

const (
	classNameMax           = 50
	msgClassPastYear       = "過年度のクラスは変えられません。"
	msgClassFutureYear     = "来年度より先のクラスは作れません。"
	msgClassNameRequired   = "クラス名を入力してください。"
	msgClassNameTooLong    = "クラス名は50文字以内で入力してください。"
	msgClassNameDuplicated = "同じ年度に同じ名前のクラスがあります。"
	msgClassConflict       = "ほかの管理者がクラスを変えました。読み直してから変えてください。"
	msgClassBadChoice      = "選べない値が入っています。画面を読み込み直してください。"
)

// classStaffOut は担任の1人
type classStaffOut struct {
	StaffID   string `json:"staff_id"`
	StaffName string `json:"staff_name"`
}

// classAdminOut は設定画面のクラスの一覧の1行（担任と在籍の人数を添える）
type classAdminOut struct {
	ClassID    int64           `json:"class_id"`
	FiscalYear int             `json:"fiscal_year"`
	ClassName  string          `json:"class_name"`
	AgeClass   int             `json:"age_class"`
	UpdatedAt  string          `json:"updated_at"`
	Staff      []classStaffOut `json:"staff"`
	ChildCount int             `json:"child_count"`
}

// loadClassAdmin は1クラスを読む。無いときは sql.ErrNoRows、読めなかったときはそのエラーを返す
func (a *app) loadClassAdmin(classID int64) (classAdminOut, error) {
	var c classAdminOut
	if err := a.db.QueryRow(`SELECT class_id, fiscal_year, class_name, age_class, updated_at FROM m_class WHERE class_id = ?`, classID).
		Scan(&c.ClassID, &c.FiscalYear, &c.ClassName, &c.AgeClass, &c.UpdatedAt); err != nil {
		return c, err
	}
	c.Staff = []classStaffOut{}
	rows, err := a.db.Query(`SELECT s.staff_id, s.staff_name FROM t_class_staff cs JOIN m_staff s ON s.staff_id = cs.staff_id
		WHERE cs.class_id = ? ORDER BY s.staff_id`, classID)
	if err == nil {
		for rows.Next() {
			var s classStaffOut
			if rows.Scan(&s.StaffID, &s.StaffName) == nil {
				c.Staff = append(c.Staff, s)
			}
		}
		rows.Close()
	}
	// 在籍の人数：取り消していない・在籍中の園児
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM t_class_child cc JOIN m_child ch ON ch.child_id = cc.child_id
		WHERE cc.class_id = ? AND ch.is_deleted = 0 AND ch.enrollment_status = '1'`, classID).Scan(&c.ChildCount); err != nil {
		return c, err
	}
	return c, nil
}

// handleAdminClasses は GET /api/classes?fiscal_year=YYYY&with_staff=1。管理者だけ
func (a *app) handleAdminClasses(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAdmin(w, r); !ok {
		return
	}
	year, err := strconv.Atoi(r.URL.Query().Get("fiscal_year"))
	if err != nil {
		year = fiscalYear
	}
	rows, err := a.db.Query(`SELECT class_id FROM m_class WHERE fiscal_year = ? ORDER BY class_id`, year)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "クラスを取得できませんでした")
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
	out := []classAdminOut{}
	for _, id := range ids {
		c, err := a.loadClassAdmin(id)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "クラスを取得できませんでした")
			return
		}
		out = append(out, c)
	}
	writeJSON(w, http.StatusOK, out)
}

func classLogValue(c classAdminOut) string {
	ids := make([]string, 0, len(c.Staff))
	for _, s := range c.Staff {
		ids = append(ids, s.StaffID)
	}
	return fieldsJSON([]field{{"fiscal_year", c.FiscalYear}, {"class_name", c.ClassName}, {"age_class", c.AgeClass}, {"staff_ids", ids}})
}

// handleSaveClass は POST /api/classes：作る（class_id なし）・直す（class_id と読んだ版 updated_at）・担任の割り当て（staff_ids）
func (a *app) handleSaveClass(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		ClassID    *int64    `json:"class_id"`
		FiscalYear int       `json:"fiscal_year"`
		ClassName  string    `json:"class_name"`
		AgeClass   *int      `json:"age_class"`
		StaffIDs   *[]string `json:"staff_ids"`
		UpdatedAt  string    `json:"updated_at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	var before classAdminOut
	if req.ClassID != nil {
		var err error
		before, err = a.loadClassAdmin(*req.ClassID)
		if errors.Is(err, sql.ErrNoRows) {
			writeClassConflict(w)
			return
		}
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "クラスを保存できませんでした")
			return
		}
		// 年度は変えない。直すのは、そのクラスの年度で行う
		req.FiscalYear = before.FiscalYear
	}
	switch {
	case req.FiscalYear < fiscalYear:
		writeErr(w, http.StatusBadRequest, msgClassPastYear)
		return
	case req.FiscalYear > fiscalYear+1:
		writeErr(w, http.StatusBadRequest, msgClassFutureYear)
		return
	}
	name := strings.TrimSpace(req.ClassName)
	switch {
	case name == "":
		writeErr(w, http.StatusBadRequest, msgClassNameRequired)
		return
	case tooLong(name, classNameMax):
		writeErr(w, http.StatusBadRequest, msgClassNameTooLong)
		return
	case req.AgeClass == nil || *req.AgeClass < 0 || *req.AgeClass > 5:
		writeErr(w, http.StatusBadRequest, msgClassBadChoice)
		return
	}
	var self int64
	if req.ClassID != nil {
		self = *req.ClassID
	}
	var dup int
	if err := a.db.QueryRow(`SELECT COUNT(*) FROM m_class WHERE fiscal_year = ? AND class_name = ? AND class_id <> ?`,
		req.FiscalYear, name, self).Scan(&dup); err != nil {
		writeErr(w, http.StatusInternalServerError, "クラスを保存できませんでした")
		return
	}
	if dup > 0 {
		writeErr(w, http.StatusBadRequest, msgClassNameDuplicated)
		return
	}
	// 担任は、停止していない職員だけ（設定画面の一覧に出す職員と同じ）
	staffAccounts := map[string]int64{}
	if req.StaffIDs != nil {
		for _, id := range *req.StaffIDs {
			var accountID int64
			if err := a.db.QueryRow(`SELECT s.account_id FROM m_staff s JOIN m_account ac ON ac.account_id = s.account_id
				WHERE s.staff_id = ? AND ac.status = '1' AND ac.role IN ('1','2')`, id).Scan(&accountID); err != nil {
				writeErr(w, http.StatusBadRequest, msgClassBadChoice)
				return
			}
			staffAccounts[id] = accountID
		}
	}
	if req.ClassID != nil && before.UpdatedAt != req.UpdatedAt {
		writeClassConflict(w)
		return
	}

	tx, err := a.db.Begin()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "クラスを保存できませんでした")
		return
	}
	defer tx.Rollback()
	classID := self
	if req.ClassID == nil {
		res, err := tx.Exec(`INSERT INTO m_class (fiscal_year, class_name, age_class, updated_at) VALUES (?, ?, ?, ?)`,
			req.FiscalYear, name, *req.AgeClass, now())
		if err != nil {
			writeClassSaveErr(w, err)
			return
		}
		classID, _ = res.LastInsertId()
	} else {
		res, err := tx.Exec(`UPDATE m_class SET class_name = ?, age_class = ?, updated_at = ? WHERE class_id = ? AND updated_at = ?`,
			name, *req.AgeClass, nextVersion(before.UpdatedAt), classID, before.UpdatedAt)
		if err != nil {
			writeClassSaveErr(w, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			writeClassConflict(w)
			return
		}
	}
	if req.StaffIDs != nil {
		// 付け替えで参加を合わせ直す職員：前の担任と新しい担任
		affected := map[int64]bool{}
		for _, s := range before.Staff {
			var accountID int64
			if tx.QueryRow(`SELECT account_id FROM m_staff WHERE staff_id = ?`, s.StaffID).Scan(&accountID) == nil {
				affected[accountID] = true
			}
		}
		if _, err := tx.Exec(`DELETE FROM t_class_staff WHERE class_id = ?`, classID); err != nil {
			writeErr(w, http.StatusInternalServerError, "担任を割り当てられませんでした")
			return
		}
		// 担任を外されるクラス（移し元）。外すと内容が変わるので、版を進める
		moved := map[int64]bool{}
		for _, id := range *req.StaffIDs {
			// 1人1クラス（【要決定】が決まるまで）：同じ年度のほかのクラスの担任から外して移す
			from, err := tx.Query(`SELECT cs.class_id FROM t_class_staff cs JOIN m_class c ON c.class_id = cs.class_id
				WHERE cs.staff_id = ? AND c.fiscal_year = ? AND c.class_id <> ?`, id, req.FiscalYear, classID)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, "担任を割り当てられませんでした")
				return
			}
			for from.Next() {
				var fromID int64
				if from.Scan(&fromID) == nil {
					moved[fromID] = true
				}
			}
			from.Close()
			if _, err := tx.Exec(`DELETE FROM t_class_staff WHERE staff_id = ?
				AND class_id IN (SELECT class_id FROM m_class WHERE fiscal_year = ? AND class_id <> ?)`,
				id, req.FiscalYear, classID); err != nil {
				writeErr(w, http.StatusInternalServerError, "担任を割り当てられませんでした")
				return
			}
			if _, err := tx.Exec(`INSERT OR IGNORE INTO t_class_staff (class_id, staff_id) VALUES (?, ?)`, classID, id); err != nil {
				writeErr(w, http.StatusInternalServerError, "担任を割り当てられませんでした")
				return
			}
			affected[staffAccounts[id]] = true
		}
		for fromID := range moved {
			var v string
			if err := tx.QueryRow(`SELECT updated_at FROM m_class WHERE class_id = ?`, fromID).Scan(&v); err != nil {
				writeErr(w, http.StatusInternalServerError, "担任を割り当てられませんでした")
				return
			}
			if _, err := tx.Exec(`UPDATE m_class SET updated_at = ? WHERE class_id = ?`, nextVersion(v), fromID); err != nil {
				writeErr(w, http.StatusInternalServerError, "担任を割り当てられませんでした")
				return
			}
		}
		// 個人チャットとクラスグループの職員の参加を合わせ直す（基本設計書「職員の情報の変更」(4-3)）。
		// 参加の判定は今年度の割り当てで行うため、来年度の割り当てでは変わらない
		for accountID := range affected {
			if _, err := syncStaffChatRooms(tx, accountID); err != nil {
				writeErr(w, http.StatusInternalServerError, "チャットの参加者を変えられませんでした")
				return
			}
		}
	}
	if err := tx.Commit(); err != nil {
		writeErr(w, http.StatusInternalServerError, "クラスを保存できませんでした")
		return
	}
	after, err := a.loadClassAdmin(classID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "クラスを読み込めませんでした")
		return
	}
	if req.ClassID == nil {
		a.log(u.AccountID, fnSetting, opCreate, "m_class", i64(classID), nil, nil, s(classLogValue(after)))
	} else {
		a.log(u.AccountID, fnSetting, opUpdate, "m_class", i64(classID), nil, s(classLogValue(before)), s(classLogValue(after)))
	}
	writeJSON(w, http.StatusOK, after)
}

// writeClassSaveErr は、クラスの作る・直すの書き込みが失敗したときの応答。
// 年度と名前の一意の制約（UNIQUE (fiscal_year, class_name)）に当たったときは、重複の検査と同じ文言・同じ状態コードにそろえる
func writeClassSaveErr(w http.ResponseWriter, err error) {
	if strings.Contains(err.Error(), "UNIQUE constraint failed") {
		writeErr(w, http.StatusBadRequest, msgClassNameDuplicated)
		return
	}
	writeErr(w, http.StatusInternalServerError, "クラスを保存できませんでした")
}

// writeClassConflict は、ほかの管理者が先に変えていたときの 409（詳細設計書「クラス」(4-10 (6))）
func writeClassConflict(w http.ResponseWriter) {
	writeJSON(w, http.StatusConflict, apiError{Message: msgClassConflict, Kind: kindVersionConflict})
}
