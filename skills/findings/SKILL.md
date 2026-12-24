---
name: findings
description: "Creating findings for self-improvement in Desk: what a finding is and why it exists, how to trace how something happened and who or what was responsible, the levels (you, setup, tooling, harness, model), and how to write one so the user can act on it. Use when you collect findings (the daily findings job, a review of sessions the user asks for) or write one by hand."
---

# Creating findings

A finding is one thing that went well (+) or didn't go smoothly (−), kept as it happened. The user goes over findings and decides what becomes a case or a change. So it has to say why it happened, not only what the user saw anyway.

You only collect: no cases, no changes, nothing sent.

## Look for
- The user corrected something, was annoyed, asked twice, or rewrote a draft.
- Something was done wrong first and right later: the best candidates.
- The user asked on a card what something means, or for something that was missing.
- A guess told as a fact, a missed message, work redone, a tool that kept failing, a slow or blocked answer.
- Something clearly went well, and you can see what made it work.

Few and real: only what the user would recognise. Not sure that something went wrong? Leave it out.

## Trace it
Go back from the moment the user noticed to where it really went wrong, in the record: `bb thread log`, the chat's brief (its first message; `bb thread show` names its parent), the rules and skills it had, Desk's cards, reports. Name the chat or job by its title, what it was asked, what it did, and the step that failed: an instruction that said so, one that was missing, a brief that left out the user's words, a tool, a decision of its own. What you couldn't read or check, say so; don't guess.

The level is where it went wrong, not where it showed:
- **you**: the user asked for something, got it, and meant something else, or it could have been said more clearly.
- **setup**: the agents' rules, skills, memory, settings.
- **tooling**: a tool, command or service.
- **harness**: how bb or Desk works. Say whether it's the configuration or the code; the fix differs.
- **model**: the model itself.

If two share it, say both and which came first; `--level` takes one.

## Case candidate?
Propose it, the user decides.
- One wrong judgement with one fact that decides it, and another choice was there: good candidate.
- It failed because it was too hard, or because nearly everything in the context mattered: weak.
- A bug in one tool that gets fixed: weak.

## Card or tab only
Picture the user opening it with no memory of the moment. Is it clear why it happened, and is there something to decide or use? Then it's a card. Otherwise `--no-card` keeps it in the Improve tab.
- Half the search results dropped unread because of one word in the title, by a filter the user had never seen: card.
- A flaw fixed the same day: tab, with what was done in `--how`.
- One wrong guess, not repeated: tab.
- It went well and there's nothing to decide: tab.
- Cause not found: say so, `--unknown "Not traced yet: …"`.
- Several with one cause: one finding.

## No rule in it
Write down what happened and the fact that decided it, never the rule that should follow, in no field, report or note.
- The user won't cross town for a cheap lamp. Not "within 10 km": what decided it is how little the lamp matters.

If the user said themselves that they mean it in general, quote them.

## Write it
To the user as "you", in words they know: no ids, codes or paths.

```
bb desk finding add --mark -|+ --title "…" --what "…" --how "…" --why "…" --proposed "…" [--unknown "…"] [--no-card]
  --level you|setup|tooling|harness|model --where "…" --happened "YYYY-MM-DD HH:MM" --link thr_…#msg=N
  --ref "<chat>:<message or time>"
```
- `--title`: what happened, one short line. `--what`: a few plain lines, the user's words where they matter.
- `--how`: the trace. `--why`: who or what was responsible, and what shows it. `--proposed`: level, case candidate or not, why.
- `--unknown`: what couldn't be read or checked; leave it out if nothing.
- `--level` is required for −. Desk prints each field's name, so don't repeat it in the text.
- `--ref` makes a retry safe; check `bb desk finding list` first.

Desk adds the buttons (Make it a case, Talk about it, Not a case). The answers go to the improvement chat, not to you.
