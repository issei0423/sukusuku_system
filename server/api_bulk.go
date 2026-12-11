package main

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

/*
 * CSV一括登録・年度更新（管理者のみ）
 * 典拠：基本設計書.md「CSV一括登録」(4-4)・「年度更新」(4-4)
 */

var csvHeader = []string{"園児ID", "氏名", "氏名かな", "生年月日", "性別", "クラス名", "平熱"}
var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

/*
temperatureRe は、平熱として受け取る書き方。小数第1位までの数（基本設計書「入力項目の制約値」(4-9)
「体温｜30.0〜43.0℃、小数第1位まで」。平熱は体温と同じ）。

平熱が数値でない行は誤りとする（同「CSV一括登録」(4-4)）。strconv.ParseFloat は inf・infinity・nan・
1e2 のような書き方も数として受け取り、+Inf が保存されると、園児を返す API が JSON を書けずに空の本文になって
画面が真っ白になった（GitHub Issue #160）。そのため、数字と小数点だけの書き方に限る。
範囲（30.0〜43.0℃）の外は誤りとせず、確認を促す（同 4-4）。

【仮置き】整数部は3桁までとした。範囲の外でも取り込む設計のため、打ち間違い（365 など）は通して確認を促し、
それより大きな桁は書き方の誤りとして止める（web/仮置き値.md）。画面側（web/src/api/mock.ts）と同じ規則
*/
var temperatureRe = regexp.MustCompile(`^\d{1,3}(\.\d)?$`)

// childIDMaxLength は園児IDの上限（基本設計書「入力項目の制約値」(4-9)「園児ID・職員ID｜20文字以内」）
const childIDMaxLength = 20

// errCsvHeader は、見出しの並びが取込の様式と違うこと。行を読み進めると、別の列の値を園児ID や氏名として
// 取り込んでしまうため、ファイルごと断る（GitHub Issue #160）
var errCsvHeader = errors.New("見出しの並びが取込の様式と違います。1行目を「" +
	strings.Join(csvHeader, ",") + "」の順にしてください（平熱の列は省けます）")

// validBirthDate は、YYYY-MM-DD の形で、実在する日付かを返す（2025-02-30 や 2025-13-45 を通さない）。
// 生年月日は月齢算出の唯一の根拠である（基本設計書 5-3）
func validBirthDate(v string) bool {
	if !dateRe.MatchString(v) {
		return false
	}
	_, err := time.ParseInLocation("2006-01-02", v, jst)
	return err == nil
}

// checkCsvHeader は、見出しの並びが取込の様式と同じかを確かめる。平熱の列は省いてよい。BOM 付きでも読む
func checkCsvHeader(line string) error {
	cols := strings.Split(strings.TrimPrefix(line, string(rune(0xFEFF))), ",")
	if len(cols) < len(csvHeader)-1 || len(cols) > len(csvHeader) {
		return errCsvHeader
	}
	for i, c := range cols {
		if strings.TrimSpace(c) != csvHeader[i] {
			return errCsvHeader
		}
	}
	return nil
}

// CsvRow は1行ぶんの取込内容と判定
type CsvRow struct {
	Line   int      `json:"line"`
	Values []string `json:"values"`
	Error  *string  `json:"error"`
	// 取り込みは妨げないが、確かめてほしいこと。範囲の外の平熱など
	// （基本設計書「入力項目の制約値」(4-9)：範囲のしきい値は判定ではない）
	Warning *string `json:"warning"`
}

// 体温として入力しうる範囲（基本設計書「入力項目の制約値」(4-9)）
const (
	temperatureMin = 30.0
	temperatureMax = 43.0
)

