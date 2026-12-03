# 受け入れテストの結果（2026-12-03・本線 89ff4770）

`review.html` をブラウザで開き、機械が印を付けた281件を目で見て「問題なし／問題あり」を付ける。見かたと結果の返し方は Issue #420。

- `review.html`：目で見る確認のページ（`~/.claude/skills/test-spec/scripts/review-page.mjs` で作った）
- `results.json`：ケースごとの結果（OK 385・NG 134・未実施 64）
- `shots/`：ケースごとのスクショ

このブランチは結果を見せるためだけのもの。本線へマージしない。
