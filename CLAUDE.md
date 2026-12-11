@AGENTS.md

## Claude Code だけの注意

- **並行して作業するときは `git worktree` で作業ツリーを分ける。** 同じフォルダで 2 つのセッションを動かさない。`.claude/` は `.gitignore` 済みなので（追跡するのは `.claude/skills/test-spec` と `.claude/commands/orch-*.md` だけ）、`.claude/worktrees/<用途>` に置けば混ざらない。
- **サーバや画面を立ち上げたら、画面が実際に出ていることを確かめてから「開いた」と報告する。** プロセスが動いている・ポートが応答する、だけでは確かめたことにならない。Go サーバ（:8080）→ Vite（:5173）→ ブラウザの順に立ち上げる。未ログインの `/api/me` が 401 になるのは正常。
- **GitHub Actions で動くとき**（`.github/workflows/claude*.yml`）は、許された Bash のコマンドしか通らない。`cd` は使わず、`go -C server test -count=1 ./...` や `npm --prefix web test` の形で回す。テストを回せたら結果（通った件数・落ちたもの）を報告に書き、回せなかったら「回していない」と書く。
- 作業の終わりに、変えたところに合わせて上の「コマンド」のテストを回し、通ったことを確かめてから commit する。
