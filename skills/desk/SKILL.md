---
name: desk
description: "Desk (bb desk): the user's tasks and topics, the cards in their inbox, which chat works on what. Use when something should reach the user as a card, when a task is created, changes, or is done, when you are responsible for a task, or when a message starting with [Desk] arrives."
---

<!-- Generated from COMMANDS.md by scripts/sync-skill.sh; edit COMMANDS.md. -->

# Desk: command interface (`bb desk …`)

Plugin id `desk`, command `bb desk`. Every command prints JSON on stdout. A wrong value is refused with the
reason (exit 1, nothing written). `--help` works at every level (`bb desk card new --help`).
"This chat" = the chat the command runs in (`BB_THREAD_ID`); a script outside a chat passes ids explicitly.

Ids: topics are names; tasks `task_…`; cards `card_…`; chats `thr_…`; jobs (bb automations) `auto_…`.
Dates: `YYYY-MM-DD` or `"YYYY-MM-DD HH:MM"`, the user's local time. `""` clears a field.

## Setting up

```
bb desk setup [--chief thr_…] [--tell-agents yes|no] [--notes /abs/folder] [--rules /abs/CLAUDE.md]
```

Run once in the chat that is to be the **chief**: the chat that gets what no other chat is responsible for. From then on
every agent is told about Desk when its next session starts.

## Tasks

```
bb desk task new   --title "…" --priority now|soon|later [--topic "…"] [--parent task_…] [--owner you|agent]
                   [--due DATE] [--back-on DAY] [--stands "…"] [--next "…"] [--next-by you|agent]
                   [--waiting "…"] [--description "…"] [--responsible thr_…|none] [--no-link]
bb desk task start --title "…" --priority now|soon|later --prompt "first message" [same task fields] [--chat-title "…"] [--model …]
                   [--reasoning-level …] [--permission-mode …] [--service-tier …] [--provider …] [--environment env_…]
bb desk task set   [task_…] [any task field]          # default: this chat's task
bb desk task show  [task_…] [--log]
bb desk task list  [--topic "…"] [--owner you|agent] [--done | --all]
bb desk task close [task_…] [--note "…"]             # its open cards close with it
bb desk task reopen task_…
bb desk task result [task_…] --text "…" [--url https://…|/abs/path]
```

- `task new`: the calling chat becomes responsible and is linked to the task (unless `--responsible` or
  `--no-link`). `--priority` is required, set by the agent: low for what the user did not ask for, unless it is something they should know about soon (a security issue found while working on something else). Owner defaults to agent. A topic name is made if new.
  An open task with the same title (any case) in the same topic is refused (code `exists`, naming it): use that
  one. The same holds for `task start` and `card new --new-task`. Import is not affected.
- `task start`: makes the task and spawns its chat in one step: the new chat is a child of the calling chat,
  linked and responsible. Model settings default to Desk's settings, and where those are empty to bb's. bb nests chats at most three levels below a top-level chat; from deeper, bb refuses the child
  ("Parent thread is invalid") and the chat is started at top level in the same project instead, linked and
  responsible, with a `note` in the output saying so. Any other failure makes nothing: the task is taken back and
  the error says why.
- `--notes "…"`: the task's notes, the one text the user reads on its screen (Markdown): a few plain lines on what the task is, understandable without remembering
  anything, then `Now: …`, `Next: …`, `Waiting for: …` lines. They are stored as description, where it stands,
  next step and waiting for; a line left out clears that field. Not together with those four options.
- `--stands` sets "where it stands" and its time; setting it (even unchanged) marks the task current.
  The user reads cards and these lines (where it stands, next, waiting) in the app, so they speak to them as "you". The user
  wants facts, options and what is unknown, not advice. A date on a task is one the user gave or one that is verified.
- Task lines (`--stands`, `--next`, `--waiting`) show no ids, paths or codes (card_…, task_…, thr_…, a listing id); name the thing instead.
- `--next`: the next step.
- Who has it: on the task's screen the user switches it between You and Agent. The task's responsible chat (else the chief)
  gets a message starting with `[Desk]`: "The user handed the task “…” to you: …" or "The user took over the task “…”
  from you: …". The task changes hands once bb took that message, so `task show` says who has it; no need to set
  `--owner` afterwards. `--owner` on `task set` still changes it from a chat.
- `--owner you` + `--due`: a card "<title>: due today" (button Done, which closes the task) appears when due.
- `--back-on DAY`: on that day a card "Back on your list: <title>" appears (button Got it).
- `--waiting "…"`: the task (and its chats in the tree) show as waiting, with that text.

