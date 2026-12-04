package main

/*
 * 設定画面（管理者）の「定型文・雛形」の区画の経路
 * 典拠：詳細設計書「設定画面（管理者）」(2-14 (3))・「定型文」(4-10 (4))・「日誌の雛形」(4-10 (5))、決めたこと D-43
 *
 * どれも管理者だけ。足す・直すは入力のダイアログの「保存する」が確かめを兼ね、消すときだけ画面が確かめる。
 * 直すときは読んだ版（updated_at）を送らせ、ほかの管理者が先に変えていたら 409 にする。
 * 消すのは論理削除。取り消した定型文・雛形は候補・呼び出しの一覧（GET /api/phrases・GET /api/diaries/templates）に返さない。
 * すでに本文に入れた文は変わらない。
 *
 * モック側は web/src/api/mock.ts の phraseSettingsApi。規則を変えるときは両方を直す。
 */

import (
	"database/sql"
	"net/http"
	"strings"
)

const (
	phraseBodyMax       = 100
	templateNameMax     = 50
	templateBodyMax     = 2000
	msgPhraseRequired   = "定型文を入力してください。"
	msgPhraseTooLong    = "定型文は100文字以内で入力してください。"
	msgPhraseConflict   = "ほかの管理者が定型文を変えました。読み直してから変えてください。"
	msgTemplateName     = "雛形名を入力してください。"
	msgTemplateNameLong = "雛形名は50文字以内で入力してください。"
	msgTemplateBody     = "本文を入力してください"
	msgTemplateBodyLong = "本文は2,000文字以内で入力してください"
	msgTemplateConflict = "ほかの管理者が雛形を変えました。読み直してから変えてください。"
)

func validPhraseScope(v string) bool { return v == "1" || v == "2" || v == "3" || v == "4" }

func writeConflict(w http.ResponseWriter, message string) {
	writeJSON(w, http.StatusConflict, apiError{Message: message, Kind: kindVersionConflict})
}

// phraseRow は、版を添えた定型文（設定画面で直すときに、読んだ版を送り返すため）
type phraseRow struct {
	phraseOut
	UpdatedAt string `json:"updated_at"`
}

func (a *app) loadPhrase(id int64) (phraseRow, bool) {
	var p phraseRow
	err := a.db.QueryRow(`SELECT phrase_id, phrase_scope, body, display_order, updated_at FROM m_phrase
		WHERE phrase_id = ? AND is_deleted = 0`, id).
		Scan(&p.PhraseID, &p.PhraseScope, &p.Body, &p.DisplayOrder, &p.UpdatedAt)
	return p, err == nil
}

func (a *app) phrasesOf(scope string) []phraseRow { return phraseRowsIn(a.db, scope) }

// phraseRowsIn は、その使う場所の取り消していない定型文を並びの順に返す。取引の中からも読めるよう、問い合わせ先を受け取る
func phraseRowsIn(q dbtx, scope string) []phraseRow {
	out := []phraseRow{}
	rows, err := q.Query(`SELECT phrase_id, phrase_scope, body, display_order, updated_at FROM m_phrase
		WHERE phrase_scope = ? AND is_deleted = 0 ORDER BY display_order, phrase_id`, scope)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var p phraseRow
		if rows.Scan(&p.PhraseID, &p.PhraseScope, &p.Body, &p.DisplayOrder, &p.UpdatedAt) == nil {
			out = append(out, p)
		}
	}
	return out
}

func phraseLogValue(p phraseRow) string {
	return fieldsJSON([]field{{"phrase_scope", p.PhraseScope}, {"body", p.Body}, {"display_order", p.DisplayOrder}})
}

