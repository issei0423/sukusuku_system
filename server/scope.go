package main

import (
	"database/sql"
	"encoding/json"
	"log"
	"strconv"
)

/*
 * 参照範囲と権限の判定
 * 典拠：基本設計書.md「権限と利用可能機能」(6-1)・「権限チェックの実装方針」(6-2)
 *      要件定義書「対象権限列の読み方」(4-2 冒頭)
 *
 * 画面側の出し分けは操作性のためであって、権限の担保ではない。担保はここで行う。
 */

// Child は園児（m_child）。
// 保護者へ返すときは forGuardian を通し、園児情報入力画面の項目を応答から落とす（下の MarshalJSON）
// 呼び名（Nickname）は保護者の応答には含めない（インタフェース一覧「Child」）。保護者へ返す visibleChildren・
// guardianContactChildren が forGuardian で空にし、omitempty で項目ごと落とす
type Child struct {
	ChildID           string   `json:"child_id"`
	ChildName         string   `json:"child_name"`
	ChildNameKana     string   `json:"child_name_kana"`
	Nickname          string   `json:"nickname,omitempty"`
	BirthDate         string   `json:"birth_date"`
	Sex               string   `json:"sex"`
	NormalTemperature *float64 `json:"normal_temperature"`
	EnrollmentStatus  string   `json:"enrollment_status"`
	PhotoConsentLevel string   `json:"photo_consent_level"`
	IsDeleted         bool     `json:"is_deleted"`
	CreatedAt         string   `json:"created_at"`
	UpdatedAt         string   `json:"updated_at"`

	// guardianView は保護者へ返す形かどうか。JSON には出さない
	guardianView bool
}

// guardianHiddenChildKeys は、保護者へ返す園児の応答から落とす項目。
// 園児情報入力画面の項目（既往歴・アレルギー・写真の利用同意・平熱）は保護者に返さない
// （図/インタフェース一覧.md「経路の一覧」(1) の GET /api/children・/api/children/{childID}・/class。
// 基本設計書「権限と利用可能機能」(6-1)「園児情報の参照｜保護者 ×」。設計の直しは PR #216 の直-30）。
// 既往歴・アレルギーは Child に載らず、別の経路（職員だけ）で返す。
// モックは web/src/api/mock.ts の childForGuardian
var guardianHiddenChildKeys = []string{"normal_temperature", "photo_consent_level"}

// forGuardian は、保護者へ返す園児の形にする。値も消しておき、JSON 以外の使い道からも漏らさない。
// 呼び名も保護者の応答に含めない（インタフェース一覧「Child」）。
// モックは web/src/api/mock.ts の childForGuardian
func (c Child) forGuardian() Child {
	c.Nickname = ""
	c.NormalTemperature = nil
	c.PhotoConsentLevel = ""
	c.guardianView = true
	return c
}