// parseChildCsv は取込内容を検証する。取り込む前に全行を検証して返す。
// 見出しの並びが違うときは、行を読まずに errCsvHeader を返す
func (a *app) parseChildCsv(text string) ([]string, []CsvRow, error) {
	lines := []string{}
	for _, l := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if strings.TrimSpace(l) != "" {
			lines = append(lines, l)
		}
	}
	if len(lines) > 0 && strings.Contains(lines[0], "園児ID") {
		if err := checkCsvHeader(lines[0]); err != nil {
			return csvHeader, nil, err
		}
		lines = lines[1:]
	}

	// 同じ取込の中での重複も弾く。ファイル内で同じ園児IDが2度出ることがある
	seen := map[string]bool{}
	// 同じ氏名・生年月日の行が、このファイルの何行目に先に出たか。重ねて登録していないかを知らせる（GitHub Issue #144 の 2）
	seenPerson := map[string]int{}
	rows := make([]CsvRow, 0, len(lines))
	// 園児IDが空欄の行に振る番号の起点。使われている番号（登録済みと、このファイルに書かれたもの）のうち最大のもの
	// （基本設計書「取込項目と書式」(4-4)：園児IDは任意。空欄なら、使われている番号の次を振る）
	lastNumber := a.maxChildNumber()
	for _, line := range lines {
		if first, _, _ := strings.Cut(line, ","); childNumberOf(strings.TrimSpace(first)) > lastNumber {
			lastNumber = childNumberOf(strings.TrimSpace(first))
		}
	}

	for i, line := range lines {
		values := strings.Split(line, ",")
		for j := range values {
			values[j] = strings.TrimSpace(values[j])
		}
		// 生年月日は 2024-05-20 でも 2024/05/20 でも受ける（基本設計書「取込項目と書式」(4-4)）。以降は ISO の形にそろえて扱う
		if len(values) >= 4 && slashDateRe.MatchString(values[3]) {
			values[3] = strings.ReplaceAll(values[3], "/", "-")
		}
		if len(values) >= 6 && values[0] == "" {
			lastNumber++
			values[0] = childIDOf(lastNumber)
		}
		row := CsvRow{Line: i + 1, Values: values}

		// 誤りは1行の中でまとめて示す。1つ直すたびに次の誤りが出る作りにしない（GitHub Issue #121）
		errs := []string{}
		// 取り込みは妨げないが、確かめてほしいこと。誤りと同じく1行の中でまとめて示す
		warnings := []string{}
		personKey := ""
		if len(values) < 6 {
			errs = append(errs, "列が足りません（園児ID,氏名,氏名かな,生年月日,性別,クラス名,平熱）")
		} else {
			switch {
			case tooLong(values[0], childIDMaxLength):
				errs = append(errs, "園児IDは20文字以内で入力してください")
			case seen[values[0]]:
				errs = append(errs, "同じ園児IDがこのファイル内で重複しています")
			case a.childExists(values[0]):
				errs = append(errs, "その園児IDはすでに登録されています")
			}
			if values[1] == "" {
				errs = append(errs, "氏名が空です")
			}
			if values[2] == "" {
				errs = append(errs, "氏名かなが空です")
			} else if !isKana(values[2]) {
				errs = append(errs, "氏名かなは、ひらがなで入力してください")
			}
			if tooLong(values[1], 50) || tooLong(values[2], 50) {
				errs = append(errs, "氏名と氏名かなは、それぞれ50文字以内で入力してください")
			}
			switch {
			case !validBirthDate(values[3]):
				errs = append(errs, "生年月日の形式が正しくありません。YYYY-MM-DD の形で、実在する日付を入力してください")
			case values[3] > today():
				errs = append(errs, msgBirthFuture)
			}
			if _, ok := csvSexCode(values[4]); !ok {
				if values[4] == "" {
					errs = append(errs, msgCsvSexBlank)
				} else {
					errs = append(errs, "性別は 男・女・未回答（または 1:男 2:女 9:未回答）で入力してください")
				}
			}
			if !a.classExists(values[5]) {
				errs = append(errs, msgCsvClassNotFound)
			}
			if len(values) > 6 && values[6] != "" {
				f, e := strconv.ParseFloat(values[6], 64)
				switch {
				case !temperatureRe.MatchString(values[6]) || e != nil:
					errs = append(errs, "平熱は数値（小数第1位まで。例：36.5）で入力してください")
				case f < temperatureMin || f > temperatureMax:
					warnings = append(warnings, "平熱が想定の範囲（30.0〜43.0℃）の外です。値を確かめてください")
				}
			}

			/*
			 * 同じ氏名・生年月日の園児が登録済みか、このファイルの前の行にあれば、確認を促す。止めはしない
			 * （GitHub Issue #144 の 2。【仮置き】web/仮置き値.md「同じ氏名・生年月日の園児の知らせ」）。
			 * 園児IDは別の番号が振られるため、ID の重複では同じ子の二重登録に気づけない
			 */
			if childNameKey(values[1]) != "" && validBirthDate(values[3]) {
				personKey = childNameKey(values[1]) + "|" + values[3]
				if same, err := a.sameNameBirthChildren(values[1], values[3]); err == nil && len(same) > 0 {
					ids := make([]string, 0, len(same))
					for _, c := range same {
						ids = append(ids, c.ChildID)
					}
					warnings = append(warnings, "同じ氏名・生年月日の園児がいます（"+strings.Join(ids, "・")+
						"）。同じ子を重ねて登録していないか確かめてください")
				}
				if first, ok := seenPerson[personKey]; ok {
					warnings = append(warnings, "同じ氏名・生年月日の行がこのファイル内にあります（"+strconv.Itoa(first)+
						" 行目）。同じ子を重ねて登録していないか確かめてください")
				}
			}
		}
		if len(errs) > 0 {
			row.Error = s(strings.Join(errs, "／"))
		}
		if len(warnings) > 0 {
			row.Warning = s(strings.Join(warnings, "／"))
		}
		if row.Error == nil {
			seen[values[0]] = true
			if _, ok := seenPerson[personKey]; personKey != "" && !ok {
				seenPerson[personKey] = row.Line
			}
		}
		rows = append(rows, row)
	}
	return csvHeader, rows, nil
}