// POST /api/phrases：足す（phrase_id なし）・直す（phrase_id と読んだ版 updated_at）
func (a *app) handleSavePhrase(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		PhraseID    *int64 `json:"phrase_id"`
		PhraseScope string `json:"phrase_scope"`
		Body        string `json:"body"`
		UpdatedAt   string `json:"updated_at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !validPhraseScope(req.PhraseScope) {
		writeErr(w, http.StatusBadRequest, msgBadRequest)
		return
	}
	// 前後の空白を除いて1〜100文字（詳細設計書「定型文」(4-10 (4))）
	body := strings.TrimSpace(req.Body)
	switch {
	case body == "":
		writeErr(w, http.StatusBadRequest, msgPhraseRequired)
		return
	case tooLong(body, phraseBodyMax):
		writeErr(w, http.StatusBadRequest, msgPhraseTooLong)
		return
	}
	at := now()
	if req.PhraseID == nil {
		// その使う場所の末尾（display_order の最大＋1）に入る
		var maxOrder sql.NullInt64
		a.db.QueryRow(`SELECT MAX(display_order) FROM m_phrase WHERE phrase_scope = ?`, req.PhraseScope).Scan(&maxOrder)
		res, err := a.db.Exec(`INSERT INTO m_phrase (phrase_scope, body, display_order, is_deleted, updated_staff_id, created_at, updated_at)
			VALUES (?, ?, ?, 0, ?, ?, ?)`, req.PhraseScope, body, maxOrder.Int64+1, u.staff(), at, at)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "定型文を保存できませんでした")
			return
		}
		id, _ := res.LastInsertId()
		p, _ := a.loadPhrase(id)
		a.log(u.AccountID, fnSetting, opCreate, "m_phrase", i64(id), nil, nil, s(phraseLogValue(p)))
		writeJSON(w, http.StatusOK, p)
		return
	}
	before, found := a.loadPhrase(*req.PhraseID)
	// 行が無い・取り消した・使う場所が違う・版が違うときは、ほかの管理者が変えたものとして読み直させる
	if !found || before.PhraseScope != req.PhraseScope || before.UpdatedAt != req.UpdatedAt {
		writeConflict(w, msgPhraseConflict)
		return
	}
	res, err := a.db.Exec(`UPDATE m_phrase SET body = ?, updated_staff_id = ?, updated_at = ?
		WHERE phrase_id = ? AND is_deleted = 0 AND updated_at = ?`,
		body, u.staff(), nextVersion(before.UpdatedAt), before.PhraseID, before.UpdatedAt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "定型文を保存できませんでした")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeConflict(w, msgPhraseConflict)
		return
	}
	after, _ := a.loadPhrase(before.PhraseID)
	a.log(u.AccountID, fnSetting, opUpdate, "m_phrase", i64(before.PhraseID), nil, s(phraseLogValue(before)), s(phraseLogValue(after)))
	writeJSON(w, http.StatusOK, after)
}

// POST /api/phrases/order：その使う場所の定型文の並びを、送った ID の順にする
//
// 並べ替えは読んだ版（updated_at）を送らせない。比べるのは「取り消していない定型文の ID の集まり」で、
// 足した・消したが挟まっていたら 409 にする。ほかの管理者が文だけを直していた場合は、並びと文は別の列で
// 互いを壊さないので、409 にせず並びだけを変える（直す・消すの経路とは、ここだけ規則が違う）。
// いまの一覧を読むところから書くところまでを1つの取引にし、書けなかった行があれば 409 にして何も変えない。
func (a *app) handleOrderPhrases(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		PhraseScope string  `json:"phrase_scope"`
		PhraseIDs   []int64 `json:"phrase_ids"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !validPhraseScope(req.PhraseScope) {
		writeErr(w, http.StatusBadRequest, msgBadRequest)
		return
	}
	tx, err := a.db.Begin()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "並びを保存できませんでした")
		return
	}
	defer tx.Rollback()
	current := phraseRowsIn(tx, req.PhraseScope)
	// 取り消していない定型文の ID を過不足なく並べたものか（違えば、ほかの管理者が変えたものとして読み直させる）
	if len(current) != len(req.PhraseIDs) {
		writeConflict(w, msgPhraseConflict)
		return
	}
	known := map[int64]bool{}
	beforeIDs := make([]int64, 0, len(current))
	for _, p := range current {
		known[p.PhraseID] = true
		beforeIDs = append(beforeIDs, p.PhraseID)
	}
	seen := map[int64]bool{}
	for _, id := range req.PhraseIDs {
		if !known[id] || seen[id] {
			writeConflict(w, msgPhraseConflict)
			return
		}
		seen[id] = true
	}
	versions := map[int64]string{}
	for _, p := range current {
		versions[p.PhraseID] = p.UpdatedAt
	}
	for i, id := range req.PhraseIDs {
		res, err := tx.Exec(`UPDATE m_phrase SET display_order = ?, updated_staff_id = ?, updated_at = ?
			WHERE phrase_id = ? AND is_deleted = 0`, i+1, u.staff(), nextVersion(versions[id]), id)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "並びを保存できませんでした")
			return
		}
		// 書けた行が無いのは、そのあいだに消されたとき。取引ごと取りやめて読み直させる
		if n, _ := res.RowsAffected(); n == 0 {
			writeConflict(w, msgPhraseConflict)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeErr(w, http.StatusInternalServerError, "並びを保存できませんでした")
		return
	}
	a.log(u.AccountID, fnSetting, opUpdate, "m_phrase", nil, nil,
		s(fieldsJSON([]field{{"phrase_scope", req.PhraseScope}, {"phrase_ids", beforeIDs}})),
		s(fieldsJSON([]field{{"phrase_scope", req.PhraseScope}, {"phrase_ids", req.PhraseIDs}})))
	writeJSON(w, http.StatusOK, a.phrasesOf(req.PhraseScope))
}