## Scripts that write to a chat

bb records who sent a message by the chat the command runs in. A script outside a chat (a timer, a test that removes
`BB_THREAD_ID`) is recorded exactly like the user typing, and its words then show as the user's in Desk. So either run it from
an agent's chat (keep `BB_THREAD_ID`), or start the message with `[`, e.g. `[night check] …`: Desk shows those as "can't
tell", never as the user's. A message with a send time (`bb thread tell … --send-at`) is noticed by Desk while it waits.

## Cards

```
bb desk card new   --title "…" --context "…" [--task task_… | --new-task "title" --priority now|soon|later [--topic "…"]] [--body "…"] [--option "A" --option "B" …]
                   [--fact "label|detail" …] [--decide "label|detail" …] [--draft "Button|exact text" …] [--priority now|soon|later] [--screen-file /abs/card.html] [--page-file /abs/page.html [--page-label "what it holds"]]
                   [--later] [--responsible thr_…|none]
bb desk card set   card_… [--screen-file /abs/card.html] [--priority now|soon|later|task] [--later | --inbox]   # redraw or reorder an open card, or move it to "For later" and back
bb desk card parts [name]                            # the library of parts for drawn cards; with a name: its example
bb desk card preview --screen-file /abs/card.html --out /abs/out.html [--light]   # as the user would see it, nothing is sent
bb desk card close card_… [--note "…"]
bb desk card show  card_…
bb desk card list  [--task task_…] [--answered]       # default: the user's inbox in their order, then their "For later" list
bb desk card list  --ref "…"                         # every card with that ref, any state, oldest first
bb desk card list  --since 2026-12-21T07:00:00Z [--ref-prefix "…"]   # answered or closed since, oldest first
```

**Visualize it in a rich way, so that it is intuitive to process.** For every card there is a best way to show what it is
about: think of it and draw it. A card has the whole screen between Desk's header line and its footer, and you have the
full freedom of HTML, CSS and scripts (`--screen-file`); the user answers it from within. How, the library of parts, and how to
look at it at the user's phone size: the skill **desk-cards**.

What a card holds: first its context (`--context`), then the title, then the few facts that decide it as short separate lines (each line in `--body`
stays a line), the rest one tap behind it (`--page-file`). Nothing the user can't open or doesn't use as a word: no internal
ids, file paths or reference codes on the card; ids for your own bookkeeping go in `--ref`. Rows the user decides one by one
(`--decide`) need no buttons of their own: the app offers ✓/✕ per row, Send, and "All N: No".

- `--context "…"`: shown first on the card, above the title, as its own muted section: what this is about and
  why it is in front of the user now, in one or two plain sentences, written as if the user remembers nothing of it (nobody has the
  context of every task in mind). E.g. "Your bike search: you said it leaves out too much. These are the seven
  filters it uses now." Plain text, at most 400 characters; it is
  the same for plain cards and cards with an HTML face (the face comes under the title). Every card should have
  one: without it the card is still written, and `card new` says so in `note`.

- Every card belongs to a task. `--task` defaults to this chat's task. `--new-task "title" --priority …`
  makes a new task for the card in the same step (one write: if the card is refused, no task is left behind);
  the new task's responsible chat is the card's. Use it for something that isn't this chat's task (e.g. a
  security issue found while working on something else).
