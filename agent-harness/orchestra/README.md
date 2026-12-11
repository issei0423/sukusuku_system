# オーケストレーション（任意）

大きな依頼を、1つの「指揮所」セッションが分けて、いくつかの「実行セッション」（別の worktree）に任せるための、コマンドとひな形。**使うかどうかは、使う人が自分で決める。** コマンドは打ったときだけ動くので、使わない人には何も起きない。このリポジトリの作業用ブランチ・PR の決まり（`AGENTS.md`）は、これを使っても変わらない。

## 入れ方

### Claude Code

入れる手間は無い。**このリポジトリで Claude Code を開けば、`/orch-*` の 7 つがそのまま使える。** コマンドの本体は `.claude/commands/orch-*.md` にあり、リポジトリに入っている（worktree でも効く）。写す必要は無い。

- ひな形は、このフォルダの `templates/` にある。コマンドは `agent-harness/orchestra/templates/` を指しているので、リポジトリのルートで開く
- `~/.claude/commands/` に同じ名前（`orch-*`）の個人のコマンドがあると、個人のほうが先に使われる（Claude Code の文書「Resolve skills that share a name」。2026-12-11 に確かめた）。このリポジトリの版を使いたい人は、個人の版を消すか、名前を変える
- 追跡するのは `.claude/commands/orch-*.md` だけ。ほかの `.claude/` の中身は `.gitignore` のとおり commit されない

### ほかのエージェント（Codex など）

コマンドの md（`.claude/commands/orch-*.md`）を、そのエージェントに読ませる。指揮所のセッションには「`.claude/commands/orch-split.md` に従って、次の依頼を分けて」のように頼み、実行セッションには `orch-work.md` を読ませる。

## 使い方

| コマンド | 誰が | すること |
| :-- | :-- | :-- |
| `/orch-init` | 指揮所 | `.orchestra/`（ボード・設定・リポジトリ地図）を作る。最初に1回 |
| `/orch-split <依頼>` | 指揮所 | 依頼をタスクに分け、カードと worktree を用意する |
| `/orch-status` | 指揮所 | ボードと worktree の現状を一覧する（読むだけ） |
| `/orch-work` | 実行セッション | worktree に割り当てられた1タスクを実行する |
| `/orch-collect` | 指揮所 | 完了報告を回収し、共通変更を処理する |
| `/orch-integrate` | 指揮所 | 完了したタスクを依存順に統合し、全体テストを回す |
| `/orch-cleanup` | 指揮所 | 統合済みの worktree とブランチを片付ける |

## 規約

次の規約は、`.orchestra/`（指揮所）または `.orchestra-task.md`（実行セッション）があるリポジトリだけで使う。どちらも無いときは無視してよい。

### 役割

- **指揮所セッション**：メインのリポジトリで `/orch-*` を実行するセッション。分解・振り分け・共通変更・回収・統合・片付けを担当する。同時に1本だけ。
- **実行セッション**：`~/worktrees/<repo>/<タスクID>` で開き、`/orch-work` で始めるセッション。割り当てられた1タスクだけを実行する。

### 共有ファイル

- 指揮所側：`.orchestra/board.md`（ボード）、`.orchestra/tasks/T-NNN.md`（カード）、`.orchestra/config.md`（設定・共通ファイル一覧）、`.orchestra/repo-map.md`（構造の要約）
- 実行側：worktree 直下の `.orchestra-task.md`（カードのコピー）と `.orchestra-map.md`（repo-map のコピー）
- `.orchestra*` は `.git/info/exclude` に入れてあり、コミットされない（`/orch-init` が入れる。`.gitignore` は変えない）

### 実行セッションのルール

1. 最初に `.orchestra-map.md` と `.orchestra-task.md` を読む。リポジトリ全体の調査はしない。
2. カードの write に書かれたファイル以外は変更しない。それ以外の変更が必要なら、作業を止めて完了報告の「共通変更依頼」に書く。
3. 完了条件を満たしたらコミットし、`.orchestra-task.md` の末尾に完了報告をテンプレートどおり短く書く。
4. ボードや他のタスクのカードは触らない。

### 指揮所のルール

- `.orchestra/config.md` の共通ファイルを書くのは指揮所だけ。
- 実行セッションの会話ログやコード全体は読まず、完了報告だけを読む。
- 振り分け（迷ったら上の行を優先）：

  | 条件 | 行き先 |
  | --- | --- |
  | 共通ファイルを変える | common：指揮所が自分で先に実装して main へ |
  | 調査だけ | survey：調べる係（サブエージェント） |
  | 小さい（目安30分未満 or 変更3ファイル以下） | sub：worktree 分離のサブエージェント |
  | 大きく、write が他とかぶらない | session：別の実行セッション |
  | 大きく、他のタスクに依存 | session（依存先の完了まで「待ち」） |

- write が重なるタスクは並列にしない。
- 実行セッションは `config.md` の上限（既定3本）まで。
- worktree は `~/worktrees/<repo名>/<タスクID>`、ブランチは `<feat|fix|docs|chore>/<タスクID>`。

## このリポジトリで使うときの注意

- 本線（`mockup-go-react`）へは直接 push しない（`AGENTS.md`「ブランチと PR」）。`/orch-init` で埋める `config.md` の「mainブランチ」は、本線そのものではなく、自分の統合用ブランチにする。本線へは、そのブランチから PR を出して入れる。マージするかは持ち主が決める。
- `/orch-split` が作る worktree は `~/worktrees/<repo>/<ID>`。`AGENTS.md` の `.claude/worktrees/<用途>` とは別の場所だが、どちらも commit されない。
- 規則を2か所で直す決まり（Go サーバとモック）、テストの回し方、commit・PR の書き方は、実行セッションでも `AGENTS.md` に従う。カードの完了条件に、回すテストを書く。
- `/orch-cleanup` は worktree とブランチを消す。マージ済みで未コミットの変更が無いものだけが対象で、`-D`・`--force` は使わない。
