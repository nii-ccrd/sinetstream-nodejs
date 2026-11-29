# SINETStream for Node.js

[SINETStream](https://github.com/nii-gakunin-cloud/sinetstream) と [SINETStream for MicroPython](https://github.com/nii-gakunin-cloud/sinetstream-upython) のメッセージ形式 v3 を Node.js に移植するプロジェクトです。MQTT 上で公式 Python・MicroPython 実装と相互運用できる MessageReader と MessageWriter を開発します。現在は設計・初期開発段階です。

## 対応環境とテスト

Node.js 22・24・26 に対応し、パッケージは CommonJS 形式で提供します。クリーンなチェックアウトのルートで以下を実行できます。PR の CI でも各対応バージョンで同じコマンドを実行します。

```bash
npm ci
npm test
```

公式 Python 版との MQTT 双方向試験は `npm run test:interop:mqtt` で実行します。Python 依存の準備手順は互換仕様に記載しています。[MQTT の双方向試験](docs/compatibility.md#mqtt-の双方向試験)

## Optimist からの読み込み

このリポジトリのルートで `npm pack` を実行し、生成された `sinetstream-nodejs-0.1.0.tgz` を Optimist の利用先パッケージ（`broker/` または `subscriber/`）からインストールします。パスは tarball の保存先に置き換えてください。

```bash
npm install /path/to/sinetstream-nodejs-0.1.0.tgz
```

CommonJS から v3 コーデックと MQTT の `MessageReader`・`MessageWriter` を使えます。コーデックは圧縮なし・ペイロード暗号化なしのパケットを扱います。

```js
const { encode, decode } = require('sinetstream-nodejs');

const wire = encode(Buffer.from([0x41, 0x00, 0xff]), 1_700_000_000_123_456n);
const { payload, timestampUs } = decode(wire);
```

## MQTT の最小送受信例

リポジトリのルートで `npm ci` を実行した後、隔離したローカルの Aedes 上で送受信例を試せます。PR の CI でも `npm test` が同じ例を実行します。

```bash
node --test test/mqtt-example.test.cjs
```

稼働中のテスト用ブローカーに接続する場合は、ブローカー URL を引数に指定します。Reader の購読を確立してから Writer が1件を送信し、受信したトピック、時刻、ペイロードを JSON で表示します。[サンプルコード](examples/mqtt.cjs)

```bash
node examples/mqtt.cjs mqtt://127.0.0.1:1883
```

```json
{"topic":"example/measurements","timestampUs":"1700000000123456","payloadHex":"4100ff"}
```

## MQTT での送信

```js
const { MessageWriter } = require('sinetstream-nodejs');

async function send() {
  const writer = new MessageWriter({
    brokerUrl: 'mqtts://broker.example.invalid:8883',
    topic: 'example/measurements',
    username: 'writer',
    password: process.env.MQTT_PASSWORD,
    qos: 1,
  });

  try {
    await writer.connect();
    await writer.publish(Buffer.from([0x41, 0x00, 0xff]), 1_700_000_000_123_456n);
  } finally {
    await writer.close();
  }
}

send().catch(console.error);
```

TLS の設定、QoS ごとの送信成功の意味、Promise の挙動は互換仕様に記載しています。[MQTT Writer](docs/compatibility.md#mqtt-writer)

## MQTT での受信

```js
const { MessageReader } = require('sinetstream-nodejs');

async function receive() {
  const reader = new MessageReader({
    brokerUrl: 'mqtts://broker.example.invalid:8883',
    topics: 'example/measurements',
    username: 'reader',
    password: process.env.MQTT_PASSWORD,
  });
  reader.on('messageError', ({ topic, error }) => console.error(topic, error.code));

  try {
    await reader.connect();
    const message = await reader.read();
    if (message) {
      console.log(message.topic, message.timestampUs, message.payload);
    }
  } finally {
    await reader.close();
  }
}

receive().catch(console.error);
```

再接続、受信キュー、エラー通知の挙動は互換仕様に記載しています。[MQTT Reader](docs/compatibility.md#mqtt-reader)

## 生ペイロードと v3 を同時に受信する

既存の生 JSON・CBOR と v3 を同じブローカーで扱う場合は、別々の購読と Client ID を使います。DB 側でも同じ組み合わせを、DB 用の固有 ID で起動します。

```js
const { MessageReader } = require('sinetstream-nodejs');
const brokerUrl = 'mqtts://broker.example.invalid:8883';

const mapRaw = new MessageReader({
  brokerUrl,
  clientId: 'map-raw',
  topics: ['obs/v1/+/+/senml-json', 'obs/v1/+/+/senml-cbor'],
  userDataOnly: true,
});
const mapV3 = new MessageReader({
  brokerUrl,
  clientId: 'map-v3',
  topics: 'obs/v1/+/+/sinetstream-v3',
});
```

生データ用 Reader の `timestampUs` は `null` です。生データを送る場合は `MessageWriter` にも `userDataOnly: true` を指定し、`publish(payload)` に `Buffer` を渡します。購読・送信 ACL の例は互換仕様に記載しています。[生ペイロード互換モード](docs/compatibility.md#生ペイロード互換モード)

`npm ci` の後、次のコマンドで、生 JSON・CBOR と v3 の混在をローカルの Aedes で再現できます。

```bash
node --test test/mqtt-user-data-only.test.cjs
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
