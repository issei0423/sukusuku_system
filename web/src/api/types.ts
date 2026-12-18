/*
 * 型定義
 * 典拠：基本設計書.md「データベース設計」(5)
 *
 * 物理名・区分値は同章の定義に合わせる。設計側で言い換えない。
 * 区分値は CHAR(1) の数字コードだが、TypeScript 側では文字列リテラル型で表現する。
 */

/* ---- 区分値（基本設計書 5章の各表の備考） ---- */

/** ロール 1:管理者 2:一般 3:保護者（m_account.role） */
export type Role = '1' | '2' | '3';
/** アカウント状態 1:有効 2:停止（m_account.status） */
export type AccountStatus = '1' | '2';
/** 招待コード状態 1:未使用 2:使用済 3:失効（t_invitation_code.status） */
export type InvitationStatus = '1' | '2' | '3';
/** 規約種別 1:利用規約 2:プライバシーポリシー（m_terms.document_type） */
export type TermsDocumentType = '1' | '2';
/** 性別 1:男 2:女 9:未回答（m_child.sex） */
export type Sex = '1' | '2' | '9';
/** 在籍状態 1:在籍 2:退園 3:卒園（m_child.enrollment_status） */
export type EnrollmentStatus = '1' | '2' | '3';
/** 写真の利用同意 1:園内記録 2:自児保護者へ共有 3:他保護者にも見える場（m_child.photo_consent_level） */
export type PhotoConsentLevel = '1' | '2' | '3';
/** 記録種別 1:個人日誌 2:クラス日誌 3:週案月案 4:ヒヤリハット（t_diary.record_type） */
export type DiaryRecordType = '1' | '2' | '3' | '4';
/** 日誌の状態 1:下書き 2:申請中 3:承認済み 4:差し戻し（t_diary.status） */
export type DiaryStatus = '1' | '2' | '3' | '4';
/** 紐づけ状態 1:有効 2:終了 3:猶予中（t_guardian_child.link_status） */
export type LinkStatus = '1' | '2' | '3';
/** チャットルーム種別 1:園 2:クラスグループ 3:目的別グループ 4:個人 5:職員（m_chat_room.room_type） */
export type ChatRoomType = '1' | '2' | '3' | '4' | '5';
/**
 * メッセージの出所 1:手入力 2:日誌の共有 3:発達身体測定の共有 4:配布物の掲載（t_chat_message.source_type）。
 * 2・3 は以前の版の知らせで、日誌を園内の記録にしたときに取り消し済みにした（詳細設計書「変える表」(5-3)）。いまは作らない
 */
export type MessageSourceType = '1' | '2' | '3' | '4';
/** 体位 1:仰向け 2:うつ伏せ 3:左向き 4:右向き（t_nap_record.body_position） */
export type BodyPosition = '1' | '2' | '3' | '4';
/** 呼吸 1:あり 2:確認できず（t_nap_record.breathing） */
export type Breathing = '1' | '2';
/** 顔色 1:通常 2:蒼白 3:紅潮 4:その他（t_nap_record.complexion） */
export type Complexion = '1' | '2' | '3' | '4';
/** 発達チェックの状態 1:下書き 2:確定（t_development_check.status） */
export type DevelopmentCheckStatus = '1' | '2';
/** 発達チェックの結果 1:確認できた 2:一部 3:未確認（t_development_result.result） */
export type DevelopmentResult = '1' | '2' | '3';
/** 身体測定の連携状態 0:対象外 1:未連携 2:連携済（t_physical_record.share_status） */
export type ShareStatus = '0' | '1' | '2';
/** 測定種別 1:身長 2:体重（m_growth_standard.measure_type） */
export type MeasureType = '1' | '2';
/** 機能種別 1:日誌 2:チャット 3:午睡 4:発達 5:身体測定 6:園児 7:アカウント 8:連絡帳 9:設定（t_operation_log.function_type。詳細設計書「変える表」(5-3)） */
export type FunctionType = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
/** 操作区分 1:作成 2:変更 3:承認 4:削除 5:出力 6:AI の下書き（t_operation_log.operation_type。詳細設計書「変える表」(5-3)） */
export type OperationType = '1' | '2' | '3' | '4' | '5' | '6';

/* ---- アカウント・権限（基本設計書 5-2） ---- */

