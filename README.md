# Desk

One place for you and your agents, as a plugin for [bb](https://getbb.app). Made for the phone first, works on a computer too.

Working with many agents means many chats, and what matters sinks in them. Desk keeps the work apart from the chats: **what you need to decide comes to you as a card, everything that is going on is a task, and a chat is only where an agent works.**

<p>
<img src="docs/images/inbox.png" width="24%" alt="Inbox: one card at a time, with its context, the facts and the answers">
<img src="docs/images/tasks.png" width="24%" alt="Tasks under topics, with who has them and how urgent they are">
<img src="docs/images/task.png" width="24%" alt="One task: where it stands, its cards, its chat">
<img src="docs/images/improve.png" width="24%" alt="Improve: what went well and what went wrong">
</p>

(Screens with made-up data.)

| Tab | What it is for |
|---|---|
| **Inbox** | The cards waiting for you, one at a time: a find, a question, a draft, a result. Each starts with what it is about. Answer with a tap or in your own words, ask on the card, skip it, or put it aside for later. |
| **Chat** | The chats, what works right now on top. The regular jobs and what the chats used are here too. |
| **Tasks** | Everything being tracked, under topics: who has it (you or an agent), how urgent, where it stands. |
| **Knowledge** | What your agents know and are told: your notes, their rules and skills, and what Claude Code and other plugins add. To read. A note can also be an HTML page with drawings, buttons and scripts: put `name.html` beside the note and `page: name.html` in the note's header. It runs sealed off, without the internet. |
| **Improve** | What went well and what went wrong (findings), the cases you made from it, and what was changed. |

The ideas behind it, and a sketch of every screen: [agent-system](https://github.com/Philipp258/agent-system).

## Install

You need bb 0.52 or newer.

```sh
bb plugin install git:https://github.com/Philipp258/bb-desk.git
```

bb asks before it installs: a plugin runs inside the bb server and can read everything in it. Then open **Desk** in bb.

Agents don't know about Desk yet. Choose one chat as the **chief**: the chat you bring things to, and the one that gets what no other chat is responsible for. Tell it:

> Run `bb desk setup` and read the skill desk.

From then on every agent is told what Desk is and how to use it when its next session starts. Try it: ask an agent to put something in your inbox.

## Settings

`bb desk setup` takes `--notes /your/folder` (Markdown notes for Knowledge) and `--rules /your/CLAUDE.md` (the chief's rules). Everything else is in bb's settings under Desk. All of it is optional:

- which chat is the chief, and whether agents are told about Desk
- folders for Knowledge: notes, skills, scripts of regular jobs, projects with rules of their own
- model, effort and permissions for chats started with `bb desk task start` (empty: bb's defaults)
- your own parts for drawn cards
- after how many days a chat leaves "Recent"

## Usage

In the Chat tab: how full the limits of your Claude or Grok plan are, and which tasks, chats and jobs used the tokens. Tokens are counted from the files on this machine; the percentages are an estimate, weighed by price, and the page says so. Without Claude Code or Grok Build the page is empty.

- **Claude's limits** are read through bb, which costs nothing. It doesn't work with every sign-in (not with a long-lived token from `claude setup-token`). Then the page says so, and a setting, off by default, lets Claude Code find out with one tiny call: about 1,000 tokens of the smallest model, at most every 5 minutes and only after new work.
- **Grok's limit** stands only in Grok's own log. Desk opens Grok for a few seconds, without a message, at most every 20 minutes and only after new work.
- **Services paid per use** (OpenRouter, ElevenLabs) show what was spent if you name the files with their keys in the settings. A key goes only to its own service and is never stored or shown.

## For agents

`bb desk --help`, and [COMMANDS.md](COMMANDS.md). Agents get three skills with it: **desk** (the commands), **desk-cards** (drawing a card, with a library of parts), **findings** (what went well or wrong, written so that you can act on it).

**Improve** needs a task for its cards and a chat to talk in: `bb desk task new --title "Self-improvement" --priority later`, then `bb desk improve setup --task task_… --chat thr_…`. Desk doesn't start a job that collects findings. That is an automation in bb you set up yourself; an example is in [agent-system](https://github.com/Philipp258/agent-system).

## Your data

Everything is in a database in bb's data folder (`plugins/desk/data.db`). It reads bb's chats and, for Usage, the files Claude Code and Grok Build keep on the same machine. Desk sends none of this anywhere. For Usage it asks the providers how full your limits are and, if you name key files, OpenRouter and ElevenLabs what was spent (see Usage above).

## Known limits

- Built and used daily by one person, on Linux with Claude Code, on Android (Chrome-based browser) and in bb's Mac app. With bb itself on a Mac it was tried once: all tests, and the screens in Safari's engine and Chromium, without an agent signed in. Other providers and browsers aren't tried.
- English only.
- Usage counts Claude Code and Grok Build. For chats with other agents the Claude view only says how many there were.
- No way to edit notes or rules in Knowledge; that goes through your agents.
- The view "Voice" is for the voice app [Dictate & Delegate](https://github.com/Philipp258/dictate-and-delegate) and stays empty without it.
- `look.py` in the skill desk-cards (a picture of a card before it goes out) needs Python with Playwright.

## Work on it

```sh
npm install
npm run typecheck
npm test
bb plugin build .     # writes dist/, which bb installs from: commit it too
```

[CHECKS.md](CHECKS.md) is what every change is checked against. Try changes on a second bb with its own data folder and ports, not on the one you use.

MIT, see [LICENSE](LICENSE).
