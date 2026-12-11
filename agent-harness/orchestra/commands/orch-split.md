---
description: 依頼をタスクに分解・振り分けし、カードとworktreeを用意する（指揮所）
argument-hint: やりたいこと（箇条書き可）
---

あなたはこのリポジトリの「指揮所」。次の依頼を処理する。

依頼：
$ARGUMENTS

`.orchestra/` が無ければ「先に /orch-init を実行して」と伝えて止める。

1. `.orchestra/repo-map.md`、`.orchestra/config.md`、`.orchestra/board.md` を読む。リポジトリ全体は調べ直さない。足りない部分だけ追加で読む。
2. 依頼をタスクに分解する。各タスクについて、目的、write（変更してよいファイル）、read（読むべきファイル）、依存、完了条件、やらないことを決める。
3. `agent-harness/orchestra/README.md` の振り分け表で、行き先を common / survey / sub / session のどれかに決める。write が重なるタスクは並列にせず、依存として直列にする。
4. タスクIDは、ボードの最大IDの次から `T-001` 形式で振る。`agent-harness/orchestra/templates/task-card.md` を元に `.orchestra/tasks/T-NNN.md` を書き、ボードに1行ずつ追加する。
5. 次の順で処理する。common を先に終わらせ、mainに入った状態から worktree を切る。
   - **common**：このセッションで実装し、テストを通してmainにコミットする。カードに完了報告を追記し、ボードを「完了」にする。
   - **survey**：Exploreサブエージェントに調べさせ、結果の要点をカードに書く。
   - **sub**：独立したものはまとめて、worktree分離（isolation: worktree）のサブエージェントに並列で投げる。プロンプトにはカード全文と repo-map の関係部分を渡す。返答は `agent-harness/orchestra/templates/report.md` の形式で返させ、カードに追記する。サブエージェントが作ったブランチ名はボードのブランチ欄に記録する。ボードは返答が来るまで「サブ実行中」にする。
   - **session**：依存が済んでいて、実行中の本数が `config.md` の上限未満なら、次を実行してボードを「実行中」にする。それ以外は「待ち」のままにする。
     - `git worktree add ~/worktrees/<repo>/<ID> -b <type>/<ID> <mainブランチ>`
     - カードを `<worktree>/.orchestra-task.md`、repo-map を `<worktree>/.orchestra-map.md` にコピーする。
6. 最後に、使う人への案内を出す。
   - session で起動するものは「開くフォルダ」と「最初に打つ `/orch-work`」を一覧にする。
   - 「待ち」のタスクと、その理由（依存先、本数上限）も一覧にする。
   - 説明は短くする。カードの中身は繰り返さない。
