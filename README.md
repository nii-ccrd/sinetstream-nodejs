# SINETStream for Node.js

[SINETStream](https://github.com/nii-gakunin-cloud/sinetstream) と [SINETStream for MicroPython](https://github.com/nii-gakunin-cloud/sinetstream-upython) のメッセージ形式 v3 を Node.js に移植するプロジェクトです。MQTT 上で公式 Python・MicroPython 実装と相互運用できる MessageReader と MessageWriter を開発します。現在は設計・初期開発段階です。

## 初版の範囲

| 項目 | 目標 |
|---|---|
| トランスポート | 外部 MQTT ブローカーを利用するクライアント |
| メッセージ | v3、圧縮なし、ペイロード暗号化なし、任意のバイト列 |
| API | 非同期 Reader / Writer、値は Buffer、時刻はマイクロ秒精度 |
| 互換性の基準 | 公式 Python 版と双方向のテスト。MicroPython Writer の出力も Node.js で確認 |

最初の利用先は SINETStream Optimist です。艇上の MicroPython Writer から現行 Aedes を介し、地図と DB の Node.js Reader が独立に購読します。SenML の解釈と保存はアプリケーションが担当します。

[互換仕様と検証方針](docs/compatibility.md) · [開発手順](AGENTS.md) · [開発 Issue](https://github.com/nii-ccrd/sinetstream-nodejs/issues)
