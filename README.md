# Desk

**An inbox and a task list for you and your AI agents. What needs you comes to you as one card at a time, and the agents carry on with the rest.**

Desk is a plugin for [bb](https://getbb.app), a free, open-source app that runs coding agents such as Claude Code as chats on your own machine and lets you reach them from a browser or phone. Desk is made for the phone first and works on a computer too.

With one agent, a chat is enough. With ten, you have ten chats to read, and the one question that waits for you sits somewhere in the middle of one of them. Close a chat, and what was still open in it is forgotten.

Desk keeps the work apart from the chats:

<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/nouns-dark.svg">
<img src="docs/images/nouns-light.svg" width="620" alt="Chats are where agents work. A task is what is being worked on. A card is how a task reaches you.">
</picture>
</p>

- A **chat** is only where an agent works.
- A **task** is what is being worked on. It says who has it (you or an agent), how urgent it is and where it stands, for days or months, whatever happens to the chat.
- A **card** is how a task reaches you: a find, a question, a draft, a result. You answer it in one step, the answer goes to the agent that asked, and the card is gone. The task stays.

Agents make the tasks and cards themselves, and you can add tasks too. For example, you ask for a used tent, up to €100. It searches while you do something else. Then a card is in your inbox: one tent, its price against your limit, and the exact message that would go to the seller. You tap *Send it*, and the agent carries on.

<p align="center">
<img src="docs/images/inbox.png" width="48%" alt="Inbox: one card at a time, with its context, the facts and the answers">
<img src="docs/images/tasks.png" width="48%" alt="Tasks under topics, with who has them and how urgent they are">
</p>
<p align="center">
<img src="docs/images/task.png" width="48%" alt="One task: where it stands, its cards, its chat">
<img src="docs/images/improve.png" width="48%" alt="Improve: what went well and what went wrong">
</p>

(The app on a phone, with made-up data.)

## What is in it

| Tab | What it is for |
|---|---|
| **Inbox** | The cards waiting for you, one at a time: a find, a question, a draft, a result. Each starts with what it is about. Answer with a tap or in your own words, ask something on the card, go on to the next one, or put it on a list for later. |
| **Chat** | The chats, with those working right now on top. **+** starts a new one, below the chief if you have set one. Also here: the jobs that run on a schedule (bb calls them automations), and how much of your plan the agents have used. |
| **Tasks** | Everything being tracked, grouped under topics such as Home or Work: who has it (you or an agent), how urgent, where it stands. |
| **Knowledge** | What your agents know and are told: your notes, their rules and skills, and what Claude Code and other plugins add. To read, not to edit. |
| **Improve** | How your agents get better: what went well or wrong (findings), the findings you kept as examples to learn from (cases), and what was changed because of them. Empty until you [set it up](#improve). |

The ideas behind it, and a sketch of every screen: [agent-system](https://github.com/Philipp258/agent-system).

## Install

1. **bb**, version 0.52 or newer (`bb --version`). If you don't have it: [getbb.app](https://getbb.app). Sign in to an agent there, and check that a chat with it answers.
2. **Desk.** In a terminal on the machine bb runs on:

   ```sh
   bb plugin install git:https://github.com/Philipp258/bb-desk.git
   ```

   bb asks before it installs: a plugin runs inside bb and can read everything in it. **Desk** then stands in bb's side menu.
3. **The chief.** Choose one chat, a new one or one you have, as the chief: the chat you bring things to, and the one that gets your answers when no other chat has the task. Write in it:

   > Run `bb desk setup`, then read the skill called "desk".

   This makes that chat the chief and turns on that every agent in bb is told about Desk.
4. **Your first card.** Write in the same chat:

   > Put a card in my Desk inbox that asks which of three names I like best for a cat.

   It appears under Inbox. Tap an answer, and the chat gets it.

Chats that were already open learn about Desk when their agent starts anew; new chats know it from the start. Agents you run in a terminal outside bb don't appear in Desk's Chat tab.

To use Desk on your phone, turn on bb's remote access (Settings → Remote access in bb).

## Settings

Nothing here is needed to start. `bb desk setup` can also take:

- `--notes /your/folder`: a folder of Markdown notes to show in Knowledge
- `--rules /your/CLAUDE.md`: the file with the chief's rules, to show there too

In bb's settings, under Desk:

- which chat is the chief, and whether agents are told about Desk (both set by `bb desk setup`)
- more folders for Knowledge: skills, scripts of scheduled jobs, projects with rules of their own
- model, effort and permissions for the chats agents start for a new task (empty: bb's defaults)
- a folder with building blocks of your own for the cards agents draw
- how many days a chat stays in the list "Recent" after you last wrote in it or it had something for you

A note can also be an HTML page with drawings, buttons and scripts: put `name.html` beside the note and `page: name.html` between the `---` lines at its top. The page runs in a sandbox, without the internet.

## Usage

A page in the Chat tab: how full the limits of your Claude or Grok plan are, and which tasks, chats and jobs used them. How full a limit is comes from the provider. How much of it each task used is an estimate, from the tokens in the files on this machine weighed by price. Without Claude Code or Grok Build (xAI's coding agent) the page is empty.

- **Claude's limits** are read through bb, which costs nothing. It doesn't work with every sign-in (not with a long-lived token from `claude setup-token`). Then the page says so, and a setting, off by default, lets Claude Code find out with a tiny call each time: about 1,000 tokens of the smallest model, at most every 5 minutes and only after new work.
- **Grok's limit** can only be read from Grok's own log. Desk opens Grok for a few seconds, without a message, at most every 20 minutes and only after new work.
- **Services paid per use** (OpenRouter, ElevenLabs) show what was spent if you name the files with their keys in the settings. A key goes only to its own service and is never stored or shown.

## For agents

`bb desk --help`, and [COMMANDS.md](COMMANDS.md). Agents get three skills with it: **desk** (the commands), **desk-cards** (drawing a card, with a library of parts), **findings** (what went well or wrong, written so that you can act on it).

## Improve

Improve needs a task for its cards and a chat to talk in. Ask the chief to set it up, or do it yourself:

```sh
bb desk task new --title "Self-improvement" --priority later     # prints the task's id
bb desk improve setup --task task_… --chat thr_…                 # that id, and the id of the chat
```

Findings are collected by a job you set up yourself as an automation in bb; Desk doesn't start one. An example is in [agent-system](https://github.com/Philipp258/agent-system).

## Your data

Everything is in a database in bb's data folder (`plugins/desk/data.db`). It reads bb's chats and, for Usage, the files Claude Code and Grok Build keep on the same machine. None of that content is sent anywhere by Desk. The only requests it makes are for Usage: how full your limits are and, if you name key files, what was spent at OpenRouter and ElevenLabs.

## Known limits

- Built and used daily by one person, on Linux with Claude Code, on Android (Chrome-based browser) and in bb's Mac app. Running bb itself on a Mac was tried once: it installs, the tests pass and the screens work, but no agent was signed in, so agents using Desk there is not tried. Other providers and browsers aren't tried.
- English only.
- Usage counts Claude Code and Grok Build. For chats with other agents Usage only says how many there were.
- No way to edit notes or rules in Knowledge; that goes through your agents.
- A view called "Voice", in the Chat tab, is for the voice app [Dictate & Delegate](https://github.com/Philipp258/dictate-and-delegate) and stays empty without it.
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
