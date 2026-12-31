# Desk: checks (principles, constraints, invariants)

A release is reviewed against this file. `npm test` checks what code can check without bb. Commands: COMMANDS.md (skills/desk/SKILL.md is made from it by scripts/sync-skill.sh; they must match).

## What it is
1. Desk keeps its own data in its own SQLite database. bb's threads stay bb's: Desk reads them and sends messages into them. It archives a chat only when the user taps it.
2. Every card belongs to a task. Its question is written once and never changed; only its drawing, priority and place can be. A card is never lost: without a task it is refused, with `--new-task` as the way out.
3. Every task has a priority, chosen when it is made. Due date and "comes back" are separate and optional.
4. An answer goes to the card's chat, else the task's, else the chief. A chat counts as gone only on a definite answer from bb. A lookup that fails is shown and retried; it never reroutes.
5. When a responsible chat is archived or deleted, the chief becomes responsible, and the log says so. Without a chief nobody is, and an answer that finds no chat is refused with the reason, not lost.
6. Nothing in Desk works only on one person's setup: folders, chats, models, names and time zones come from settings or the machine.
6a. What is personal stays outside: in Desk's settings and in the file `agentNotes` names, whose text agents get after Desk's own. If that file can't be read, the last good text stays and the user sees why. An own skill with the name of one of Desk's wins (bb's rule: plugin, then user, then project).
6b. "Not known yet" is never shown as "not set": who the chief is comes a moment after the page (`chiefKnown`). Until then nothing is said about it, and nothing opens an empty chat.

## Agents
7. Agents are told what Desk is for and what they can do with it, not how each card must look. This is off until `bb desk setup`.
8. A card shows what is needed to answer it: context, title, the deciding facts, the rest one tap away. No ids, paths or codes on it.
9. When a button sends something to another person, the exact text is on the card. A drawn card that lacks it gets it added by Desk.
10. The user's answers arrive in the chat as their own message, word for word, then a `[Desk]` line naming the card and task. With what they wrote on a card, that line says how to handle it, so an agent that knows nothing of Desk does it right.
11. Nothing that waits for the user holds a running turn.

## Inbox
12. One card at a time, in a stored order. A new card stands where priority, then due date, then age put it among the others ("later" cards of the task "Self-improvement" last), so it is there at once and without a chief.
12a. The chief hears of every new card with the whole order, and places it (`bb desk card place`); it hears again when a card's priority or its task's due date changed. Without a chief the agents may place cards themselves. If the chief can't be told, the user sees that and Desk tries again.
12b. Every card says in one line why it stands where it does, on the card and in the list of all cards: the words of whoever put it there, or else its priority and due date, and that the chief hasn't placed it yet. The line has a fixed height, so nothing moves when it changes.
12c. The user can move any card in the inbox, with a reason if they like. It stays there: no agent moves it, and no agent moves another card from one side of it to the other if that card was already open when the user made the move. Cards that come later can stand before it. The chief is told once per move, as an example, not as a rule.
12d. A card that came to stand before the one on screen (it is new, or one of the two was moved) comes up with Next. Cards the user left out by opening a later one don't.
13. A card's title, context and answers never change, and nothing moves under the thumb. Its drawing can change: when its agent redraws the card on screen, the new drawing takes the old one's place in one go. What the user filled in, the scroll position and what was unfolded stay, and the status line says that it changed. While the user is typing in the card, the new drawing waits until they leave the field or tap "Show it"; the field at the bottom is never touched. If it has no field for something they wrote, it waits for "Show it" too, and that text then goes into the field at the bottom.
13a. An answer is to the drawing that was on screen: if the agent has redrawn the card since, the message says so.
13b. A card that is no longer waiting is never held on screen.
14. A free text field is on every card and always on screen, with one Send. The words go to the card's chat; the card stays, with them and the reply under it. Its agent decides whether they settle it (`bb desk card done`); Desk never guesses that.
14a. A card that waits only for its agent is not counted, not in Next and not lost: it is listed under "Waiting for a reply", and is back in the inbox with the reply, or with the reason why none comes (not sent, chat stopped, closed, silent, half an hour without a word). It can be answered with its buttons all the time.
14b. `card done` is refused after a tapped answer and after a newer message, and works once: nothing is carried out twice or against the user's last word.
14c. A reply to what the user wrote is never only somewhere to be looked for: when its card is already over, ☰ says "new reply" and it stands on top there, whole, until the user has seen it. The same when the agent stopped after `card done`. The card doesn't come back into the inbox.
14d. What the user wrote and the replies take one line under the card, saying how the newest stands. A tap opens the chat they are in over the card: bb's own chat view, at the user's last message about this card (or its end, saying so, when the message isn't there). Tapping the line again, back or Escape closes it. The card keeps its size and what was filled in, and the chat never opens by itself. A reply counts as seen once it is open.
14e. That chat has no field of its own: the card's field stays under it, so what the user writes there always names the card. What the chat can't show stands under it, for every message on the card: one that waits or wasn't delivered, why no reply comes, and replies added with `bb desk card reply`.
14f. The user's touch ends the search for their message, and nothing that arrives scrolls the chat, except a message they just sent.
15. All answer buttons look the same: the app suggests no answer.
16. Answering is one step and can't be sent twice. A refused send opens the card again and says why. An unconfirmed one says it may have arrived.
17. "For later" is not an answer: no message goes out, the card stays open, and nothing reminds the user of it.
17a. From every card there is a way to its chat, one tap, drawn cards too: the chat its answers go to. It stays after the answer: "Open chat" in the status line, and the list "Answered" (under all cards, and on the empty inbox), where each card leads to the chat its answer went to. A card its agent settled or took back after the user wrote on it stands there too; a tap opens the whole reply. Keys in an answer are hidden there.
18. A button to a page says what the page holds. Long text is folded, except the context and the exact text a button sends.

## Drawn cards and pages
19. They run in a sandboxed frame without access to bb or Desk, except the bridge (answer, save) after a tap.
20. A drawn card never fails blank: empty, broken or frozen, it says so and the plain card is there instead.
20a. The answer buttons of a drawn card scroll with it and never cover its text. When the card goes on below the screen, the edge at the bottom shows it.
21. Whatever the drawing doesn't offer (an option, a row, the page) Desk shows under it. A button naming an answer the card doesn't have is refused when the card is written.
22. Pictures are stored with the card and load in space reserved for them. One that can't be read is refused by name.
23. A card keeps its own copy of the parts it uses: changing a part never changes a card.

## Failing loudly
24. Every failure the user should know shows where it happened and as a red mark in the footer, with the details behind it. No space is taken while there is none.
25. Reads keep the last good data and say how old it is. A problem clears itself when its thing succeeds.
26. One bad item never stops the rest. A failed job becomes a card.
27. Every change to tasks and cards is in the log with who made it.
28. Retries are safe: the same `--ref`, or the same open title in a topic, writes nothing twice.

28a. What the user typed and hasn't sent is kept on the device, in every field, through an update, a reload and a closed app. A text being sent is no longer a draft: the next load asks Desk what became of it and says so. Nothing is ever sent by itself.
28b. What the user types is never cut: a field takes 200,000 characters (titles, topics and the note on closing less, `src/limits.ts`). A longer text is said under the field with by how much, nothing is sent, and the text stays. So no `maxLength` on a field.
28c. Every box that says something went wrong has its ✕ inside and closes with one tap (`ErrorLine` or `AlertBox`, never a plain `role="alert"`). Only a screen that couldn't load has none.

## Chat
29. What works right now is on top, then the chief, then recent chats, then older ones without an end. "The user wrote in it" means their own words; when that can't be told, it is never shown as theirs.
30. The line under a chat is something real (last words, last card or result, its task), never made up.
31. The list answers from Desk's own index, filled in the background; if that is behind, the tab says so.
32. Tokens on the Usage page are counted from Claude Code's and Grok Build's own files, each call once, never estimated. Percentages and columns are weighed by the price list and ⓘ says that this is an estimate; a model without a price is named, not weighed as zero. What isn't counted is said on the page. bb's own token events are not used: they restart with each session.
32a. How full a limit is comes only from the provider, with the time it was read, and is never worked out from tokens. A window that ended shows "–", not 0. Desk asks only after new work, because asking an idle Claude would start a new window. A call that uses the user's plan is made only if the settings allow it.
32b. A source of the Usage page that can't be read is red on the page with the reason, and a problem in the app; the last good reading stays with its age, and the other sources go on. A provider that isn't installed is not an error. Keys come only from the files named in the settings, each goes only to its own service, and none is stored, shown or logged.
32c. A chat's tokens count for the task of its own link, its job's, else that of the nearest chat above it. The chief's link counts for nobody, and inherited links are left out.

32d. A chat started with + is a child of the chief, in its project and folder; while no chief is set it stands on its own. One tap starts one chat, also after a double tap or a lost reply. Its first message counts as the user's, and it takes no task from the chief. A start that failed, or that nobody confirmed, is said with the user's text, and as a red dot on + after leaving the page. Cancel and ‹ land in the chat last open, and the address names it.
32d-1. The new chat's model is one tap: bb's own picker, starting on the default. Nothing chosen: the chat starts exactly as without a picker. A provider that doesn't answer says why in the picker. A provider named in the setting `apartProviders` gets an empty folder of its own, never the chief's, and neither the chief's rules nor `agentNotes`, except for the models named there as trusted, which start like all others; the page says so before the start.
32d-2. Under the title of an open chat stands the model it runs on.
32e. At the top of every open chat: Claude's 5-hour and weekly limits in percent, the same numbers as on the Usage page. Each is a ring that fills up, with the time or weekday it resets; a tap opens that page. Green, amber from 70%, red from 90%, "–" when not known, dimmed when the last reading failed.

## Tasks
33. One sign means one thing on every screen.
34. You / Agent hands a task over: it changes hands only when bb took the message to the chat.
35. The notes are one Markdown text the user can edit.

## Knowledge
36. Read-only. It shows everything agents read: notes, rules, skills, and what they are told besides. Keys are masked, files that hold secrets and hidden folders are refused.
36a. Every skill bb gives agents is there without anyone adding it. A list bb gave while it was starting, or before a skill was added, doesn't stay: "read again" waits for a new one, opening Knowledge corrects it behind the answer.
37. A missing folder is an empty section, a folder that can't be read is said so.
37a. An HTML page among the notes is one entry with its note (`page: name.html` in the note's header, the file beside it), marked "Page"; the note is behind the (i). A page without a note is still listed; a missing page is said in red. A page's code is never shown as text or searched.
37b. Such a page gets nothing: no login, storage, bb or Desk, no request to anywhere, pictures only from the notes folder. What it brings along runs. A script error, something refused, or a page that doesn't start is said above it.

## Improve
38. Only collecting runs by itself. Cases and changes are written after the user decided them. Desk applies nothing.
39. A finding that went wrong names where: you, setup, tooling, harness or model. A case's stored text is never changed.
40. A case counts only when the user approved it. Until then it is a draft. What is stored for an answer never changes with its words (`VERDICT_WORDS`).
40a. Cases are sorted into areas, in one or more ways the user switches between. Desk brings no ways and no areas, in code, guide or tests: they are the user's, and without any the cases are one plain list; an area nothing covers yet is on the screen too. A case has two short titles in the list, clearly apart: what happened, and the general cause. What it tests is inside the opened case; without titles it is the title. An opened case starts with what it tests and what happened, told to the user; the text an agent gets is folded behind it, unchanged. A case can't be added without its areas and these lines.
40b. The filter over the cases never hides the one that is open, and a replaced case is only under "Old versions", never counted as a case.
40e. A case the user doesn't want is taken out, never deleted: gone from the list, the areas and the counts, still there for agents with the reason, and it can come back.
40c. Eval runs show only what was played. Totals are compared only over cases both sides played, within one run; where that isn't so, the screen says it in plain words. A try that didn't finish is counted apart, never as wrong.
40d. A run's screen says how few tries there are, who judged, and how many of its cases the user approved. A failed run is red with its reason; one not heard of for 6 hours is said to be silent. Desk starts no run.

## Voice app (optional)
41. Only technical data, never text: only listed fields are kept, anything else becomes "other".
41a. The marks the voice app adds to a message (`[voice app: call]`, `[voice app: dictated]`, and the older `[hands-free]`, `[via link]`, `[request: …]`) are read in both forms: the message counts as the user's, and the chat list shows it without them.
41b. The time to an answer counts calls only, where the answer is read aloud. To a dictated message it stands in the chat, so when it reached the app says nothing about when the user had it.
41c. `<tell>` and `<insert>` in a text never show on a card or a task, and nothing between them is lost (`untag`).
42. "All right" is said only when nothing is open or waiting, every device was heard lately and no event was lost.
43. A number resting on fewer than 5 measurements is marked.

## Navigation and layout
44. Phone first: 400 px wide, light and dark. It must also hold on a wide screen.
45. Every screen has its own address and is one history entry. Back closes sheets first, never steps through filters or cards, and never leaves Desk by accident. A reload shows the same screen.
46. In bb's Mac app nothing clickable lies in a drag area. Desk's own title bar moves the window over its whole width, on every screen.
46a. The Mac's Back and Forward (and Cmd+[ and Cmd+], also from inside a card's drawing or a page) lead to the screen before and to the screen the user came back from. Forward is grey when there is none. Phone and browsers have neither.
46b. What opens over Desk can be closed. bb's side panel is never under Desk: on a phone it covers the screen with its own hide button, on a wide screen Desk makes room. On a phone back closes a panel, a picture or a menu and nothing else. In the Mac app an outside link opens the normal browser (`openWeb`, never `window.open` directly).
47. No microphone buttons and no notifications.

## Release
48. Building and testing never touch a bb someone uses: a separate instance with its own data folder and ports.
49. A fresh chat really receives Desk's text and skills; a skill's header is valid YAML.
50. `dist/` is rebuilt and committed with the source: bb installs from it.
51. Nothing personal in code, tests, texts, pictures or history.