// MarshalJSON は、保護者へ返す形のときだけ guardianHiddenChildKeys を項目ごと落とす。
// 職員への応答の形は変えない（平熱が無い園児は null のまま返す）
func (c Child) MarshalJSON() ([]byte, error) {
	type plain Child // MarshalJSON を持たない型に移して、呼び返しを避ける
	b, err := json.Marshal(plain(c))
	if err != nil || !c.guardianView {
		return b, err
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	for _, k := range guardianHiddenChildKeys {
		delete(m, k)
	}
	return json.Marshal(m)
}

// 呼び名の列は空のまま足す（詳細設計書「変える表」(5-3)）ため NULL がある。IFNULL で空の文字列にそろえて読む
const childColumns = `child_id, child_name, IFNULL(child_name_kana,''), IFNULL(nickname,''), birth_date, sex,
	normal_temperature, enrollment_status, photo_consent_level, is_deleted, created_at, updated_at`

func scanChild(rows interface{ Scan(...any) error }) (Child, error) {
	var c Child
	var temp sql.NullFloat64
	err := rows.Scan(&c.ChildID, &c.ChildName, &c.ChildNameKana, &c.Nickname, &c.BirthDate, &c.Sex,
		&temp, &c.EnrollmentStatus, &c.PhotoConsentLevel, &c.IsDeleted, &c.CreatedAt, &c.UpdatedAt)
	c.NormalTemperature = nullFloat(temp)
	return c, err
}

// canSeeChild は職員・保護者がその園児を参照できるかを判定する。
//
//   - 管理者は全園児
//   - 一般（保育士）は自クラスに限る
//   - 保護者は有効な紐づけのある自児に限る
func (a *app) canSeeChild(u *SessionUser, childID string) bool {
	switch u.Role {
	case "1":
		return true
	case "2":
		if u.ClassID == nil {
			return false
		}
		var n int
		err := a.db.QueryRow(`SELECT COUNT(*) FROM t_class_child WHERE class_id = ? AND child_id = ?`,
			*u.ClassID, childID).Scan(&n)
		return err == nil && n > 0
	default:
		if u.GuardianID == nil {
			return false
		}
		var n int
		err := a.db.QueryRow(`SELECT COUNT(*) FROM t_guardian_child
			WHERE guardian_id = ? AND child_id = ? AND link_status = '1'`,
			*u.GuardianID, childID).Scan(&n)
		return err == nil && n > 0
	}
}

// isFreeStaff は、担当クラスの無い一般（保育士）。「フリー」の印を付け、全クラスを閲覧のみで見られる
// （基本設計書「権限と利用可能機能」(6-1) ※1、同「職員アカウントの発行・変更」(4-3)。GitHub Issue #279）。
// 印は列で持たず、今年度のクラスの割り当てが無いことで判定する（同「園児（m_child）ほか」(5-3)）
func (u *SessionUser) isFreeStaff() bool { return u.Role == roleGeneralStaff && u.ClassID == nil }

// canReadChild は職員・保護者が、その園児を「読める」かを判定する。canSeeChild に、フリーの職員の閲覧を足したもの。
// 書き込みの判定には使わない。書く側は canSeeChild（フリーは false）か contactAccess の Write で止める。
// フリーが読めるのは、在籍中で取り消していない園児（visibleChildren と同じ範囲）。既往歴は含めない
// （基本設計書 (6-1) ※1。案は要決定事項「クラスに属さない職員の参照範囲」(1-1)）
func (a *app) canReadChild(u *SessionUser, childID string) bool {
	if u.isFreeStaff() {
		var n int
		err := a.db.QueryRow(`SELECT COUNT(*) FROM m_child WHERE child_id = ? AND is_deleted = 0 AND enrollment_status = '1'`,
			childID).Scan(&n)
		return err == nil && n > 0
	}
	return a.canSeeChild(u, childID)
}

// canReadClass は、その職員がそのクラスを「読める」か。canUseClass に、フリーの全クラス閲覧を足したもの（書き込みには使わない）
func (a *app) canReadClass(u *SessionUser, classID int64) bool {
	if u.isFreeStaff() {
		var n int
		err := a.db.QueryRow(`SELECT COUNT(*) FROM m_class WHERE class_id = ? AND fiscal_year = ?`, classID, fiscalYear).Scan(&n)
		return err == nil && n > 0
	}
	return a.canUseClass(u, classID)
}

// visibleChildren はその利用者が参照できる在籍中の園児を、かな順で返す。
// 保護者には自児だけを、園児情報入力画面の項目を落とした形（forGuardian）で返す
func (a *app) visibleChildren(u *SessionUser) ([]Child, error) {
	base := `SELECT ` + childColumns + ` FROM m_child
	          WHERE is_deleted = 0 AND enrollment_status = '1'`
	var (
		rows *sql.Rows
		err  error
	)
	switch u.Role {
	case "1":
		rows, err = a.db.Query(base + ` ORDER BY child_name_kana`)
	case "2":
		if u.ClassID == nil {
			// フリーは全クラスを閲覧のみ。書き込みは canSeeChild・contactAccess の Write で止める
			rows, err = a.db.Query(base + ` ORDER BY child_name_kana`)
			break
		}
		rows, err = a.db.Query(base+`
			AND child_id IN (SELECT child_id FROM t_class_child WHERE class_id = ?)
			ORDER BY child_name_kana`, *u.ClassID)
	default:
		if u.GuardianID == nil {
			return []Child{}, nil
		}
		rows, err = a.db.Query(base+`
			AND child_id IN (SELECT child_id FROM t_guardian_child
			                  WHERE guardian_id = ? AND link_status = '1')
			ORDER BY child_name_kana`, *u.GuardianID)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Child{}
	for rows.Next() {
		c, err := scanChild(rows)
		if err != nil {
			return nil, err
		}
		if u.isGuardian() {
			c = c.forGuardian()
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ClassRoom はクラス（m_class）
type ClassRoom struct {
	ClassID    int64  `json:"class_id"`
	FiscalYear int    `json:"fiscal_year"`
	ClassName  string `json:"class_name"`
	// 年齢児（0:0歳児 … 5:5歳児）。午睡チェックの間隔を引く（基本設計書「クラスと紐づけ」(5-3)）
	AgeClass int `json:"age_class"`
}

// selectableClasses は職員が選べるクラス。一般は自クラスのみ（画面詳細図 3-1）。
// 保護者には自児（visibleChildren と同じ、有効な紐づけのある在籍中の園児）のクラスだけを返す。
// 保護者の画面はクラスの一覧を使わず、ほかのクラスの名前や数を保護者へ渡す理由が無いため
// （【仮置き】設計は保護者に返すクラスを決めていない。web/仮置き値.md。モックは web/src/api/mock.ts の selectableClasses）
func (a *app) selectableClasses(u *SessionUser) ([]ClassRoom, error) {
	q := `SELECT class_id, fiscal_year, class_name, age_class FROM m_class WHERE fiscal_year = ?`
	args := []any{fiscalYear}
	switch {
	case u.isGeneralStaff():
		// フリーは全クラスを閲覧のみで見られるため、全クラスを返す（書き込みは canUseClass で止める）
		if u.ClassID != nil {
			q += ` AND class_id = ?`
			args = append(args, *u.ClassID)
		}
	case u.isGuardian():
		if u.GuardianID == nil {
			return []ClassRoom{}, nil
		}
		q += ` AND class_id IN (SELECT cc.class_id FROM t_class_child cc
		         JOIN t_guardian_child gc ON gc.child_id = cc.child_id AND gc.link_status = '1'
		         JOIN m_child c ON c.child_id = cc.child_id AND c.is_deleted = 0 AND c.enrollment_status = '1'
		        WHERE gc.guardian_id = ?)`
		args = append(args, *u.GuardianID)
	}
	q += ` ORDER BY class_id`

	rows, err := a.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []ClassRoom{}
	for rows.Next() {
		var c ClassRoom
		if err := rows.Scan(&c.ClassID, &c.FiscalYear, &c.ClassName, &c.AgeClass); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// canUseClass は、その職員がそのクラスを扱えるかを返す。
// 一般（保育士）は自クラスに限る（要件定義書「対象権限列の読み方」(4-2 冒頭)）。
func (a *app) canUseClass(u *SessionUser, classID int64) bool {
	if u.isAdmin() {
		return true
	}
	return u.isGeneralStaff() && u.ClassID != nil && *u.ClassID == classID
}

/*
canUseNapClass は、その職員が、そのクラスの午睡チェックを開始・終了・記録できるか。canUseClass に、フリーの全クラスを足したもの。

担当クラスの無い一般（フリー）は、どのクラスの午睡チェックでも開始・記録（確認・ねた・おきた・対象外・異常時の記録）ができる。
担任は自クラスだけ。保存した記録を直す規則（担任と管理者）は変えない。ほかの機能（日誌・連絡帳など）には広げない
（canUseClass は変えない。GitHub Issue #437、2026-12-04 持ち主の判断）。モックは web/src/api/mock.ts の canUseNapClass
*/
func (a *app) canUseNapClass(u *SessionUser, classID int64) bool {
	return a.canUseClass(u, classID) || (u.isFreeStaff() && a.canReadClass(u, classID))
}

// canRecordNapChild は、その職員が、その園児の午睡の記録（確認・異常時の記録）を付けられるか。
// canSeeChild に、フリーの在籍中の園児を足したもの（canReadChild と同じ範囲。GitHub Issue #437）。モックは web/src/api/mock.ts の canRecordNapChild
func (a *app) canRecordNapChild(u *SessionUser, childID string) bool {
	if u.isFreeStaff() {
		return a.canReadChild(u, childID)
	}
	return a.canSeeChild(u, childID)
}

// canWriteNapSleep は、その職員が、その園児の「ねた・おきた・対象外」を書けるか。contactAccess の Write に、
// フリーの在籍中の園児を足したもの（連絡帳の書き込み contactAccess 自体は変えない。GitHub Issue #437）。
// モックは web/src/api/mock.ts の napSleepTarget
func (a *app) canWriteNapSleep(u *SessionUser, childID string) bool {
	acc := a.contactAccess(u, childID)
	return acc.Write || (u.isFreeStaff() && acc.Read)
}

// ---- 名前の解決 ----

func (a *app) childName(childID string) string {
	var n string
	if err := a.db.QueryRow(`SELECT child_name FROM m_child WHERE child_id = ?`, childID).Scan(&n); err != nil {
		return childID
	}
	return n
}

func (a *app) staffName(staffID string) string {
	if staffID == "" {
		return "―"
	}
	var n string
	if err := a.db.QueryRow(`SELECT staff_name FROM m_staff WHERE staff_id = ?`, staffID).Scan(&n); err != nil {
		return staffID
	}
	return n
}

func (a *app) className(classID int64) string {
	var n string
	if err := a.db.QueryRow(`SELECT class_name FROM m_class WHERE class_id = ?`, classID).Scan(&n); err != nil {
		return "―"
	}
	return n
}

// accountName は職員なら staff_name、保護者なら guardian_name を返す
func (a *app) accountName(accountID int64) string {
	var n sql.NullString
	a.db.QueryRow(`SELECT COALESCE(s.staff_name, g.guardian_name)
	                 FROM m_account a
	                 LEFT JOIN m_staff    s ON s.account_id = a.account_id
	                 LEFT JOIN m_guardian g ON g.account_id = a.account_id
	                WHERE a.account_id = ?`, accountID).Scan(&n)
	if n.Valid {
		return n.String
	}
	return "アカウント" + strconv.FormatInt(accountID, 10)
}

// ---- 設定マスタ ----
//
// 設定値が数値として解釈できない場合は、既定値へフォールバックしたうえで
// 警告ログを出力する。異常を黙殺しない（基本設計書 5-8）。

func (a *app) settingInt(key string, fallback int) int {
	var v string
	if err := a.db.QueryRow(`SELECT setting_value FROM m_setting WHERE setting_key = ?`, key).Scan(&v); err != nil {
		log.Printf("[設定マスタ] %s が見つかりません。既定値 %d を用います", key, fallback)
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		log.Printf("[設定マスタ] %s の値 %q を数値として解釈できません。既定値 %d を用います", key, v, fallback)
		return fallback
	}
	return n
}

// settingFloat は、小数でもよい設定（身長・体重のしきい値。設定画面は小数第1位・第2位まで受け付ける）を読む
func (a *app) settingFloat(key string, fallback float64) float64 {
	var v string
	if err := a.db.QueryRow(`SELECT setting_value FROM m_setting WHERE setting_key = ?`, key).Scan(&v); err != nil {
		log.Printf("[設定マスタ] %s が見つかりません。既定値 %v を用います", key, fallback)
		return fallback
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil {
		log.Printf("[設定マスタ] %s の値 %q を数値として解釈できません。既定値 %v を用います", key, v, fallback)
		return fallback
	}
	return n
}

func (a *app) settingText(key, fallback string) string {
	var v string
	if err := a.db.QueryRow(`SELECT setting_value FROM m_setting WHERE setting_key = ?`, key).Scan(&v); err != nil {
		return fallback
	}
	return v
}
