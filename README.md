# 画像カタログアプリ

画像をアップロードして、AI音楽生成を行うアプリケーションです。

## 機能

- 画像のアップロードと3×4グリッド表示
- ユーザーごとの画像管理（IndexedDB）
- プロンプトの手動入力
- AI音楽生成（Replicate MusicGenを使用）

## セットアップ

### 1. 依存関係のインストール

```bash
npm install
```

### 2. Replicate APIキーの設定

1. [Replicate](https://replicate.com/)でアカウントを作成
2. APIトークンを取得（[Account Settings](https://replicate.com/account/api-tokens)）
3. プロジェクトルートに `.env` ファイルを作成し、以下を追加：

```
VITE_REPLICATE_API_KEY=your_api_token_here
```

**注意**: `.env` ファイルは `.gitignore` に含まれているため、Gitにコミットされません。

### 3. 開発サーバーの起動

**重要**: 2つのサーバーを起動する必要があります。

**方法1: 同時に起動（推奨）**
```bash
npm run dev:all
```

**方法2: 別々のターミナルで起動**
```bash
# ターミナル1: フロントエンドサーバー
npm run dev

# ターミナル2: バックエンドプロキシサーバー
npm run dev:server
```

ブラウザで `http://localhost:5173` にアクセスしてください。

**注意**: バックエンドサーバー（ポート3001）が起動していないと、音楽生成が失敗します。

## 使い方

1. ログイン画面でユーザー名を入力（新規ユーザー登録も可能）
2. 画像をアップロード
3. 「✏️ プロンプト」ボタンをクリックしてプロンプトを入力
   - 例: 「黄色い銀杏の木が写っている」「秋のお祭りの準備」など
4. 「保存」ボタンでプロンプトを保存
5. 「🎵 音楽生成」ボタンをクリック
6. AIがプロンプトから音楽を生成し、自動的に再生されます

## 技術スタック

- React + TypeScript
- Vite
- IndexedDB（画像の永続化）
- Replicate API（AI音楽生成 - MusicGen）

