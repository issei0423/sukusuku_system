---
description: ボードとworktreeの現状を一覧する（指揮所、読むだけ）
---

`.orchestra/board.md` と `git worktree list` を読み、ファイルは何も変更しない。

次の表を出す：ID / タイトル / 行き先 / 状態 / worktree / 完了報告の有無。完了報告の有無は、各worktreeの `.orchestra-task.md` に「## 完了報告」があるかで判断する。

続けて、次の3つを1行ずつ書く。
- 実行中の本数と上限
- 次に打つとよいコマンド（/orch-collect、/orch-integrate、/orch-cleanup のどれか）
- ボードに無いworktreeがあればその数
