# サードパーティライセンス

TaggedViewer (Tauri / Rust 版) は次のサードパーティソフトウェアを同梱または利用する。

## ONNX Runtime

- 場所: 実行ファイルに組み込み (`ort` crate、静的リンク)
- ライセンス: MIT License
- 著作権: Copyright (c) Microsoft Corporation
- URL: https://github.com/microsoft/onnxruntime

## Microsoft DirectML

- 場所: `DirectML.dll` (実行ファイルの隣に同梱)
- ライセンス: MIT License
- 著作権: Copyright (c) Microsoft Corporation
- URL: https://learn.microsoft.com/windows/ai/directml/

## Rust クレート

実行ファイルに組み込まれる Rust クレート (Tauri、rusqlite、image、notify、ureq ほか) は
それぞれのライセンス (MIT / Apache-2.0 など) に従う。版とライセンスの一覧は `Cargo.lock` と
各クレートのメタデータを参照する。

## JavaScript ライブラリ

レンダラーに同梱される React、react-i18next、lucide-react、react-virtuoso などは
それぞれのライセンス (MIT / ISC など) に従う。

## モデル

WD14 Tagger (ConvNeXt v2) は初回のタグ付け時に利用者が取得する。モデルのライセンスは
配布元 (`SmilingWolf/wd-v1-4-convnext-tagger-v2`) に従う。
