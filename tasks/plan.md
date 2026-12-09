# Implementation Plan: Dwarf 2D Sandbox Prototype

## Overview

TypeScript と Canvas で、採取・近接攻撃・爆弾・酒をクラフトできるドワーフの見下ろし型サンドボックス試作を作る。
視覚表現は、暗い洞窟と粒子表現を軸にしたオリジナルの低解像度ピクセルアートとする。

## Architecture Decisions

- ゲーム規則は TypeScript の純粋関数として Canvas 描画から分離する。
- Vite は開発・本番ビルド、Vitest は規則の単体テストだけに使う。
- 描画素材はすべてコード生成し、外部アセットを追加しない。

## Task List

1. 基盤: Vite、TypeScript、Vitest、Canvas の起動点を作る。
2. ゲームモデル: 所持品、素材、レシピ、クラフト規則を実装・テストする。
3. 操作ループ: 移動、採取、近接攻撃、爆弾、酒の一時効果を実装する。
4. 描画: 暗い洞窟、粗い地形、粒子、HUD、キーボード操作説明を実装する。
5. 検証: テスト、型検査、本番ビルド、実機ブラウザ確認を行う。
6. 独立レビュー: 正確性・保守性・品質・操作性をレビューし、必須指摘があれば修正する。

## Dependency Order

1 → 2 → 3 → 4 → 5 → 6

## Verification Checkpoints

- 基盤後: `npm run build` が成功する。
- 規則後: クラフト・消費の単体テストが成功する。
- 完成後: `npm test` と `npm run build` が成功し、ブラウザで一連操作を確認する。

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| 操作が不明瞭 | 画面内に日本語のキー説明を表示する |
| 描画が重い | ワールドを小さく固定し、粒子数に上限を設ける |
| 参照作品への依存が強い | 色、地形、キャラクター、UI を独自設計し、外部アセットを使わない |
