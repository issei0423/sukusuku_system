package main

import (
	"database/sql"
	"fmt"
	"log"
	"strings"
)

/*
ensureMisdeliveryTarget は、誤送信への対応の記録（t_misdelivery_record）を、対象の種類と ID を持つ形へ作り直す
（詳細設計書「変える表」(5-3)・「既存の DB の移し方」(5-4) の 10）。連絡帳の取り消しも1つの一覧に載せるため
（基本設計書「チャット」(5-6)、詳細設計書「訂正・取り消し」(4-7 (2))）。

新しい定義の目印（target_type）が無いときだけ、SQLite の「表の作り直し」の手順（rebuildTable）で作り直す。
既存の行は種類 1（チャット）として移し（target_id に chat_message_id）、read_family_count は
取り消した時刻までの既読で埋め直す（数え方は GET /api/chat/messages/{id}/readers と同じ chatReadersOf）。
何度呼んでも同じ結果になる。表が無い DB（移しの試験で一部の表だけを作ったもの）では何もしない。
新規作成の DB は schema.sql が新しい定義で作っているため、何もしない。
モックは毎回作るため、移しは要らない。
*/
func ensureMisdeliveryTarget(db *sql.DB) error {
	var ddl string
	err := db.QueryRow(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 't_misdelivery_record'`).Scan(&ddl)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return fmt.Errorf("t_misdelivery_record を確かめられません: %w", err)
	}
	if strings.Contains(ddl, "target_type") {
		return nil
	}
	if err := rebuildTable(db, rebuildMisdeliveryRecordSteps); err != nil {
		return fmt.Errorf("t_misdelivery_record を作り直せません: %w", err)
	}
	log.Print("誤送信への対応の記録に、対象の種類と読んでいた家庭の数を足しました（表を作り直して中身を移した）")
	return fillMisdeliveryReadFamilyCount(db)
}

// addContactCancelReadColumns は、連絡帳の3表（出来事・クラスのようす・園から）に、取り消した時点で読んでいた家庭の数と
// 保護者の数の列を足す（詳細設計書「変える表」(5-3)・「既存の DB の移し方」(5-4) の 11）。列が無いときだけ足す。
// 取り消していない行と、列を足す前に取り消した行は空のまま（空のときは、使うときに数え直す。misdeliveryReadCounts）
func addContactCancelReadColumns(db *sql.DB) error {
	for _, table := range []string{"t_contact_event", "t_contact_class", "t_contact_facility"} {
		for _, col := range []string{"cancel_read_family_count", "cancel_read_guardian_count"} {
			var n int
			if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, table, col).Scan(&n); err != nil {
				return fmt.Errorf("%s の列を確かめられません: %w", table, err)
			}
			if n > 0 {
				continue
			}
			if _, err := db.Exec(`ALTER TABLE ` + table + ` ADD COLUMN ` + col + ` INTEGER`); err != nil {
				return fmt.Errorf("%s に %s を足せません: %w", table, col, err)
			}
		}
	}
	return nil
}

// fillMisdeliveryReadFamilyCount は、移した行（種類 1）の read_family_count を、取り消した時刻までの既読で埋める。
// メッセージがまだ取り消されていなければ、いまの既読で数える。数えられなければ 0 のまま（既定値）
func fillMisdeliveryReadFamilyCount(db *sql.DB) error {
	rows, err := db.Query(`SELECT d.misdelivery_record_id, d.target_id, IFNULL(m.deleted_at, '')
		FROM t_misdelivery_record d LEFT JOIN t_chat_message m ON m.chat_message_id = d.target_id
		WHERE d.target_type = '1'`)
	if err != nil {
		return fmt.Errorf("移した行を読めません: %w", err)
	}
	type item struct {
		id, messageID int64
		until         string
	}
	items := []item{}
	for rows.Next() {
		var x item
		if rows.Scan(&x.id, &x.messageID, &x.until) == nil {
			items = append(items, x)
		}
	}
	rows.Close()
	a := &app{db: db}
	for _, x := range items {
		families, _ := a.chatReadersOf(x.messageID, x.until)
		if _, err := db.Exec(`UPDATE t_misdelivery_record SET read_family_count = ? WHERE misdelivery_record_id = ?`, families, x.id); err != nil {
			return fmt.Errorf("読んでいた家庭の数を埋められません: %w", err)
		}
	}
	return nil
}

// 誤送信への対応の記録（t_misdelivery_record）。種類（1:チャット 2:出来事 3:クラスのようす 4:園から）と対象を足し、
// chat_message_id の NOT NULL を外し、read_family_count を足す。定義は schema.sql と同じにする
var rebuildMisdeliveryRecordSteps = []string{
	`CREATE TABLE t_misdelivery_record_new (
	  misdelivery_record_id INTEGER PRIMARY KEY AUTOINCREMENT,
	  target_type           TEXT    NOT NULL CHECK (target_type IN ('1','2','3','4')),
	  target_id             INTEGER NOT NULL,
	  chat_message_id       INTEGER REFERENCES t_chat_message(chat_message_id),
	  occurred_at           TEXT    NOT NULL,
	  was_read              INTEGER NOT NULL,
	  read_family_count     INTEGER NOT NULL DEFAULT 0,
	  response              TEXT    NOT NULL,
	  staff_id              TEXT    NOT NULL REFERENCES m_staff(staff_id),
	  CHECK ((target_type = '1' AND chat_message_id = target_id) OR (target_type <> '1' AND chat_message_id IS NULL))
	)`,
	`INSERT INTO t_misdelivery_record_new (misdelivery_record_id, target_type, target_id, chat_message_id, occurred_at, was_read, response, staff_id)
	 SELECT misdelivery_record_id, '1', chat_message_id, chat_message_id, occurred_at, was_read, response, staff_id FROM t_misdelivery_record`,
	`DROP TABLE t_misdelivery_record`,
	`ALTER TABLE t_misdelivery_record_new RENAME TO t_misdelivery_record`,
}
