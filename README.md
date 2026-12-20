# dsh-turn-sound

A [DeepSeek Harness](https://www.deepseek.com) plugin that plays short notification sounds in the Web GUI — no background music, no audio files:

- **Answer finished** — a gentle two-note rising chime when a session's turn ends.
- **Your input needed** — a higher double beep when the agent asks for something: an approval/permission prompt or a question (`ask_user_question`).

Both sounds are synthesized on the fly with the Web Audio API. The plugin watches the existing session-status table only; it never touches session logs or model behavior.

## Features

- Settings under **Settings → General → Notifications** (設定 → 一般 → 通知):
  - separate toggles for each event,
  - a volume slider (0–100 %) with a **Test sound** button,
  - preferences persist per browser (localStorage, key `dsh.turn-sound.settings`).
- **Self-healing audio.** Browsers suspend audio in hidden tabs and block it without user interaction. A notification triggered in that window is not lost: it is queued and replayed as soon as audio becomes available (page visible again, or the next click/keypress), within 5 minutes of the event.
- Client-only: nothing runs on the Host side; disabling the plugin removes every listener.

## Requirements

- DeepSeek Harness **0.3.0-rc.4** or newer (declared via `engines.dsh`).
- The Web GUI (Desktop app or browser).

## Install on another machine

1. Clone or download this repository to the machine running DeepSeek Harness.
2. Install the bundle from that folder. The easiest way is to ask the DSH agent in chat:

   > Install the DSH bundle at `<path to this folder>`

   (This uses the built-in plugin manager. A local-directory installation links the checkout, so editing the folder and reloading the plugin picks up changes without reinstalling.)

3. Open **Settings → General → Notifications** and press **Test sound** to verify.

> Note: browsers only allow audio after the page has received a user gesture. The first click or key press unlocks audio; later notifications play even when the tab is in the background (queued ones replay on your next interaction).

## 日本語

DeepSeek Harness の Web GUI で短い通知音を鳴らすプラグインです。BGM ではなく効果音です。

- **解答が完了したとき** — セッションのターン終了時に柔和な2音のチャイム。
- **入力が必要なとき** — 承認（権限）の要求や質問（`ask_user_question`）が出た時に高い2連ビープ。

音は Web Audio API でその場で合成するため、音声ファイルはありません。セッション状態テーブルのみを参照し、セッションログやモデルの挙動には一切介入しません。

### 設定

**設定 → 一般 → 通知** に以下があります：

- 各イベントの ON/OFF トグル
- 音量スライダー（0〜100 %）と「テスト音を再生」ボタン
- 設定はブラウザごとに保存されます（localStorage、キー `dsh.turn-sound.settings`）

### 不安定だった音の改善

タブが非アクティブだとブラウザはオーディオをサスペンドし、ユーザー操作なしでは音を鳴らせません。このプラグインでは音は失われません：鳴らせずに終わった通知はキューへ控え、音声が利用可能になった瞬間（ページが可視に戻った／次のクリックやキー操作）に、イベントから5分以内に再生されます。

### 別の PC へのインストール

1. このリポジトリを クローン/ダウンロード します。
2. DSH のチャットで「`<このフォルダのパス>` の DSH バンドルをインストールして」とエージェントに依頼します（内蔵のプラグインマネージャを使います。ローカルディレクトリからのインストールはチェックアウトにリンクされるため、フォルダを編集してプラグインを再読み込みすれば反映されます）。
3. **設定 → 一般 → 通知** を開き、「テスト音を再生」で確認します。

## License

[MIT](LICENSE) © rankoi