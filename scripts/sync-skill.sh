#!/bin/sh
# skills/desk/SKILL.md = a header + COMMANDS.md (the one source). Run after changing COMMANDS.md.
# The description stays a double-quoted string: a colon in an unquoted one makes the header invalid, and bb then drops the
# skill and all of Desk's agent instructions. test/skill.test.ts checks it.
set -e
cd "$(dirname "$0")/.."
{
  cat <<'H'
---
name: desk
description: "Desk (bb desk): the user's tasks and topics, the cards in their inbox, which chat works on what. Use when something should reach the user as a card, when a task is created, changes, or is done, when you are responsible for a task, or when a message starting with [Desk] arrives."
---

<!-- Generated from COMMANDS.md by scripts/sync-skill.sh; edit COMMANDS.md. -->

H
  cat COMMANDS.md
} > skills/desk/SKILL.md