// slashDateRe は CSV の生年月日の別の書き方（2024/05/20）
var slashDateRe = regexp.MustCompile(`^\d{4}/\d{2}/\d{2}$`)

// childNumberOf は「C」に数字が続く園児IDの番号を返す。その形でなければ 0
func childNumberOf(childID string) int {
	rest, ok := strings.CutPrefix(childID, "C")
	if !ok || rest == "" || len(rest) > 9 {
		return 0
	}
	n, err := strconv.Atoi(rest)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

// childIDOf は番号から園児IDを作る（C001 の形。画面の園児情報入力の初期値と同じ）
func childIDOf(n int) string { return fmt.Sprintf("C%03d", n) }

// maxChildNumber は登録済みの園児IDの番号のうち最大のもの。無ければ 0
func (a *app) maxChildNumber() int {
	rows, err := a.db.Query(`SELECT child_id FROM m_child`)
	if err != nil {
		return 0
	}
	defer rows.Close()
	top := 0
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil && childNumberOf(id) > top {
			top = childNumberOf(id)
		}
	}
	return top
}

func (a *app) childExists(childID string) bool {
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM m_child WHERE child_id = ?`, childID).Scan(&n)
	return n > 0
}

func (a *app) classExists(className string) bool {
	var n int
	a.db.QueryRow(`SELECT COUNT(*) FROM m_class WHERE fiscal_year = ? AND class_name = ?`,
		fiscalYear, className).Scan(&n)
	return n > 0
}

func (a *app) handleParseChildCsv(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAdmin(w, r); !ok {
		return
	}
	var req struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	header, rows, err := a.parseChildCsv(req.Text)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"header": header, "rows": rows})
}

// handleImportChildCsv はエラー行があるときは1件も取り込まない。
// 中途半端に登録された状態を作らないため。
func (a *app) handleImportChildCsv(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	_, rows, err := a.parseChildCsv(req.Text)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	for _, row := range rows {
		if row.Error != nil {
			writeErr(w, http.StatusBadRequest,
				"エラー行があるため取り込めません。すべて解消してから実行してください")
			return
		}
	}
	if len(rows) == 0 {
		writeErr(w, http.StatusBadRequest, "取り込む行がありません")
		return
	}

	// 最初の予定日は、1 件ずつの登録と同じ規則で当てる（基本設計書「推奨スケジュールの作り方」(4-9)「園児を登録した日
	// （画面・CSV）を基準日とし」、dev_schedule.go）。取引の中では a.db へ問い合わせないため、規則は先に読む
	rule := a.loadScheduleRule()

	tx, err := a.db.Begin()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "取り込みに失敗しました")
		return
	}
	defer tx.Rollback()
	roomIDs := []int64{}

	for _, row := range rows {
		v := row.Values
		sexCode, _ := csvSexCode(v[4])
		var temp any
		if len(v) > 6 && v[6] != "" {
			if f, e := strconv.ParseFloat(v[6], 64); e == nil {
				temp = f
			}
		}
		if _, e := tx.Exec(`INSERT INTO m_child
			(child_id, child_name, child_name_kana, birth_date, sex, normal_temperature,
			 enrollment_status, photo_consent_level, is_deleted, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, '1', '1', 0, ?, ?)`,
			v[0], v[1], v[2], v[3], sexCode, temp, now(), now()); e != nil {
			writeErr(w, http.StatusInternalServerError, "取り込みに失敗しました")
			return
		}
		var classID int64
		if e := tx.QueryRow(`SELECT class_id FROM m_class WHERE fiscal_year = ? AND class_name = ?`,
			fiscalYear, v[5]).Scan(&classID); e == nil {
			if _, e = tx.Exec(`INSERT OR IGNORE INTO t_class_child (class_id, child_id) VALUES (?, ?)`, classID, v[0]); e != nil {
				writeErr(w, http.StatusInternalServerError, "登録できませんでした。もう一度お試しください。")
				return
			}
		}
		if first, ok := rule.next(v[3], today()); ok {
			if _, e := tx.Exec(`INSERT INTO t_development_schedule (child_id, scheduled_on, is_manual_override, created_staff_id)
				VALUES (?, ?, 0, ?)`, v[0], first, u.staff()); e != nil {
				writeErr(w, http.StatusInternalServerError, "取り込みに失敗しました")
				return
			}
		}
		roomID, e := createPersonalRoom(tx, v[0])
		if e != nil {
			writeErr(w, http.StatusInternalServerError, "登録できませんでした。もう一度お試しください。")
			return
		}
		roomIDs = append(roomIDs, roomID)
	}
	if err := tx.Commit(); err != nil {
		writeErr(w, http.StatusInternalServerError, "取り込みに失敗しました")
		return
	}
	for _, id := range roomIDs {
		a.notifyRoomMembers(id)
	}

	/*
	 * 登録した園児ごとに、対象園児つきで残す。件数だけの 1 行では、対象園児で絞り込んだときに出ず
	 * （基本設計書「操作ログ（t_operation_log）」(5-8) target_child_id「絞り込みに用いる」）、
	 * 何を登録したかも追えない（GitHub Issue #166 の 5）。登録の内容は 1 件ずつの登録と同じ項目で残す
	 */
	for _, row := range rows {
		after := append([]field{{"登録", "CSV一括登録"}}, a.childFieldsOf(row.Values[0])...)
		a.log(u.AccountID, fnChild, opCreate, "m_child", nil, s(row.Values[0]), nil, s(fieldsJSON(after)))
	}
	writeJSON(w, http.StatusOK, map[string]int{"imported": len(rows)})
}

/*
handlePreviewFiscalYearUpdate は年度更新の内容を一覧で返す。

実行は用意していない。モックアップでは、進級先の割り当てと卒園の処理を実装していないため。
処理の内容は基本設計書「年度更新」(4-4) が定めている。
*/
func (a *app) handlePreviewFiscalYearUpdate(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAdmin(w, r); !ok {
		return
	}
	rows, err := a.db.Query(`SELECT class_id, class_name FROM m_class
		WHERE fiscal_year = ? ORDER BY class_id`, fiscalYear)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "クラスを取得できませんでした")
		return
	}
	type classRow struct {
		ClassName  string   `json:"className"`
		ChildCount int      `json:"childCount"`
		StaffNames []string `json:"staffNames"`
		classID    int64
	}
	list := []classRow{}
	for rows.Next() {
		var x classRow
		if rows.Scan(&x.classID, &x.ClassName) == nil {
			x.StaffNames = []string{}
			list = append(list, x)
		}
	}
	rows.Close()

	for i := range list {
		a.db.QueryRow(`SELECT COUNT(*) FROM t_class_child WHERE class_id = ?`, list[i].classID).
			Scan(&list[i].ChildCount)

		sr, err := a.db.Query(`SELECT staff_id FROM t_class_staff WHERE class_id = ?`, list[i].classID)
		if err != nil {
			continue
		}
		ids := []string{}
		for sr.Next() {
			var id string
			if sr.Scan(&id) == nil {
				ids = append(ids, id)
			}
		}
		sr.Close()
		for _, id := range ids {
			list[i].StaffNames = append(list[i].StaffNames, a.staffName(id))
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"nextFiscalYear": fiscalYear + 1,
		"classes":        list,
		"note":           "このモックアップでは、年度更新の実行を実装していません。現在の年度の内訳だけを表示しています",
	})
}

/*
csvSexCode は CSV の性別の値を、m_child.sex の値（1:男 2:女 9:未回答）にそろえる。
「男」「女」「未回答」の文字か、1・2・9 の数字のどちらでも受ける（基本設計書「CSV一括登録」(4-4)、GitHub Issue #36・#279）。
空欄は受けない。モックは web/src/api/mock.ts の csvSexCode
*/
func csvSexCode(v string) (string, bool) {
	switch strings.TrimSpace(v) {
	case "1", "男":
		return "1", true
	case "2", "女":
		return "2", true
	case "9", "未回答":
		return "9", true
	}
	return "", false
}
