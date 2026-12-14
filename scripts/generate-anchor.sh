#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMGSWITCH_TOOL="${IMGSWITCH_TOOL:-/Volumes/Samsung_T5/code/img-switch/engine/scripts/failover_imagegen_tool.py}"
PROMPT_FILE="${1:-$PROJECT_DIR/prompts/anchor.txt}"
SIZE="${2:-1024x1536}"

if [ ! -f "$IMGSWITCH_TOOL" ]; then
  echo "❌ 未找到 IMG Switch 生图脚本: $IMGSWITCH_TOOL"
  echo "   可通过环境变量 IMGSWITCH_TOOL 指定正确路径。"
  exit 1
fi

echo "🎨 通过 IMG Switch 中转站生成 9:16 直播基准底图..."
python3 "$IMGSWITCH_TOOL" generate \
  --prompt-file "$PROMPT_FILE" \
  --name anchor \
  --size "$SIZE" \
  --outdir "$PROJECT_DIR/generated" \
  --force \
  --verbose

LATEST_PNG="$(ls -t "$PROJECT_DIR"/generated/anchor*.png 2>/dev/null | head -n 1 || true)"
if [ -z "$LATEST_PNG" ]; then
  echo "❌ 未找到生成的 anchor PNG 文件"
  exit 1
fi

mkdir -p "$PROJECT_DIR/public/assets"
cp "$LATEST_PNG" "$PROJECT_DIR/public/assets/anchor.png"
echo "✅ 已同步基准底图到: $PROJECT_DIR/public/assets/anchor.png"
echo "   下一步：用该底图作为【首帧 + 尾帧】批量生成动作视频并放入 public/assets/clips/"
