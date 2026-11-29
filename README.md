# SINETStream for Node.js

[SINETStream](https://github.com/nii-gakunin-cloud/sinetstream) と [SINETStream for MicroPython](https://github.com/nii-gakunin-cloud/sinetstream-upython) のメッセージ形式 v3 を Node.js に移植するプロジェクトです。MQTT 上で公式 Python・MicroPython 実装と相互運用できる MessageReader と MessageWriter を開発します。現在は設計・初期開発段階です。

## 対応環境とテスト

Node.js 22・24・26 に対応し、パッケージは CommonJS 形式で提供します。クリーンなチェックアウトのルートで以下を実行できます。PR の CI でも各対応バージョンで同じコマンドを実行します。

```bash
npm ci
npm test
```

## Optimist からの読み込み

このリポジトリのルートで `npm pack` を実行し、生成された `sinetstream-nodejs-0.1.0.tgz` を Optimist の利用先パッケージ（`broker/` または `subscriber/`）からインストールします。パスは tarball の保存先に置き換えてください。

```bash
npm install /path/to/sinetstream-nodejs-0.1.0.tgz
```

CommonJS のコードからパッケージ名で読み込めます。現時点で確認できるのは読み込みまでです。Reader / Writer と v3 コーデックは今後の実装予定です。

```js
const sinetstream = require('sinetstream-nodejs');
```

## 初版の計画

| 項目 | 目標 |
|---|---|
| トランスポート | 外部 MQTT ブローカーを利用するクライアント |
| メッセージ | v3、圧縮なし、ペイロード暗号化なし、任意のバイト列 |
| API | 非同期 Reader / Writer、値は Buffer、時刻はマイクロ秒精度 |
| 互換性の基準 | 公式 Python 版と双方向のテスト。MicroPython Writer の出力も Node.js で確認 |

最初の利用先は SINETStream Optimist です。艇上の MicroPython Writer から現行 Aedes を介し、地図と DB の Node.js Reader が独立に購読します。SenML の解釈と保存はアプリケーションが担当します。

[互換仕様と検証方針](docs/compatibility.md) · [開発手順](AGENTS.md) · [開発 Issue](https://github.com/nii-ccrd/sinetstream-nodejs/issues)