// DELETE /api/phrases/{id}：論理削除
func (a *app) handleDeletePhrase(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, msgBadRequest)
		return
	}
	before, found := a.loadPhrase(id)
	if !found {
		writeConflict(w, msgPhraseConflict)
		return
	}
	res, err := a.db.Exec(`UPDATE m_phrase SET is_deleted = 1, updated_staff_id = ?, updated_at = ?
		WHERE phrase_id = ? AND is_deleted = 0`, u.staff(), nextVersion(before.UpdatedAt), id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "定型文を消せませんでした")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeConflict(w, msgPhraseConflict)
		return
	}
	a.log(u.AccountID, fnSetting, opDelete, "m_phrase", i64(id), nil, s(phraseLogValue(before)), nil)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *app) loadDiaryTemplate(id int64) (DiaryTemplate, bool) {
	var t DiaryTemplate
	err := a.db.QueryRow(`SELECT diary_template_id, record_type, template_name, body, is_deleted, updated_at
		FROM m_diary_template WHERE diary_template_id = ? AND is_deleted = 0`, id).
		Scan(&t.DiaryTemplateID, &t.RecordType, &t.TemplateName, &t.Body, &t.IsDeleted, &t.UpdatedAt)
	return t, err == nil
}

func templateLogValue(t DiaryTemplate) string {
	return fieldsJSON([]field{{"record_type", t.RecordType}, {"template_name", t.TemplateName}, {"body", t.Body}})
}

