#!/bin/bash
# SQL 日志查看脚本

LOG_DIR="./logs"
TODAY=$(date +%Y-%m-%d)
SQL_LOG="${LOG_DIR}/sql-${TODAY}.log"

# 检查日志文件是否存在
if [ ! -f "$SQL_LOG" ]; then
    echo "错误: SQL 日志文件不存在: $SQL_LOG"
    echo "请确保应用已运行并执行了数据库查询"
    exit 1
fi

# 检查是否安装了 jq
if ! command -v jq &> /dev/null; then
    echo "警告: 未安装 jq，将显示原始 JSON"
    echo "安装 jq: brew install jq (macOS) 或 apt install jq (Linux)"
    echo ""
fi

# 显示菜单
echo "======================================"
echo "SQL 日志查看工具"
echo "======================================"
echo "日志文件: $SQL_LOG"
echo ""
echo "选择查看模式:"
echo "1. 实时查看所有 SQL 查询"
echo "2. 只查看慢查询 (>200ms)"
echo "3. 只查看错误查询"
echo "4. 查看最慢的 10 个查询"
echo "5. 统计查询数量"
echo "6. 查看原始 JSON"
echo ""
read -p "请选择 (1-6): " choice

case $choice in
    1)
        echo "实时查看所有 SQL 查询 (Ctrl+C 退出)..."
        echo ""
        if command -v jq &> /dev/null; then
            tail -f "$SQL_LOG" | jq -r '"\(.timestamp) [\(.level)] \(.fields.elapsed) rows=\(.fields.rows) \(.fields.sql)"'
        else
            tail -f "$SQL_LOG"
        fi
        ;;
    2)
        echo "只显示慢查询..."
        echo ""
        if command -v jq &> /dev/null; then
            cat "$SQL_LOG" | jq -r 'select(.level == "WARN") | "\(.timestamp) \(.fields.elapsed) \(.fields.sql)"'
        else
            grep '"level":"WARN"' "$SQL_LOG"
        fi
        ;;
    3)
        echo "只显示错误查询..."
        echo ""
        if command -v jq &> /dev/null; then
            cat "$SQL_LOG" | jq -r 'select(.level == "ERROR") | "\(.timestamp) ERROR: \(.error)\n  SQL: \(.fields.sql)"'
        else
            grep '"level":"ERROR"' "$SQL_LOG"
        fi
        ;;
    4)
        echo "最慢的 10 个查询..."
        echo ""
        if command -v jq &> /dev/null; then
            cat "$SQL_LOG" | jq -r '"\(.fields.elapsed)\t\(.fields.sql)"' | sort -rn | head -10
        else
            echo "需要安装 jq 才能使用此功能"
        fi
        ;;
    5)
        total=$(wc -l < "$SQL_LOG")
        echo "总查询数量: $total"
        echo ""
        if command -v jq &> /dev/null; then
            info=$(cat "$SQL_LOG" | jq -r '.level' | sort | uniq -c)
            echo "按级别统计:"
            echo "$info"
        fi
        ;;
    6)
        echo "显示原始 JSON (前 20 行)..."
        echo ""
        head -20 "$SQL_LOG" | jq '.' || cat "$SQL_LOG" | head -20
        ;;
    *)
        echo "无效选择"
        exit 1
        ;;
esac