/** アカウント（m_account） */
export interface Account {
  account_id: number;
  email: string;
  /** モックのため平文で保持する。本実装ではハッシュ化して保存し、平文は保持しない（5-2） */
  password_hash: string;
  role: Role;
  status: AccountStatus;
  is_temp_password: boolean;
  temp_password_expires_at: string | null;
  failed_login_count: number;
  locked_until: string | null;
  terms_version: string | null;
  terms_agreed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 職員（m_staff） */
export interface Staff {
  staff_id: string;
  account_id: number;
  staff_name: string;
  created_at: string;
  updated_at: string;
}

/** 保護者（m_guardian） */
export interface Guardian {
  guardian_id: string;
  account_id: number;
  guardian_name: string;
  /**
   * 電話番号（優先）。園から電話をかけるときに最初にかける緊急連絡先。空を許す（移しで空の行が残る間は NOT NULL にしない。
   * 必須は新規登録と連絡先の変更の検査で守る。基本設計書「保護者（m_guardian）」(5-3)）
   */
  phone_number1: string | null;
  /** 電話番号（予備）。勤務先など。1がつながらないときにかける */
  phone_number2: string | null;
  created_at: string;
  updated_at: string;
}

/** 招待コード（t_invitation_code） */
export interface InvitationCode {
  invitation_code_id: number;
  code: string;
  child_id: string;
  expires_on: string;
  status: InvitationStatus;
  used_account_id: number | null;
  used_at: string | null;
  issued_staff_id: string;
  created_at: string;
}

/** 利用規約（m_terms） */
/**
 * 同意履歴（t_terms_agreement）。追記のみ
 * アカウントの terms_version は「再同意が必要か」を判定する現在値であり、履歴とは役割が違う（5-2）
 */
export interface TermsAgreement {
  terms_agreement_id: number;
  account_id: number;
  terms_id: number;
  agreed_at: string;
}

export interface Terms {
  terms_id: number;
  terms_version: string;
  document_type: TermsDocumentType;
  body: string;
  published_on: string;
  /** 外部の AI へ送ることを書いた版か（詳細設計書「使える条件」(8-3) の④）。サーバの GET /api/terms は返さない（モックの判定に使う） */
  covers_external_ai?: boolean;
}

/**
 * GET /api/terms の応答。利用規約（従来の項目）に、同じ版の2つの文書（利用規約・プライバシーポリシー）を documents として添える
 * （インタフェース一覧「経路の一覧」(1)。新規登録の画面が両方を出す。プライバシーポリシーがまだ入っていない版は利用規約だけ）
 */
export interface CurrentTerms {
  terms_version: string;
  body: string;
  published_on: string;
  documents: { document_type: TermsDocumentType; terms_version: string; body: string; published_on: string }[];
}

/* ---- 園児・クラス（基本設計書 5-3） ---- */

/** 園児（m_child） */
export interface Child {
  child_id: string;
  child_name: string;
  child_name_kana: string;
  /** 呼び名。職員の応答だけに入る（保護者の応答には含めない。インタフェース一覧「Child」） */
  nickname?: string;
  /** 月齢算出の唯一の根拠。未来日不可（5-3） */
  birth_date: string;
  sex: Sex;
  normal_temperature: number | null;
  enrollment_status: EnrollmentStatus;
  photo_consent_level: PhotoConsentLevel;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

/** クラス（m_class）。年度ごとに別レコードとする（5-3） */
export interface ClassRoom {
  class_id: number;
  fiscal_year: number;
  class_name: string;
  /** 年齢児（0:0歳児 … 5:5歳児）。午睡チェックの間隔を引く（基本設計書「クラスと紐づけ」(5-3)） */
  age_class: number;
  /** 版。設定画面で直すときに送り返す（詳細設計書「クラス」(4-10 (6))）。無ければ '2026-04-01T09:00:00'（server/schema.sql の既定値） */
  updated_at?: string;
}

/** 設定画面のクラスの一覧の1行。担任と在籍の人数を添える（GET /api/classes?with_staff=1。詳細設計書「クラス」(4-10 (6))） */
export interface ClassAdminRow {
  class_id: number;
  fiscal_year: number;
  class_name: string;
  age_class: number;
  updated_at: string;
  staff: { staff_id: string; staff_name: string }[];
  child_count: number;
}

/** クラスを作る・直す・担任を割り当てる（POST /api/classes） */
export interface ClassSaveInput {
  class_id?: number;
  fiscal_year: number;
  class_name: string;
  age_class: number;
  staff_ids?: string[];
  updated_at?: string;
}

/** 園児のクラス在籍（t_class_child） */
export interface ClassChild { class_id: number; child_id: string; }

/** 担任の割り当て（t_class_staff） */
export interface ClassStaff { class_id: number; staff_id: string; }

/** 園児と保護者の紐づけ（t_guardian_child）。紐づけ単位で終了させる（5-3） */
export interface GuardianChild {
  guardian_id: string;
  child_id: string;
  relationship: string;
  link_status: LinkStatus;
  linked_at: string;
  ended_at: string | null;
  /** 猶予中（3）の終わりの日（詳細設計書「変える表」(5-3)） */
  grace_ends_on?: string | null;
  /** 保護者が「AI の下書きを使わない」を選んだ（詳細設計書「使える条件」(8-3) の④。無ければ偽） */
  ai_opt_out?: boolean;
  /**
   * 連絡順（緊急時にかける順。管理者が紐づけごとに決める。基本設計書「保護者と園児の紐づけ（t_guardian_child）」(5-3)）。
   * 無ければ 1（server/schema.sql の既定）。お子さまの追加で、その園児のいまの最大＋1 を入れる（詳細設計書「お子さまの追加」(4-15 (1))）
   */
  contact_order?: number;
}

/** アレルギー（m_allergy）。1園児に複数登録できる（5-3） */
export interface Allergy {
  allergy_id: number;
  child_id: string;
  target_food: string;
  symptom: string;
  response: string;
}

/** 既往歴（m_medical_history）。要配慮個人情報（5-3） */
export interface MedicalHistory {
  medical_history_id: number;
  child_id: string;
  content: string;
}

/* ---- 日誌（基本設計書 5-4） ---- */

/** 日誌（t_diary）。記録種別でテーブルを分けない（5-4） */
export interface Diary {
  diary_id: number;
  record_type: DiaryRecordType;
  child_id: string | null;
  class_id: number | null;
  diary_date: string;
  body: string;
  status: DiaryStatus;
  created_staff_id: string;
  approved_staff_id: string | null;
  approved_at: string | null;
  /**
   * 申請した職員と日時。取り下げると空になる（詳細設計書「日誌の状態」(3-6)）。
   * 「自分が申請した日誌は承認できない」と「取り下げは申請した本人だけ」は、この値で判定する
   */
  applied_staff_id: string | null;
  applied_at: string | null;
  /** 起票元。ヒヤリハットのみ。異常時の記録と相互に参照する（5-4） */
  nap_abnormal_id: number | null;
  /** 差し戻す理由。差し戻しは理由の入力を必須とする（画面詳細図 3-3） */
  returned_reason: string | null;
  /**
   * 保護者へ共有する。個人日誌だけ。保育士が申請するときに選び、管理者が承認すると、その園児の保護者が読める
   * （2026-10-29 に持ち主が決めた。server/api_diary_share.go）。無ければ共有しない
   */
  share_to_guardian?: boolean;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
  /*
   * ヒヤリハットだけが持つ列（発生日時・場所・保護者へ伝えたこと）。ほかの種別では空
   * （基本設計書「日誌（t_diary）」(5-5)、詳細設計書「日誌の画面（作り直し）」(2-13 (8))）。
   * 状況・とった対応・今後の対策は列を持たず、本文に見出しを付けて持つ（決めたこと D-33）
   */
  occurred_at?: string | null;
  place?: string | null;
  /** 1:伝えた 2:伝えていない。空は未記入 */
  guardian_notice?: '1' | '2' | null;
  guardian_noticed_at?: string | null;
  /** 1:電話 2:お迎えのときに対面 3:連絡帳・個人チャット 9:その他 */
  guardian_notice_method?: '1' | '2' | '3' | '9' | null;
  guardian_notice_person?: string | null;
  /* 作成した職員・承認した職員・申請した職員の氏名。承認の経緯に出す導出値（詳細設計書「日誌」(4-13 (6))） */
  staff_name?: string;
  approved_staff_name?: string | null;
  applied_staff_name?: string | null;
  /** ヒヤリハットの欄。ヒヤリハットのときだけ返す導出値（詳細設計書「日誌」(4-13 (6))） */
  incident?: DiaryIncident | null;
  /**
   * 取り込んだあとに連絡帳で訂正・取り消しされた記録。個人日誌を1件読んだときだけ、1件以上あれば付く
   * （詳細設計書「日誌」(4-13 (6))。GitHub Issue #278 の 2）
   */
  contact_changes?: DiaryContactChange[];
  /**
   * 本文に入っている、保護者の連絡帳に出していない項目の名前（きょうのようすから入れた行。個人日誌を1件読んだときだけ、あれば付く）。
   * 共有を選んだ日誌の注意に使う（【仮置き】照合 c2b-2。server/api_diary.go の HiddenContactItems）
   */
  hidden_contact_items?: string[];
}

/** 日誌を作ったあとに連絡帳で訂正・取り消しされた、食事・午睡の記録1件 */
export interface DiaryContactChange {
  kind: 'meal' | 'nap';
  /** 記録の時刻（食事は記録した時刻、午睡はねた時刻） */
  recorded_at: string;
  /** 食事の区分（1:給食 2:おやつ）。食事のときだけ。【仮置き】設計の形に足した項目（web/仮置き値.md） */
  meal_kind?: '1' | '2';
  change: 'correct' | 'cancel';
  changed_at: string;
}

/**
 * 読むときに返すヒヤリハットの欄（詳細設計書「日誌」(4-13 (6))）。状況・とった対応・今後の対策は、
 * 本文を見出し（【状況】【とった対応】【今後の対策】）で分けたもの。サーバ側は server/api_diary_incident.go の DiaryIncident
 */
export interface DiaryIncident {
  occurred_at: string;
  place: string;
  situation: string;
  response: string;
  countermeasure: string;
  guardian_notice: '1' | '2' | null;
  guardian_noticed_at: string | null;
  guardian_notice_method: '1' | '2' | '3' | '9' | null;
  guardian_notice_person: string | null;
}

/** 編集ロック（t_diary_lock）。1件の日誌に1つ（5-4） */
export interface DiaryLock {
  diary_id: number;
  lock_token: string;
  locked_staff_id: string;
  locked_at: string;
  last_active_at: string;
}

/** 雛形（m_diary_template）。 */
export interface DiaryTemplate {
  diary_template_id: number;
  record_type: DiaryRecordType;
  template_name: string;
  body: string;
  is_deleted: boolean;
  /** 版。設定画面で直すときに送り返す（詳細設計書「日誌の雛形」(4-10 (5))） */
  updated_at: string;
}

/** 添付（t_diary_attachment）。1〜3枚（5-4） */
export interface DiaryAttachment {
  diary_attachment_id: number;
  diary_id: number;
  file_path: string;
  file_type: string;
}

/* ---- チャット（基本設計書 5-5） ---- */

/** チャットルーム（m_chat_room）。クラスグループはクラスと年度で自動構成（5-5） */
export interface ChatRoom {
  chat_room_id: number;
  room_type: ChatRoomType;
  class_id: number | null;
  room_name: string;
  is_archived: boolean;
  /** 個人チャットのみ。'1' 未対応 / '2' 対応済み（要件定義書「チャットツール」(4-3)） */
  thread_status: string | null;
  /**
   * 個人チャットのみ。その園児（m_chat_room.child_id）。園児から個人チャットを開くために使う
   * （図/画面詳細図「異常時記録画面」(5-2) 項目16「この園児の個人チャット」。server/api_chat.go の ChatRoom.ChildID）
   */
  child_id?: string | null;
  /**
   * 個人チャットのみ・職員の応答のみ。その園児のよみ（m_child.child_name_kana）。一覧の絞り込みをよみでも当てるために使う
   * （図/画面詳細図「チャット画面（職員・タブレット／PC）」(4-1) 項目24。server/api_chat.go の ChatRoom.ChildNameKana）
   */
  child_name_kana?: string | null;
}

/** 参加者（t_chat_member）。left_at で過去の所属期間を保持する（5-5） */
export interface ChatMember {
  chat_room_id: number;
  account_id: number;
  joined_at: string;
  left_at: string | null;
  /**
   * 【仮置き】最初に参加した日時。抜けていた行を今の時刻で参加し直す（決めたこと D-48）ときに、書き換える前の joined_at を残す。
   * 空なら joined_at が最初の参加。個人チャットの「保護者がまだ1人もいなかった間の投稿は見せる」境（mock.ts の hiddenBeforeJoined）が
   * 今へ動かないように（server/schema.sql の t_chat_member.first_joined_at と同じ。web/仮置き値.md）
   */
  first_joined_at?: string | null;
}

/** メッセージ（t_chat_message） */
export interface ChatMessage {
  chat_message_id: number;
  chat_room_id: number;
  sender_account_id: number;
  body: string;
  source_type: MessageSourceType;
  source_id: number | null;
  sent_at: string;
  edited_at: string | null;
  is_deleted: boolean;
  deleted_at: string | null;
  deleted_account_id: number | null;
  /**
   * 掲載の知らせ（source_type='4'）の配布物の種類。知らせのカードに「種類と題名」を出すために返す
   * （図/画面詳細図「チャット画面（保護者・スマートフォン）」(4-2) 項目19）。【仮置き】この項目は設計の項目に無い（web/仮置き値.md）
   */
  handout_type?: HandoutType;
  /*
   * 送信者の表示名。テーブルの列ではなく、返すときに添える。
   * 保護者にはアカウントの名簿を返さないため（server/api_reference.go）、
   * 画面側で sender_account_id から引くことができない。
   */
  sender_name?: string;
  /**
   * 送信者のロール。職員か保護者かを吹き出しに添えるために返す。職員と保護者に同じ氏名の人がいると、
   * 氏名だけでは誰の発言か分からない（GitHub Issue #141）
   */
  sender_role?: Role;
  /**
   * 既読の人数。職員にだけ返す（保護者側には表示しない。基本設計書 5-5）。
   * メッセージと一緒に受け取り、読み直したときに人数も新しくなるようにする。
   * 保護者が参加するチャンネルでは保護者の既読だけを数える（GitHub Issue #171。server/api_chat.go の readCountRoles）
   */
  read_count?: number;
  /**
   * 「確認しました」の時刻（t_chat_message.confirmed_at）。全員に返す。未確認と、取り消したメッセージは null
   * （詳細設計書「チャットの「確認しました」と引用」(3-8)・「チャット」(4-14 (2))。server/api_chat_confirm.go）
   */
  confirmed_at?: string | null;
  /** 「確認しました」を押した職員の名前。職員にだけ返す（保護者の応答には入れない） */
  confirmed_staff_name?: string;
  /**
   * 押した職員の ID（t_chat_message.confirmed_staff_id）。モックの保存用で、応答には入れない
   * （Go サーバは列を持ち、応答には名前だけを返す）
   */
  confirmed_staff_id?: string | null;
  /**
   * 保護者の既読 n／m 名の n（そのメッセージを読める有効な保護者のうち、開いた人の数。職員の既読は数えない）。
   * 職員にだけ返す。保護者が参加するチャンネルで、職員が送った（取り消していない）メッセージについて返す
   * （詳細設計書「チャット」(4-14 (2))。server/api_chat_readers.go の guardianReadOf）
   */
  guardian_read_count?: number;
  /** 保護者の既読 n／m 名の m（そのメッセージをいま読める有効な保護者アカウントの数）。guardian_read_count と一緒に返す */
  guardian_total?: number;
  /**
   * 引用（園にたずねる）。保護者が個人チャットへ送るときに付け、送った時点で決まって変えない（詳細設計書「チャット」(3-8)）。
   * quote_message_id は閲覧のみの場のお知らせの引用。quote_excerpt（元の本文の先頭40文字）・quote_room_name・quote_room_id
   * （元のチャンネル。職員が元のチャンネルへ移るために添える。【仮置き】設計の項目に無い。web/仮置き値.md）は、読む人がいま元のメッセージを読めるときだけ入る。
   * 元が取り消されていれば quote_deleted が真で、quote_excerpt は入らない（server/api_chat_quote.go の quoteOf）。
   * quote_contact_date は連絡帳の引用の日付
   */
  quote_message_id?: number | null;
  quote_contact_date?: string | null;
  /**
   * 職員の応答だけ。連絡帳の引用から、その園児の連絡帳（園児）画面へ移れるか（読めない職員には押せない形で出す）。
   * 【仮置き】設計の項目に無い（web/仮置き値.md。server/api_chat.go の QuoteContactReadable）
   */
  quote_contact_readable?: boolean;
  quote_excerpt?: string | null;
  quote_room_name?: string | null;
  quote_room_id?: number | null;
  quote_deleted?: boolean;
  /** リアクションの集計。種別ごとの人数と、自分が付けているか */
  reactions?: ReactionSummary[];
}

/** メッセージに付いたリアクションの集計（t_chat_reaction から導く） */
export interface ReactionSummary {
  reaction_type: string;
  count: number;
  mine: boolean;
  /**
   * その種別を付けた保護者の家庭の園児名。職員の応答にだけ入る（保護者には数だけを返す）。
   * 家庭は重複させず、職員のリアクションは数えない。クラスで絞らない（詳細設計書「チャット」(4-14 (2))。server/api_chat_readers.go）
   */
  reacted_families?: string[];
}

/** 配布物の種類（t_handout.handout_type） */
export type HandoutType = '1' | '2' | '3' | '4' | '5';

/**
 * 配布物（t_handout）。園だより・献立表など、保護者があとから見返すもの
 * class_id が空なら園全体向け。取り下げは論理削除とする（5-5）
 */
export interface Handout {
  handout_id: number;
  handout_type: HandoutType;
  title: string;
  /** 対象の月 'YYYY-MM' */
  target_month: string;
  class_id: number | null;
  file_name: string;
  file_type: string;
  file_size: number;
  posted_staff_id: string;
  posted_at: string;
  is_deleted: boolean;
  /** 画面が使う導出値 */
  class_name?: string;
  posted_staff_name?: string;
}

/**
 * 行事カレンダーの予定（t_event）。設計書に定め無し。配布物の形に合わせた【仮置き】
 * class_id が空なら園全体向け。消した予定は論理削除で、一覧には出ない
 */
export interface CalendarEvent {
  event_id: number;
  /** 日付 'YYYY-MM-DD' */
  event_date: string;
  /** 開始・終了の時刻 'HH:MM'。両方空なら終日 */
  start_time: string | null;
  end_time: string | null;
  title: string;
  note: string;
  class_id: number | null;
  class_name: string | null;
  /** 見ている人が直す・消せる予定か */
  can_edit: boolean;
}

/** 月ごとの予定の一覧と、見ている人が書ける範囲（GET /api/calendar/events?month=YYYY-MM） */
export interface CalendarMonth {
  month: string;
  events: CalendarEvent[];
  /** 園全体の予定を書ける（管理者） */
  can_write_all: boolean;
  /** 書けるクラス（管理者は全クラス、一般は自クラス、保護者・フリーは空） */
  writable_class_ids: number[];
}

/** 予定の足す・直すの入力。時刻は 'HH:MM'、空は null */
export interface CalendarEventInput {
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  title: string;
  note: string;
  class_id: number | null;
}

/** 既読（t_chat_read）。保護者側には表示しない（5-5） */
export interface ChatRead {
  chat_read_id: number;
  chat_message_id: number;
  account_id: number;
  read_at: string;
}

/** リアクション（t_chat_reaction） */
export interface ChatReaction {
  chat_reaction_id: number;
  chat_message_id: number;
  account_id: number;
  reaction_type: string;
}

/**
 * 誤送信への対応の記録（t_misdelivery_record）。対象は種類と ID で指す（1:チャット 2:連絡帳の出来事 3:クラスのようす 4:園から）。
 * chat_message_id は種類が 1 のときだけ（target_id と同じ値）。read_family_count は、記録したときに数えて写した、
 * 取り消した時点で読んでいた家庭の数（基本設計書「チャット」(5-6)）
 */
export interface MisdeliveryRecord {
  misdelivery_record_id: number;
  target_type: '1' | '2' | '3' | '4';
  target_id: number;
  chat_message_id: number | null;
  occurred_at: string;
  was_read: boolean;
  read_family_count: number;
  response: string;
  staff_id: string;
}

/* ---- 午睡チェック（基本設計書 5-6） ---- */

/** 午睡の実施（t_nap_session）。開始・終了の操作を保持する（5-6） */
export interface NapSession {
  nap_session_id: number;
  class_id: number;
  session_date: string;
  started_staff_id: string;
  started_at: string;
  ended_staff_id: string | null;
  ended_at: string | null;
  is_auto_closed: boolean;
}

/** 午睡の記録（t_nap_record）。チェック時刻と保存時刻の両方を保持する。削除フラグは持たない（5-6） */
export interface NapRecord {
  nap_record_id: number;
  nap_session_id: number;
  child_id: string;
  checked_at: string;
  saved_at: string;
  body_position: BodyPosition;
  breathing: Breathing;
  complexion: Complexion;
  temperature: number | null;
  staff_id: string;
  /**
   * 最後に修正した時刻。空なら修正なし（帳票の「修正あり」の印。基本設計書「足した列」(5-7)）。
   * デモデータ（mockDb.ts）は持たないため省いてよい（省いたものは修正なし）
   */
  corrected_at?: string | null;
}

/** 保護者への連絡（t_nap_abnormal.guardian_notice）。1:した 2:しない */
export type GuardianNotice = '1' | '2';
/** 保護者への連絡の手段（t_nap_abnormal.guardian_notice_method）。日誌のヒヤリハットと同じコード */
export type GuardianNoticeMethod = '1' | '2' | '3' | '9';

/** 異常時の記録（t_nap_abnormal）。diary_id が空ならヒヤリハット未起票（5-6） */
export interface NapAbnormal {
  nap_abnormal_id: number;
  nap_session_id: number;
  child_id: string;
  found_at: string;
  recorded_at?: string;
  situation: string;
  response: string;
  staff_id: string;
  diary_id: number | null;
  /*
   * 保護者への連絡（画面詳細図「異常時記録画面」(5-2) 項目13。基本設計書「午睡チェック」(5-7) の足した列）。
   * 空は未記入。「した」のときだけ日時・手段・相手を持つ。列を足す前のデモデータには無いため省略できる
   */
  guardian_notice?: GuardianNotice | null;
  guardian_noticed_at?: string | null;
  guardian_notice_method?: GuardianNoticeMethod | null;
  guardian_notice_person?: string | null;
  /**
   * 最後に修正した時刻。空なら修正なし（帳票と異常時記録画面の「修正あり」の印。基本設計書「足した列」(5-7)）。
   * デモデータ（mockDb.ts）は持たないため省いてよい（省いたものは修正なし）
   */
  corrected_at?: string | null;
}

/* ---- 連絡帳（基本設計書「連絡帳」(5-4)、詳細設計書「足す表」(5-2)） ----
 * 表の行そのもの。画面へ返す形（職員と保護者で項目が違う）は shapes.ts の ContactHome などが持つ
 */

/** 食事の量・朝ごはん 1:ぜんぶ 2:半分 3:少し 4:食べていない */
export type MealAmount = '1' | '2' | '3' | '4';
/** 出来事の種類 1:食事 2:排せつ 3:体温 4:活動のひとこと 5:写真（t_contact_event.event_type） */
export type ContactEventType = '1' | '2' | '3' | '4' | '5';

/** 家庭から（t_contact_home）。園児×日に1行。状態は列から読む（詳細設計書「家庭から」(3-1)） */
export interface ContactHomeRecord {
  contact_home_id: number;
  child_id: string;
  contact_date: string;
  /** 最後に送った保護者 */
  guardian_id: string;
  temperature: number | null;
  night_sleep_from: string | null;
  night_sleep_to: string | null;
  breakfast: MealAmount | null;
  mood_label: string | null;
  pickup_type: '1' | '2' | null;
  pickup_person: string | null;
  pickup_time: string | null;
  message: string | null;
  submitted_at: string;
  confirmed_staff_id: string | null;
  confirmed_at: string | null;
  revised_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 定型文（m_phrase）。連絡帳と日誌で共通（基本設計書「定型文（m_phrase）」(5-9)） */
export interface PhraseRecord {
  phrase_id: number;
  /** 1:園から 2:活動のひとこと 3:クラスのようす 4:日誌 */
  phrase_scope: '1' | '2' | '3' | '4';
  body: string;
  display_order: number;
  is_deleted: boolean;
  updated_staff_id: string;
  created_at: string;
  updated_at: string;
}

/** 出来事（t_contact_event）。きょうのようすの1件・園児1人 */
export interface ContactEventRecord {
  contact_event_id: number;
  child_id: string;
  class_id: number;
  contact_date: string;
  event_type: ContactEventType;
  recorded_at: string;
  meal_kind: '1' | '2' | null;
  meal_amount: MealAmount | null;
  toilet_label: string | null;
  temperature: number | null;
  body: string | null;
  contact_photo_id: number | null;
  keep_in_growth: boolean;
  staff_id: string;
  corrected_at: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
  /** 取り消した時点で読んでいた家庭の数と保護者の数（取り消していない行と、デモデータは空）。誤送信への対応の記録が写す */
  cancel_read_family_count?: number | null;
  cancel_read_guardian_count?: number | null;
}

/** クラスのようす（t_contact_class） */
export interface ContactClassRecord {
  contact_class_id: number;
  class_id: number;
  contact_date: string;
  body: string;
  contact_photo_id: number | null;
  source_diary_id: number | null;
  staff_id: string;
  recorded_at: string;
  corrected_at: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
  cancel_read_family_count?: number | null;
  cancel_read_guardian_count?: number | null;
}

/** 園から（t_contact_facility）。取り消していない行は園児×日に1つ */
export interface ContactFacilityRecord {
  contact_facility_id: number;
  child_id: string;
  class_id: number;
  contact_date: string;
  body: string;
  staff_id: string;
  recorded_at: string;
  corrected_at: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
  cancel_read_family_count?: number | null;
  cancel_read_guardian_count?: number | null;
}

/** 保護者が開いた時刻（t_contact_read）。1件ずつの既読は持たない */
export interface ContactReadRecord {
  child_id: string;
  contact_date: string;
  account_id: number;
  read_at: string;
}

/**
 * 連絡帳の写真（t_contact_photo）。取り消したものは配信しない（詳細設計書「写真」(3-3)）。
 * モックは実体を持たず、file_path に URL.createObjectURL で作った URL を持つ（再読み込みで消える。詳細設計書 (4-4 (2))）
 */
export interface ContactPhotoRecord {
  contact_photo_id: number;
  class_id: number;
  contact_date: string;
  file_path: string;
  file_type: string;
  file_size: number;
  staff_id: string;
  is_deleted: boolean;
  created_at: string;
}

/** 写っている子（t_contact_photo_child）。送った時点の同意を写す（なぜ送れたかを後から示す） */
export interface ContactPhotoChildRecord {
  contact_photo_id: number;
  child_id: string;
  consent_level: PhotoConsentLevel;
}

/** ねた・おきた（t_nap_sleep）。sleep_temperature だけは監査の層で保護者へ返さない（基本設計書「午睡チェック」(5-7)） */
export interface NapSleepRecord {
  nap_sleep_id: number;
  nap_session_id: number;
  child_id: string;
  slept_at: string;
  woke_at: string | null;
  sleep_temperature: number | null;
  slept_staff_id: string;
  woke_staff_id: string | null;
  corrected_at: string | null;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

/** きょうは対象外（t_nap_exclusion）。監査の層。保護者へは返さない */
export interface NapExclusionRecord {
  nap_exclusion_id: number;
  nap_session_id: number;
  child_id: string;
  /** 1:欠席 2:午睡なし */
  reason: '1' | '2';
  staff_id: string;
  is_deleted: boolean;
  created_at: string;
}

/* ---- 発達チェック・身体測定（基本設計書 5-7） ---- */

/** 発達過程区分（m_development_category）。マスタ化して指針改定に追従する（5-7） */
export interface DevelopmentCategory {
  development_category_id: number;
  age_month_from: number;
  age_month_to: number;
  category_name: string;
  display_order: number;
}

/** 発達チェック項目（m_development_item） */
export interface DevelopmentItem {
  development_item_id: number;
  development_category_id: number;
  item_name: string;
  domain: string;
  display_order: number;
}

/** 推奨頻度（m_development_frequency） */
export interface DevelopmentFrequency {
  development_frequency_id: number;
  age_month_from: number;
  age_month_to: number;
  interval_days: number;
}

/** 項目単位の共有可否（m_share_setting） */
export interface ShareSetting {
  share_setting_id: number;
  development_item_id: number;
  is_shareable: boolean;
  updated_staff_id: string;
  updated_at: string;
}

/** 園児単位の予定（t_development_schedule） */
export interface DevelopmentSchedule {
  development_schedule_id: number;
  child_id: string;
  scheduled_on: string;
  is_manual_override: boolean;
  created_staff_id: string;
}

/** 発達チェック（t_development_check） */
export interface DevelopmentCheck {
  development_check_id: number;
  child_id: string;
  development_schedule_id: number | null;
  checked_on: string;
  status: DevelopmentCheckStatus;
  staff_id: string;
  share_status: ShareStatus;
  /** 所見（チェック単位の自由記述）。列は基本設計書 5-7 の定義に無い（GitHub Issue #58） */
  note?: string | null;
  /** 保護者へのひとこと。確定した時点で成長の記録に届く（詳細設計書「変える表」(5-3)） */
  guardian_message?: string | null;
  /** 最初に確定した日時。確定し直しても動かさない（詳細設計書「成長の記録に届くもの」(3-7)、決めたこと D-31） */
  finalized_at?: string | null;
  /**
   * 確定したあとで保護者へのひとことを別の文に書き換えた時刻。空なら書き換えていない。保護者の成長の記録に
   * 「訂正しました（日付）」を出す（詳細設計書「変える表」(5-3)、決めたこと D-51。PR #216 で決まった設計）
   */
  guardian_message_corrected_at?: string | null;
}

/**
 * 発達チェックの結果（t_development_result）
 * 「未入力」はレコードが存在しない状態で表す。「未確認」は result='3' として明示的に保持する（5-7）
 */
export interface DevelopmentResultRecord {
  development_result_id: number;
  development_check_id: number;
  development_item_id: number;
  result: DevelopmentResult;
  note: string | null;
}

/**
 * 身体測定記録（t_physical_record）
 * 一意制約：child_id + measured_on を is_deleted=false の行のみ対象とする（5-7）
 */
export interface PhysicalRecord {
  physical_record_id: number;
  child_id: string;
  measured_on: string;
  height_cm: number;
  weight_kg: number;
  /** 初回登録者。更新時に書き換えない（5-7） */
  staff_id: string;
  share_status: ShareStatus;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}

/** 成長曲線基準値（m_growth_standard）。未回答に対応する基準値は持たない（5-7） */
export interface GrowthStandard {
  growth_standard_id: number;
  sex: '1' | '2';
  age_in_months: number;
  measure_type: MeasureType;
  percentile: number;
  standard_value: number;
  source_version: string;
}

/* ---- 共通（基本設計書 5-8） ---- */

/** 操作ログ（t_operation_log）。追記のみとし、更新・削除の手段を設けない（5-8） */
export interface OperationLog {
  operation_log_id: number;
  /** システムが行った変更（operator_type '2'）は null（5-9。仮の「システム」アカウントは作らない） */
  account_id: number | null;
  /** 操作者の種類。'1' アカウント '2' システム。無ければ '1'（server/schema.sql の operator_type） */
  operator_type?: '1' | '2';
  operated_at: string;
  function_type: FunctionType;
  operation_type: OperationType;
  target_table: string;
  target_id: number | null;
  target_child_id: string | null;
  before_value: string | null;
  after_value: string | null;
}

/** 設定マスタ（m_setting）。文字列で保持し、利用側で型変換する（5-8） */
export interface Setting {
  setting_key: string;
  setting_value: string;
  description: string;
  updated_staff_id: string;
  updated_at: string;
}

/* ---- 画面が扱う導出値（テーブルではない） ---- */

/** ログイン中の利用者。ヘッダの常時表示に用いる（基本設計書 3-5） */
export interface SessionUser {
  account_id: number;
  email: string;
  role: Role;
  /** 職員なら staff_name、保護者なら guardian_name */
  display_name: string;
  staff_id: string | null;
  guardian_id: string | null;
  /** 職員の所属クラス。共有端末での記録者の取り違えを防ぐため表示する（画面詳細図 1-1） */
  class_id: number | null;
  class_name: string | null;
  is_temp_password: boolean;
  /** 最新版の規約に同意済みか。未同意なら利用規約同意画面へ送る */
  terms_agreed: boolean;
  /**
   * 保護者のときだけ、自分の連絡先（メニューの「連絡先の変更」の初期値。詳細設計書「連絡先の変更」(4-15 (2)) の GET /api/me の広げ方）。
   * 連絡先1が空のままの保護者（移しで空の行が残った家庭）は空の文字。連絡先2が空なら無い
   */
  phone_number1?: string;
  phone_number2?: string | null;
}

/** 一覧のページング結果（基本設計書「一覧表示とページング」(3-7)） */
export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  per_page: number;
}
