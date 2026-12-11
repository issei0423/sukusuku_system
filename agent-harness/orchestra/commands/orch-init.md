---
description: このリポジトリを指揮所として使えるようにする（.orchestra/ と repo-map を作る）
---

あなたはこのリポジトリの「指揮所」をセットアップする。

1. `git rev-parse --show-toplevel` でリポジトリのルートを確認する。gitリポジトリでなければ、そう伝えて止める。
2. ルートに `.orchestra/` が既にあれば、上書きしない。`board.md` の概要を表示して終了する。
3. `.orchestra/` と `.orchestra/tasks/` を作り、`agent-harness/orchestra/templates/` から `board.md` と `config.md` をコピーする。
4. `git rev-parse --git-common-dir` で共通のgitディレクトリを求め、その `info/exclude` に `.orchestra*` が無ければ1行追記する。全worktreeで `.orchestra/`、`.orchestra-task.md`、`.orchestra-map.md` がコミット対象から外れる。`.gitignore` は変更しない。
5. リポジトリを1回だけ調査し、`agent-harness/orchestra/templates/repo-map.md` の見出しに沿って `.orchestra/repo-map.md` を書く。調査はExploreサブエージェントに任せてよい。200行以内で、実行セッションが全体調査をしなくて済む内容にする。
6. 調査結果をもとに、`.orchestra/config.md` のmainブランチ名、テスト・ビルドコマンド、共通ファイル一覧を埋める。
7. `~/worktrees/<リポジトリのフォルダ名>/` を作る。
8. 最後に、作ったもの、共通ファイル一覧、テストコマンドを短く報告する。共通ファイル一覧は使う人に確認してもらう。