- In a chat with no task and neither `--task` nor `--new-task`: refused, exit 1, error code `no_task`,
  nothing written, and the hint names both ways. The card is never stored without a task. `--responsible` defaults to this chat (a script without a chat:
  the task's responsible chat). `none` = the task's responsible chat, else the chief.
- A responsible chat that is archived or doesn't exist is not stored: the command says so in `note`, and the user's
  answers go to the task's responsible chat, else the chief (`bb desk setup`). The same happens by code when a
  responsible chat is archived later.
- `--option`: buttons, at most 8, each at most 60 characters, not starting with `/` or `$`.
- `--priority now|soon|later`: for this card alone; without it the card has its task's. The user's order: priority, then due
  date, then age. `card new` answers with `order`: the place it got and where that priority came from. Cards of the task
  "Self-improvement" that are "later" come after everything else; one comes earlier when its card or that task was raised
  on purpose. `card set card_… --priority …` changes it, `--priority task` gives it its task's again.
- `--screen-file`: the whole card drawn in HTML (at most 300 KB without its pictures; pictures by absolute path or web
  address, 8 MB each, 40 MB together). Title, context, options and rows are still given: they are what the user can
  answer, and the plain card if the drawing fails. A button in it whose text no option or row has is refused.
- `--arrived "…"`: when the thing itself arrived (a reply that came two days ago, a find), if before the card:
  `YYYY-MM-DD`, `"YYYY-MM-DD HH:MM"` (the user's local time) or an ISO time. Shown as the card's age and used for
  ordering by age; without it the card's own creation time is used. Import key: `"arrived"`.
- Retries are safe: `card new` with a `--ref` that a card still in the user's inbox (open or being answered) already has
  writes nothing and returns that card with `"exists": true`. Once that card is answered or closed, the same ref
  makes a new card.
- `--ref "…"`: a key of the writer's own (e.g. a watch's ledger id, up to 200 characters, not unique). A script
  that wrote cards reads the user's answers back by code: `card list --ref …` or `card list --since … --ref-prefix …`.
  Each card in the output has `state` (open | sending | answered | closed), and when answered `answer` (the
  button label, the user's own words, or the rows as "label: yes/no" lines), `answeredAt` and `answerWentTo`; when
  closed `closedNote` and `closedAt`.
- `--draft "Button label|exact text"` (repeatable): the exact text that button sends to another person (a
  message to a seller, an application); plain `--draft "text"` (no matching label before `|`) is for the whole
  card. Shown on the card next to the buttons, not only on the page behind it. On a card with its own face (`--html-file`)
  the face may show that text instead. Either way the user approves what they read, so the text shown is the exact text
  that goes out. An unanswered card simply stays.
- **"For later"** is a list under the user's inbox: open cards that aren't counted as waiting, don't come up with Next, and of
  which nothing reminds the user; the user opens it when it suits them and answers there as usual. Two ways in:
  - The user taps Later, a button Desk draws on every card (so a card needs no "Later" answer of its own). That isn't an
    answer: no message to you, `state` stays `open`, and `card show` / `card list` have `forLater` (`since`, `by`:
    `user` or the chat). What the user typed or marked stays with the card.
  - `card new --later` puts a card there from the start: for something the user can only do in a certain place or at a
    certain time, and can't just decide.
    Whether that is so is yours to judge, card by card; the inbox is where the user looks on their own.
  Closing works as in the inbox. A question the user asks on such a card, and your reply, stay with it there. `card set --inbox`
  takes a card out again; one the user put there is theirs to take out, unless the user told you to.
- Two kinds of lines, and they look different. Ask of each line: does the user have to answer it?
  - No: `--fact "label|detail"`, plain text, no buttons (what a yes means, a price, what was not checked). At most 30.
  - Yes: `--decide "label|detail"`, each row with ✓ and ✕, the user's answer lists yes or no per row (a group of finds). At
    most 30; labels unique. Never for facts: a list of facts with buttons reads like a form.
  - `--item` is the old name of `--decide` and still works the same; `card new` says so in `note`.
- `--page-label "The four pictures"`: what that page holds, in a few words (at most 60 characters): it is the text of
  the button that opens it. Without it the button shows the page's `<title>` (else its first heading) when that says
  more than the card's title, else "The page behind this card".
- A long `--body` (over 420 characters or 9 lines) is folded behind "Read all", so the buttons stay in view; the
  context and the exact text a button sends are never folded.
- `--page-file`: HTML one tap behind the card (at most 2 MB without its pictures, which are stored apart: 8 MB each, 40 MB together, by absolute path or as data; file on the bb server). In the page, `bb.send(text)`
  answers the card with that text; `bb.save(value)` keeps a JSON value (≤ 16 KB); `bb.sent`, `bb.saved`,
  `await bb.ready()`.
- `--html-file`: the older, smaller form: a face under the title and body, above Desk's own buttons. See "Card faces"
  below. `--screen-file` has the whole screen.
- What a card asks is never changed: to correct it, `card close` and a new card. Its drawing and its priority can be
  (`card set`); the card the user has on screen stays as it is until the user comes back to it.
- The user's answer (button, own words, rows, page) arrives in the responsible chat as their own message: their words, then
  `---` and `[Desk] Answer to your card "…" in task "…". The card has left the inbox. (card_…, task_…)`. A question
  ends with `[Desk] Question on your card "…". (card_…, ask_…, task_…)`. The agent's reply to that
  question message is read back by Desk and shown under the card. The user reads these lines too: names first, ids last.

### Card faces (`--html-file`)

A good card is intuitive and quick to take in: what the user needs to know and doesn't already know, as clearly as
possible; visually rich (photos, links). A face is any HTML (a fragment is enough) and is drawn in the
same sandbox as the pages behind a card: scripts and forms run, it can't reach bb or Desk, it gets bb's colours
(`var(--foreground)`, `--muted-foreground`, `--border`, `--card`, `--success`, `--destructive`…) and fonts, light
or dark as the user has it. Their phone is about 400 px wide.

- Photos go in by address (`<img src="https://…">`), not inline: the face is at most 60 KB. A photo that fails
  to load tries `data-fallback="https://…"` once, then shows "Photo no longer available" (or your
  `data-missing="…"`) in its own space. Photos of classified ads often vanish within days; another size of the same
  photo sometimes still loads.
- The face's height is measured once while it loads and then fixed, so nothing under it moves when a photo
  arrives late. A photo in a box that has its size before it loads (`.k-photo`, or a fixed width and height)
  fills that box; a face that grows after it was fixed scrolls inside its frame.
- Links (`<a href="https://…">`) open outside Desk, which stays where it is.
- A face that comes out empty or broken is said on the card, with what you wrote behind a button.

Desk's parts (CSS classes, all optional; mix them with your own HTML and styles):

| Class | What it is |
|---|---|
| `k-photo` | a photo box with its size reserved (4:3; `style="--ratio:1/1"` for others; `contain` to show it uncut) |
| `k-product` | photo (112 px) left, `k-body` right: `k-title`, `k-price`, `k-meta`, `k-link` |
| `k-hero` | a full-width photo, then text |
| `k-gallery` | photos side by side, swiped sideways |
| `k-finds` | a numbered list (`ul > li`: `k-num`, `k-thumb` with a `k-photo`, `k-body` with `k-top` = title + price) |
| `k-facts` | a `dl` of label / value lines |
| `k-compare` | a table, first column stays when swiped sideways; `td class="best"` marks a cell |
| `k-tag` (`good`, `bad`, `warn`) | a small label |
| `k-note`, `k-warn`, `k-box` | a side note, a warning, a framed block |
| `k-quote` with `k-quote-label` | text going to someone, word for word |
| `k-stack`, `k-row`, `k-muted`, `k-small` | spacing and text helpers |

A product:

```html
<div class="k-stack">
  <div class="k-product">
    <div class="k-photo"><img src="https://…/large.jpg" data-fallback="https://…/small.jpg" alt=""></div>
    <div class="k-body">
      <p class="k-title">Camping chair, green, foldable</p>
      <div><span class="k-price">€12</span> <span class="k-meta">new €35 (per the ad)</span></div>
      <div class="k-meta">Hilltown · 5 km away</div>
      <a class="k-link" href="https://…">Open the ad</a>
    </div>
  </div>
  <div class="k-note">Not known: whether the colour is still sold new.</div>
</div>
```

A list of finds:

```html
<ul class="k-finds">
  <li><span class="k-num">1</span>
    <div class="k-thumb"><div class="k-photo"><img src="https://…" alt=""></div></div>
    <div class="k-body">
      <div class="k-top"><p class="k-title">Tent for four, two rooms</p><span class="k-price">140 €</span></div>
      <div class="k-meta">Lakeside · 30 km · pickup only</div>
      <a class="k-link" href="https://…">Ad</a>
    </div></li>
</ul>
```

Side by side:

```html
<div class="k-compare"><table>
  <thead><tr><th></th><th>1</th><th>2</th></tr></thead>
  <tbody>
    <tr><th></th><td><div class="k-photo" style="--ratio:1/1;width:88px"><img src="https://…" alt=""></div></td>…</tr>
    <tr><th>Price</th><td>€180</td><td class="best">€140</td></tr>
  </tbody>
</table></div>
```

A boat to rent (gallery, facts, the message that would go out):

```html
<div class="k-stack">
  <div class="k-gallery"><div class="k-photo"><img src="https://…" alt=""></div><div class="k-photo"><img src="https://…" alt=""></div></div>
  <dl class="k-facts"><dt>Price</dt><dd>€60 a day</dd><dt>Seats</dt><dd>4</dd></dl>
  <div><div class="k-quote-label">Message to the owner</div><div class="k-quote">Hello …</div></div>
</div>
```

## Chats, topics, jobs, log

```
bb desk chat link   --task task_… [--thread thr_…] [--responsible]   # default: this chat
bb desk chat unlink [--thread thr_…]
bb desk chat show   [--thread thr_…]
bb desk chat old                                                     # for the thread cleanup; changes nothing
bb desk topic list | topic rename "old" "new" | topic remove "name"
bb desk job link auto_… --task task_… | job unlink auto_… | job list
bb desk log [--task task_…] [--limit N]
bb desk problems [--all]
```

- A chat has one task. A chat started under a linked chat gets its task by itself (nearest linked ancestor).
- `chat old` lists the open chats that may be archived (helpers the user never wrote in, some hours after they finished;
  chats the user wrote in, or where bb can't tell who wrote, only after a long quiet time) and, under `keep`, why each other
  one stays.
- Failed runs of a job become cards on the job's task (else on Desk's own task "Regular jobs", topic
  "Agent system"), once per run. Runs from before Desk first looked are not carded.

## The voice app (Chat tab, view "Voice"; optional)

```
bb desk voice show [--days N]                                        # devices, problems, how long the steps take, speech models
bb desk voice log  [--bad] [--kind request|dictation|message|answer|call|problem|alive|chief] [--device ID] [--limit N]
bb desk voice ingest --events '{"v":1,"device":"…","events":[…]}'    # for the app itself
```

- Only if you use [Dictate & Delegate](https://github.com/Philipp258/dictate-and-delegate). Technical data that app (phone and Mac) sends by itself: times, durations, sizes, kinds of
  errors, model, network. Never text, audio or server answers. Kept 90 days.
- `--kind message`: each message once, with all its tries (`message.wait`: from the user's stop until bb had it, or until now
  if it still waits; `lastTry`: the app didn't send that wait, only the last try's time), its text, answer and the
  chief's end. Without `--kind`, every try is a row of its own.
- `--kind chief`: the chief's turns that took a message from the app (from bb, not the app): how long until the turn
  ended, whether it came from a call, and how long the chat was quiet before.
- `ingest` answers `{"ok":true,"new":n,"known":n,"refused":n}`. Only an envelope that isn't readable or
  isn't `v` 1, or has more than 200 events or 200 KB, is refused (exit 1, with the reason); a single event without a usable id, time or kind is left out,
  counted in `refused` and shown as a problem.
  `--events-stdin` works too, but bb's CLI takes at most 16 KiB there.
- A problem still open after 10 minutes makes one message to the chat responsible for the task "Voice app" (else the chief), with everything open; at most one in 6 hours, the same kind on the
  same device at most once in 24 hours.

## Import (the migration)

```
bb desk import --file /abs/import.json --check   # validates with every write rolled back
bb desk import --file /abs/import.json
```

All or nothing: one transaction; any error names the place (`tasks[3] ("Things to buy"): …`) and nothing is
written. Once: on a Desk that already holds tasks (other than Desk's own "Regular jobs") import is refused
(code `not_empty`), because it would make everything again; `--force` imports anyway. `--check` output says
`"check": true, "checked": true, "imported": false` and gives no ids (`"id": null`): nothing was made. The file:

```json
{
  "topics": ["Home", "Music"],
  "tasks": [
    {
      "ref": "buy",
      "title": "Things to buy",
      "topic": "Home",
      "parent": null,
      "owner": "agent",
      "priority": "now",
      "due": null,
      "backOn": null,
      "stands": "The bike rack's seller wants €45. Three new finds are unanswered.",
      "next": "Your answer to the seller",
      "nextBy": "you",
      "waiting": null,
      "description": "Used things from your list.",
      "responsible": "thr_…",
      "state": "open",
      "closeNote": null,
      "chats": ["thr_…"],
      "jobs": ["auto_…"],
      "results": [{ "text": "…", "url": "https://…" }],
      "cards": [
        {
          "title": "Bike rack in Hilltown: seller wants €45",
          "body": "Listed at €50. You offered €40 on 3 May.",
          "options": ["Accept €45", "Offer €42", "Drop it"],
          "items": [],
          "drafts": ["Accept €45|Hello, €45 is fine. When can I pick it up?"],
          "pageFile": "/abs/page.html",
          "ref": "finds:bike-rack-45",
          "arrived": "2026-05-04 18:00",
          "responsible": null
        }
      ]
    },
    { "title": "Bike watch", "parent": "buy", "owner": "agent", "priority": "later" }
  ]
}
```

- Every key except `title` is optional; `priority` defaults to soon here (old items have no judgment to keep). `parent` is a `ref` in the file or an existing `task_…` (any order).
- `responsible` on a task: the chat id, or null (the chief answers). It is stored as given; if that chat is
  archived, Desk hands the task to the chief within 10 minutes (and on the archive event).
- Cards in an import: `responsible` null means the task's responsible chat, else the chief. Unlike `card new`,
  import does not check whether a chat is archived (no bb calls inside the transaction); the reconcile above
  covers it.
- `"state": "done"` imports a closed task (with `closeNote`).

## Self-improvement (Improve tab)

Only collecting runs by itself; cases and changes are made with the user in the improvement chat.

```
bb desk finding add --mark +|- --title "…" [--what "…"] [--how "…"] [--why "…"] [--proposed "…"] [--unknown "…"]
                    [--level you|setup|tooling|harness|model] [--where "Call"]
                    [--happened "2026-12-21 14:05"] [--link thr_…#msg=N|card_…|https://…] [--ref "…"] [--no-card]
bb desk finding set find_… [--title …] [--what …] [--how …] [--why …] [--proposed …] [--unknown …] [--level …]
bb desk finding card --finding find_… [--finding find_… …] [--title …] [--how …] [--why …] [--proposed …] [--unknown …]
bb desk finding list [--limit N]
bb desk case add    --mark +|- --title "…" [--situation "…"] [--fact "…"] [--happened "…"] [--other "…"] [--expected "…"]
                   [--date "30 Oct 2026"] [--level …] [--finding find_… …] [--replaces case_…] [--confirmed]
bb desk case confirm case_… [--no]
bb desk case list
bb desk change log  --title "…" --where "the chief's rules" [--before "…"] --after "…" [--why "…"] [--finding …] [--case …]
bb desk change list
bb desk improve setup [--task task_…] [--chat thr_…]
bb desk improve show
```

- A finding is kept as it happened: + went well, - went wrong or wasn't smooth; a - needs `--level` (who was
  responsible: you = the user, setup = rules/skills/memory/settings, tooling = a tool or service, harness = bb or Desk,
  model). `finding add` also puts a card in the user's inbox (with context) on the self-improvement task; its answers go
  to the improvement chat. A known `--ref` returns that finding and writes nothing.
- The card shows, each on its own line when given: `--how` as "How it happened:", `--why` as "Responsible, and
  why:", `--proposed` as "Proposed classification:", `--unknown` as "Not known:". Its buttons: "Make it a case",
  "Talk about it", "Not a case", and Dismiss (on every card). The Improve tab shows the same lines.
- `--context "…"` on `finding add`/`finding card` replaces the card's fixed first line; `--option "…"` (repeatable)
  gives the card's own choices instead of "Make it a case"/"Not a case" ("Talk about it" and Dismiss stay).
- `finding set` completes or changes an existing finding (same id; Improve shows it at once); a card already in the
  inbox stays as written. `finding card` puts a new card on it and takes its open old card back in the same step;
  with several `--finding` it is one card for all (needs `--title`, and the shared cause in `--how`/`--why`…). The
  findings themselves always stay.
- A case is a finding condensed: the least that still shows the situation, the fact that decides it, what should
  or should not come out. Made with the user; `--confirmed` when the user confirmed it.
- `--situation` is the case itself, word for word what a fresh agent gets; the rest is for the user: `--fact` (what decides
  it), `--happened` (where it went wrong, or what went right), `--other` (what else was possible), `--expected` (what
  should have come out), `--date`. A missing part shows as missing, except `--other` on a + case: nothing went wrong there, so it is
  only shown if given. Older cases that hold these as labelled lines in
  their situation are shown split; their text isn't changed.
- The user answers each case in Improve > Cases: right, not right, talk about it, and can undo. "Right" is only stored. "Not
  right" and "talk about it" reach the improvement chat as the user's message with their words (the chief, if that chat is
  gone), and so does taking them back. Only a case with verdict "right" counts as a case. "Not right" without words asks
  for no new draft; with words, a new draft goes in with `--replaces` (the old one stays readable from it).
- `case list` has per case `verdict` (none | right | not right | talk), `verdict_words`, `verdict_at`, `replaces`,
  `replacedBy`, the parts above, and `text` (the stored situation, unsplit).
- `change log` after a change was applied (the exact text in `--after`, the replaced text in `--before`): it shows
  in Improve's Changelog. Nothing in Improve applies anything by itself.
