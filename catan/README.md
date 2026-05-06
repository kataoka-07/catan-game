# 🏝 カタン オンライン

Node.js + Socket.io のリアルタイムブラウザゲームです。
Render の無料枠にデプロイして、URLを友達に送るだけで遊べます。

---

## デプロイ手順（Render・無料）

### 1. GitHubにリポジトリを作る

```bash
git init
git add .
git commit -m "first commit"
```

GitHub で新しいリポジトリを作成してURLをコピー:

```bash
git remote add origin https://github.com/あなた/catan-online.git
git push -u origin main
```

### 2. Renderにデプロイ

1. https://render.com → GitHubでサインイン
2. 「New +」→「Web Service」
3. 作ったリポジトリを選択
4. 設定はデフォルトのまま（render.yaml を自動認識）
5. 「Create Web Service」

2〜3分で `https://catan-online-xxxx.onrender.com` が発行される。

### 3. 友達を招待

- そのURLを友達4人に送るだけ
- アカウント不要・インストール不要
- ※ 無料枠は15分アクセスがないとスリープ（初回30秒ほど待つ）

---

## ローカルで動かす場合

```bash
npm install
npm start
# → http://localhost:3000
```

---

## 実装済みルール

| カテゴリ | 内容 |
|---|---|
| ボード | 3-4-5-4-3ヘックス・タイル/数字ランダム配置・港9箇所 |
| 配置フェーズ | 2周・2周目に隣接タイルの初期資源付与 |
| ダイス | 資源配布・7で盗賊発動 |
| 建設 | 開拓地・都市・街道（コスト・距離ルール・道路接続） |
| 発展カード | 騎士×14・勝利点×5・道路建設×2・豊穣の年×2・独占×2 |
| 盗賊 | 移動・手札7枚超の強制捨て・複数被害者から選択 |
| 取引 | 港レート自動計算（2:1/3:1/4:1）・銀行取引 |
| 特殊ボーナス | 最長交易路（5本〜）・最大騎士力（3枚〜） |
| 勝利 | 10VP達成で即勝利宣言 |
| 通信 | WebSocketリアルタイム同期・手札は本人のみ受信 |
