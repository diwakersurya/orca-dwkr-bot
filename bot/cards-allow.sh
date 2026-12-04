#!/bin/sh
# Installed by the Cards plugin (Setup tab) into the bot's home folder, and run by Claude Code
# before each shell command of the bot (a PreToolUse hook in the home's .claude/settings.json).
#
# It lets the bot's own card bookkeeping run without a permission prompt: "bin/card ..." (the card
# store beside this script: by that short name only when the command runs in the bot's home folder,
# by its full path from any folder) and
# "orca bot item ...", alone, chained, or piped into a read-only filter (head, tail, grep, wc, cut, jq).
# About every other command it says nothing, so the bot's normal permission setting decides.
#
# Why a hook and not an allow rule: Orca tells bots to spell its CLI "${ORCA_CLI_COMMAND:-orca}",
# and Claude Code asks about any command with a variable in braces, whatever the allow rules say.
CARDS_HOME="$(cd "$(dirname "$0")/.." && pwd)"
export CARDS_HOME
exec awk '
# One part of the command line (quoted text left out), and the separator before it.
function allowed(part, after,   rest) {
  gsub(/^[ \t]+|[ \t]+$/, "", part)
  if (part == "") return 1
  if (part ~ /^orca[ \t]+bot[ \t]+item[ \t]+(add|set|comment|done|cancel|link|list|show)([ \t]|$)/) { cards = 1; return 1 }
  # bin/card is a relative path: it is the card store only in the home folder of the bot.
  if (at_home && part ~ /^(sh[ \t]+)?(\.\/)?bin\/card[ \t]+(add|repos|find|list|show|set|log|done|drop)([ \t]|$)/) { cards = 1; return 1 }
  # By its full path it is the card store from any folder.
  rest = part
  sub(/^sh[ \t]+/, "", rest)
  if (index(rest, store) == 1 && substr(rest, length(store) + 1) ~ /^[ \t]+(add|repos|find|list|show|set|log|done|drop)([ \t]|$)/) { cards = 1; return 1 }
  return after == "|" && part ~ /^(head|tail|grep|wc|cut|jq)([ \t]|$)/
}
{ input = input $0 "\n" }
END {
  single = sprintf("%c", 39)
  store = ENVIRON["CARDS_HOME"] "/bin/card"
  # The folder the command runs in. Inside the command or its description a quote is escaped, so this key matches only the real one.
  key = "\"cwd\":\""
  at = index(input, key)
  if (at) {
    cwd = substr(input, at + length(key))
    cwd = substr(cwd, 1, index(cwd, "\"") - 1)
    at_home = cwd != "" && cwd == ENVIRON["CARDS_HOME"]
  }
  key = "\"command\":\""
  at = index(input, key)
  if (!at) exit
  json = substr(input, at + length(key))

  # The JSON string -> the command as the shell gets it.
  command = ""; closed = 0; n = length(json)
  for (i = 1; i <= n; i++) {
    c = substr(json, i, 1)
    if (c == "\"") { closed = 1; break }
    if (c == "\\") {
      c = substr(json, ++i, 1)
      if (c == "n") c = "\n"
      else if (c == "t") c = " "
      else if (c != "\"" && c != "\\" && c != "/") exit
    }
    command = command c
  }
  if (!closed) exit

  spelled = "\"${ORCA_CLI_COMMAND:-orca}\""
  while ((at = index(command, spelled))) command = substr(command, 1, at - 1) "orca" substr(command, at + length(spelled))
  # A card never goes to another Orca.
  if (index(command, "--pairing-code") || index(command, "--environment")) exit

  # Walk the line as the shell reads it. Anything that could run something else, write a file or
  # hide a command (an expansion, a redirect, a subshell, a comment) ends with no answer.
  quote = 0; part = ""; after = ""; n = length(command)
  for (i = 1; i <= n; i++) {
    c = substr(command, i, 1)
    if (quote == 1) { if (c == single) quote = 0; continue }
    if (c == "\\") { i++; part = part "_"; continue }
    if (quote == 2) { if (c == "\"") quote = 0; else if (c == "$" || c == "`") exit; continue }
    if (c == single) { quote = 1; part = part c; continue }
    if (c == "\"") { quote = 2; part = part c; continue }
    if (c == "2" && part ~ /[ \t]$/) {
      skip = substr(command, i, 4) == "2>&1" ? 4 : substr(command, i, 11) == "2>/dev/null" ? 11 : 0
      follows = substr(command, i + skip, 1)
      if (skip && (follows == "" || index(" \t;|&\n", follows))) { i += skip - 1; continue }
    }
    if (c == ";" || c == "\n" || c == "|" || c == "&") {
      twice = substr(command, i + 1, 1) == c
      if (c == "&" && !twice) exit
      if (!allowed(part, after)) exit
      after = c; part = ""
      if (twice && (c == "|" || c == "&")) { i++; after = c c }
      continue
    }
    if (index("$`<>(){}#", c)) exit
    part = part c
  }
  if (quote || !allowed(part, after) || !cards) exit
  print "{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"allow\",\"permissionDecisionReason\":\"Card bookkeeping, allowed by the Cards plugin\"}}"
}
'
