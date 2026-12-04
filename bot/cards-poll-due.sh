#!/bin/sh
# Precheck of the "Cards: Jira and Slack" automation. Exit 0 = this tick runs, 1 = skip.
# Usage: sh cards-poll-due.sh <work start hour> <work end hour> [<minutes between checks in work hours> <minutes outside them>]
# Local time; work days are Monday to Friday. The automation ticks at the shorter of the two
# times; this skips the ticks that come too soon for the longer one.
# When a tick runs, this also moves the poll window: state/cards-since = start of the window the
# run must cover. The run only reads that file (an unattended run cannot write files).
WORK_START=${1:-9}
WORK_END=${2:-19}
WORK_EVERY=${3:-5}
OFF_EVERY=${4:-15}
WORK_DAYS_MAX=5 # 1 = Monday ... 5 = Friday

due() { # due <weekday 1-7> <hour> <seconds since the last check>
  tick=$WORK_EVERY
  [ "$OFF_EVERY" -lt "$tick" ] && tick=$OFF_EVERY
  every=$OFF_EVERY
  if [ "$1" -le "$WORK_DAYS_MAX" ] && [ "$2" -ge "$WORK_START" ] && [ "$2" -lt "$WORK_END" ]; then
    every=$WORK_EVERY
  fi
  # At the shorter time every tick runs. At the longer one a tick may come half a tick early:
  # Orca starts a tick up to a minute late, never at the same second.
  [ "$every" -le "$tick" ] || [ "$3" -ge $((every * 60 - tick * 30)) ]
}

if [ "$1" = "demo" ]; then # self-check: sh cards-poll-due.sh demo
  WORK_START=9 WORK_END=19 WORK_EVERY=5 OFF_EVERY=15
  due 3 10 10 || { echo "FAIL work hours: every tick"; exit 1; }
  due 3 21 900 || { echo "FAIL after hours, 15 minutes on"; exit 1; }
  due 3 21 780 || { echo "FAIL after hours, a tick that came early"; exit 1; }
  due 3 21 600 && { echo "FAIL after hours, 10 minutes on"; exit 1; }
  due 6 11 300 && { echo "FAIL weekend, 5 minutes on"; exit 1; }
  due 5 19 300 && { echo "FAIL end of work day"; exit 1; }
  WORK_EVERY=30 OFF_EVERY=5
  due 3 10 600 && { echo "FAIL work hours longer: 10 minutes on"; exit 1; }
  due 3 10 1800 || { echo "FAIL work hours longer: 30 minutes on"; exit 1; }
  due 6 10 10 || { echo "FAIL weekend shorter: every tick"; exit 1; }
  echo ok
  exit 0
fi

S="$(cd "$(dirname "$0")/.." && pwd)/state"
mkdir -p "$S"
now=$(date +%s)
last=$(cat "$S/cards-last-checked" 2>/dev/null)
d=$(date +%u)
h=$(date +%H); h=${h#0}
due "$d" "${h:-0}" "$((now - ${last:-0}))" || exit 1

[ -n "$last" ] || last=$((now - 900))  # first run: look back 15 minutes
oldest=$((now - 43200))                 # never look back more than 12 hours
[ "$last" -lt "$oldest" ] && last=$oldest
echo "$last" > "$S/cards-since"
echo "$now" > "$S/cards-last-checked"
