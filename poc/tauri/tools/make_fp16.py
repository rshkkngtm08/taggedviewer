"""WD14 ConvNeXt v2 の fp32 モデルを fp16 に変換する (PoC 用)。

使い方:
  uv run --with onnx --with onnxconverter-common python poc/tauri/tools/make_fp16.py <fp32.onnx> <out-fp16.onnx>

出力を <モデル置き場>/model-fp16.onnx に置くと、PoC は DirectML で fp16 を使う。
CPU に落ちたときは fp32 (model.onnx など) を使うので、両方置くのがおすすめ。
"""

import sys
from pathlib import Path

import onnx
from onnxconverter_common import float16


def main() -> None:
    if len(sys.argv) != 3:
        print("usage: make_fp16.py <fp32.onnx> <out-fp16.onnx>", file=sys.stderr)
        raise SystemExit(2)
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    model = onnx.load(str(src))
    converted = float16.convert_float_to_float16(model, keep_io_types=True)
    onnx.save(converted, str(out))
    print(f"fp16: {out} ({out.stat().st_size / (1024 * 1024):.1f} MB)")


if __name__ == "__main__":
    main()