// POST /api/diaries/templates：雛形を足す（diary_template_id なし）・直す（diary_template_id と読んだ版 updated_at）
func (a *app) handleSaveDiaryTemplate(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		DiaryTemplateID *int64 `json:"diary_template_id"`
		RecordType      string `json:"record_type"`
		TemplateName    string `json:"template_name"`
		Body            string `json:"body"`
		UpdatedAt       string `json:"updated_at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !validPhraseScope(req.RecordType) { // 記録種別も 1〜4
		writeErr(w, http.StatusBadRequest, msgBadRequest)
		return
	}
	name := strings.TrimSpace(req.TemplateName)
	switch {
	case name == "":
		writeErr(w, http.StatusBadRequest, msgTemplateName)
		return
	case tooLong(name, templateNameMax):
		writeErr(w, http.StatusBadRequest, msgTemplateNameLong)
		return
	case strings.TrimSpace(req.Body) == "":
		writeErr(w, http.StatusBadRequest, msgTemplateBody)
		return
	case tooLong(req.Body, templateBodyMax):
		writeErr(w, http.StatusBadRequest, msgTemplateBodyLong)
		return
	}
	if req.DiaryTemplateID == nil {
		res, err := a.db.Exec(`INSERT INTO m_diary_template (record_type, template_name, body, is_deleted, updated_at)
			VALUES (?, ?, ?, 0, ?)`, req.RecordType, name, req.Body, now())
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "雛形を保存できませんでした")
			return
		}
		id, _ := res.LastInsertId()
		t, _ := a.loadDiaryTemplate(id)
		a.log(u.AccountID, fnSetting, opCreate, "m_diary_template", i64(id), nil, nil, s(templateLogValue(t)))
		writeJSON(w, http.StatusOK, t)
		return
	}
	before, found := a.loadDiaryTemplate(*req.DiaryTemplateID)
	if !found || before.UpdatedAt != req.UpdatedAt {
		writeConflict(w, msgTemplateConflict)
		return
	}
	res, err := a.db.Exec(`UPDATE m_diary_template SET record_type = ?, template_name = ?, body = ?, updated_at = ?
		WHERE diary_template_id = ? AND is_deleted = 0 AND updated_at = ?`,
		req.RecordType, name, req.Body, nextVersion(before.UpdatedAt), before.DiaryTemplateID, before.UpdatedAt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "雛形を保存できませんでした")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeConflict(w, msgTemplateConflict)
		return
	}
	after, _ := a.loadDiaryTemplate(before.DiaryTemplateID)
	a.log(u.AccountID, fnSetting, opUpdate, "m_diary_template", i64(before.DiaryTemplateID), nil,
		s(templateLogValue(before)), s(templateLogValue(after)))
	writeJSON(w, http.StatusOK, after)
}

// DELETE /api/diaries/templates/{id}：論理削除。これまでの日誌は変わらない
func (a *app) handleDeleteDiaryTemplate(w http.ResponseWriter, r *http.Request) {
	u, ok := a.requireAdmin(w, r)
	if !ok {
		return
	}
	id, valid := pathInt64(r, "id")
	if !valid {
		writeErr(w, http.StatusBadRequest, msgBadRequest)
		return
	}
	before, found := a.loadDiaryTemplate(id)
	if !found {
		writeConflict(w, msgTemplateConflict)
		return
	}
	res, err := a.db.Exec(`UPDATE m_diary_template SET is_deleted = 1, updated_at = ?
		WHERE diary_template_id = ? AND is_deleted = 0`, nextVersion(before.UpdatedAt), id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "雛形を消せませんでした")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeConflict(w, msgTemplateConflict)
		return
	}
	a.log(u.AccountID, fnSetting, opDelete, "m_diary_template", i64(id), nil, s(templateLogValue(before)), nil)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// handleDiaryDeleteRoute は DELETE /api/diaries/{a}/{b} を振り分ける。
// templates/{id} は雛形を消す、{id}/lock は日誌の編集ロックを外す。どちらでもなければ、登録の無い経路と同じ 404（main.go の serveWeb と同じ文言）
func (a *app) handleDiaryDeleteRoute(w http.ResponseWriter, r *http.Request) {
	first, second := r.PathValue("a"), r.PathValue("b")
	switch {
	case first == "templates":
		r.SetPathValue("id", second)
		a.handleDeleteDiaryTemplate(w, r)
	case second == "lock":
		r.SetPathValue("id", first)
		a.handleReleaseLock(w, r)
	default:
		writeErr(w, http.StatusNotFound, "そのエンドポイントはありません")
	}
}
