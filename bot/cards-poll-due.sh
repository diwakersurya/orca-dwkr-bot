#!/bin/sh
# Precheck of the "Cards: Jira and Slack" automation. Exit 0 = this 5-minute tick runs, 1 = skip.
# Usage: sh cards-poll-due.sh <work start hour> <work end hour>   (local time, Monday to Friday)
# Work hours: every tick (5 min). Outside them: one tick per quarter hour (15 min).
# When a tick runs, this also moves the poll window: state/cards-since = start of the window the
# run must cover. The run only reads that file (an unattended run cannot write files).
WORK_START=${1:-9}
WORK_END=${2:-19}
WORK_DAYS_MAX=5 # 1 = Monday ... 5 = Friday

due() { # due <weekday 1-7> <hour> <minute>
  if [ "$1" -le "$WORK_DAYS_MAX" ] && [ "$2" -ge "$WORK_START" ] && [ "$2" -lt "$WORK_END" ]; then
    return 0
  fi
  [ $(($3 % 15)) -lt 5 ]
}

if [ "$1" = "demo" ]; then # self-check: sh cards-poll-due.sh demo
  WORK_START=9 WORK_END=19
  due 3 10 7 || { echo "FAIL work hours"; exit 1; }
  due 3 21 0 || { echo "FAIL after hours quarter"; exit 1; }
  due 3 21 5 && { echo "FAIL after hours off-quarter"; exit 1; }
  due 6 11 20 && { echo "FAIL weekend off-quarter"; exit 1; }
  due 6 11 30 || { echo "FAIL weekend quarter"; exit 1; }
  due 5 19 5 && { echo "FAIL end of work day"; exit 1; }
  echo ok
  exit 0
fi

d=$(date +%u)
h=$(date +%H); h=${h#0}
m=$(date +%M); m=${m#0}
due "$d" "${h:-0}" "${m:-0}" || exit 1

S="$(cd "$(dirname "$0")/.." && pwd)/state"
mkdir -p "$S"
now=$(date +%s)
last=$(cat "$S/cards-last-checked" 2>/dev/null)
[ -n "$last" ] || last=$((now - 900))  # first run: look back 15 minutes
oldest=$((now - 43200))                 # never look back more than 12 hours
[ "$last" -lt "$oldest" ] && last=$oldest
echo "$last" > "$S/cards-since"
echo "$now" > "$S/cards-last-checked"
