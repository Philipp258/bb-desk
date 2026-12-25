# Desk: checks (principles, constraints, invariants)

A release is reviewed against this file. `npm test` checks what code can check without bb. Commands: COMMANDS.md (skills/desk/SKILL.md is made from it by scripts/sync-skill.sh; they must match).

## What it is
1. Desk keeps its own data in its own SQLite database. bb's threads stay bb's: Desk reads them and sends messages into them. It archives a chat only when the user taps it.
2. Every card belongs to a task. Its question is written once and never changed; only its drawing, priority and place ("For later") can be. A card is never lost: without a task it is refused, with `--new-task` as the way out.
3. Every task has a priority, chosen when it is made. Due date and "comes back" are separate and optional.
4. An answer goes to the card's chat, else the task's, else the chief. A chat counts as gone only on a definite answer from bb. A lookup that fails is shown and retried; it never reroutes.
5. When a responsible chat is archived or deleted, the chief becomes responsible, and the log says so. Without a chief nobody is, and an answer that finds no chat is refused with the reason, not lost.
6. Nothing in Desk works only on one person's setup: folders, chats, models and time zones come from settings or the machine.

## Agents
7. Agents are told what Desk is for and what they can do with it, not how each card must look. This is off until `bb desk setup`.
8. A card shows what is needed to answer it: context, title, the deciding facts, the rest one tap away. No ids, paths or codes on it.
9. When a button sends something to another person, the exact text is on the card. A drawn card that lacks it gets it added by Desk.
10. The user's answers arrive in the chat as their own message, word for word, then a `[Desk]` line naming the card and task.
11. Nothing that waits for the user holds a running turn.

## Inbox
12. One card at a time: priority, then due date, then age. "Later" cards of the task "Self-improvement" come last.
13. The card on screen never changes or moves under the thumb. A card that is no longer waiting is never held on screen.
14. A free text field is on every card and always on screen. "Ask" keeps the card; its reply shows under it.
15. All answer buttons look the same: the app suggests no answer.
16. Answering is one step and can't be sent twice. A refused send opens the card again and says why. An unconfirmed one says it may have arrived.
17. "For later" is not an answer: no message goes out, the card stays open, and nothing reminds the user of it.
18. A button to a page says what the page holds. Long text is folded, except the context and the exact text a button sends.

## Drawn cards and pages
19. They run in a sandboxed frame without access to bb or Desk, except the bridge (answer, save) after a tap.
20. A drawn card never fails blank: empty, broken or frozen, it says so and the plain card is there instead.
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

## Tasks
33. One sign means one thing on every screen.
34. You / Agent hands a task over: it changes hands only when bb took the message to the chat.
35. The notes are one Markdown text the user can edit.

## Knowledge
36. Read-only. It shows everything agents read: notes, rules, skills, and what they are told besides. Keys are masked, files that hold secrets and hidden folders are refused.
37. A missing folder is an empty section, a folder that can't be read is said so.
37a. An HTML page among the notes is one entry with its note (`page: name.html` in the note's header, the file beside it), marked "Page"; the note is behind the (i). A page without a note is still listed; a missing page is said in red. A page's code is never shown as text or searched.
37b. Such a page gets nothing: no login, storage, bb or Desk, no request to anywhere, pictures only from the notes folder. What it brings along runs. A script error, something refused, or a page that doesn't start is said above it.

## Improve
38. Only collecting runs by itself. Cases and changes are written after the user decided them. Desk applies nothing.
39. A finding that went wrong names where: you, setup, tooling, harness or model. A case's stored text is never changed.
40. A case counts only when the user said "right".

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
