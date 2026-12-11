---
description: 統合済みのworktreeとブランチを片付ける（指揮所）
---

あなたはこのリポジトリの「指揮所」。統合が済んだ作業場所を片付ける。

1. `git worktree list` と `git branch --merged <mainブランチ>` を確認する。
2. `~/worktrees/<repo>/` の下にあり、ブランチがmainにマージ済みで、`git -C <path> status --porcelain` が空のworktreeだけを対象にする。
   - `git worktree remove <path>` を実行し、続けて `git branch -d <ブランチ>` を実行する。
   - `-D` や `--force` は使わない。
3. 未マージや未コミットの変更があるものは消さずに一覧にする。
4. `git worktree prune` を実行する。
5. `~/worktrees` の外にあるworktree（以前の運用で作ったものなど）があれば、パスとマージ済みかどうかを一覧にするだけにする。消すかどうかは使う人が決める。
6. ボードで「統合済み」の行を「アーカイブ」表に移し、統合日を書く。
7. 消したもの、残したもの（理由つき）を短く報告する。
