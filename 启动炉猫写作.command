#!/bin/bash
# ============================================================
#  炉猫写作 Loomout · 一键启动脚本
#  在访达（Finder）里双击本文件即可：
#    自动启动本地服务 → 自动打开浏览器 → 开始写作
#  停止方式：在终端窗口按 Ctrl+C，或直接关闭该窗口
# ============================================================

# ---- 解析真实路径（支持桌面快捷方式/符号链接双击） ----
SELF="$0"
while [ -L "$SELF" ]; do
  LINK="$(readlink "$SELF")"
  case "$LINK" in
    /*) SELF="$LINK" ;;
    *)  SELF="$(dirname "$SELF")/$LINK" ;;
  esac
done
cd "$(dirname "$SELF")"

# ---- 查找 python3（双击启动时 PATH 可能不完整） ----
PY=""
for c in /usr/bin/python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
  [ -x "$c" ] && PY="$c" && break
done
[ -z "$PY" ] && PY="$(command -v python3 2>/dev/null)"
if [ -z "$PY" ]; then
  echo "错误：未找到 python3，请先安装 Python 3。"
  read -n 1 -s -r -p "按任意键退出…"
  exit 1
fi

# ---- 若炉猫写作已在运行，直接打开浏览器 ----
for p in 5180 5181 5182 5183 5184 5185; do
  if curl -s --max-time 1 "http://127.0.0.1:$p/" 2>/dev/null | grep -q "炉猫写作"; then
    echo "炉猫写作已在运行（端口 $p），正在打开浏览器…"
    [ -z "$LOOMOUT_NO_OPEN" ] && open "http://127.0.0.1:$p/"
    exit 0
  fi
done

# ---- 寻找第一个空闲端口 ----
PORT=5180
for p in 5180 5181 5182 5183 5184 5185; do
  if ! lsof -iTCP:$p -sTCP:LISTEN -n -P >/dev/null 2>&1; then
    PORT=$p
    break
  fi
done

URL="http://127.0.0.1:$PORT/"
echo "=============================================="
echo "  炉猫写作 Loomout 正在启动…"
echo "  地址: $URL"
echo "  停止: 按 Ctrl+C 或关闭本窗口"
echo "=============================================="

"$PY" -m http.server "$PORT" --bind 127.0.0.1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null' EXIT INT TERM

sleep 1
[ -z "$LOOMOUT_NO_OPEN" ] && open "$URL"
wait "$SERVER_PID"

echo "服务已停止。"
read -n 1 -s -r -p "按任意键关闭窗口…"
