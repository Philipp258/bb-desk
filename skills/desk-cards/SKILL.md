---
name: desk-cards
description: "How to draw a card for the user's inbox in Desk as a whole screen in HTML: what it has to show, how it is answered from within, the library of parts (diff, steps, meters, timelines …) and a look at it at phone size. Use whenever you put a card in the inbox, or redraw one."
---

# Drawing a card

Judge what someone who remembers nothing of this needs to see so that it makes sense to them on a phone, and the best way to show it. They usually don't lack facts, they lack the story: you have spent hours in it, and what you call things by now ("the second change", "the failed case") means nothing to them. You have the whole screen between Desk's header line and its footer, with the full freedom of HTML, CSS and scripts. Some examples to get a feel for it:
- "Filter 3: strict mode off, 12 of 40 instead of 5." Right, short, and nobody knows what it is about. "Your bike search skipped good offers, because many sellers leave out the frame size. It now shows those too, marked 'size unknown': 12 offers this week instead of 5." The same facts, told from the start.
- A table with four measured values before and after: they still had to ask whether it got better. One sentence with the answer on the card, the table on the page behind it.
- "Visit this flat?" with eleven facts, each well explained: they decided by two of them, the rent and the noisy road. The other nine belong on the page.
- The user had approved the plan in the morning; the card in the evening began with "Both parts are built". They had approved ten other things in between.
- A changed line in a rule: old and new wording marked in colour, on the card.
- "Use this text?" with the text itself nowhere on the card: it couldn't be answered.
- Twenty decisions after a night's work, in one card with steps and pages: too much; a list of flat cards would have worked better.
- A long text to approve: the gist in view, the rest folds open.
- Something the user had already answered, sent again as a new card: annoying; the answer was there to be carried out.

The parts below are a start: use what fits, change it, or draw your own.

## How it goes

1. First answer the question "what is this, what did you do, and what came out?" in a few plain sentences, as you would in the chat. That is the card's text; the drawing makes it easier to take in and doesn't break it into fragments. Then write it as an HTML file (a fragment is enough) in your thread storage. It shows everything itself: the story, the title, the answers.
2. Look at it: `python3 <this skill's folder>/scripts/look.py /abs/card.html /abs/shot.png` draws it as a phone does (400 px, dark; `--light`; `--tall` for all of it). Open the picture. (It needs Python with Playwright and its Chromium: `pip install playwright && playwright install chromium`.)
3. `bb desk card new --title … --context … --option … --screen-file /abs/card.html`. Title, context, options and rows are given as before: they are what the user answers, and the plain form if the screen fails. An open card is redrawn with `bb desk card set card_… --screen-file …`: same card, same question.
4. Once the card is out: did you draw something another card could use? Make it a part (below). It never holds up a card.

## Answering from within

| In the HTML | What it does |
|---|---|
| `<button data-answer="Exact text of an --option">` | a tap answers the card with it; what stands in the button is up to you (`<span>Keep it<small>what then happens</small></span>`) |
| `data-yes="Row"` and `data-no="Row"` on two buttons, one `<button data-send-rows>` | rows decided one by one (`--decide "Row|…"`); `data-rest="no"` sends unmarked ones as no |
| `<form data-answer-fields>` with named fields and a submit button | the answer is what was filled in, one `label: value` line per field (`data-label`, else the name) |
| `<button data-open-page>` | opens the page behind the card (`--page-file`) |
| `bb.answer(text)`, `bb.decide({"Row": "yes"})`, `bb.save(v)`, `bb.saved`, `await bb.ready()` | the same from a script, after the user's tap |

- What the user fills in or marks is kept until the card is answered, also when you redraw it. The card may be on their screen, with them writing in it, at the moment you redraw it, so:
  - Give every field a name or an id and keep it: that is how the new drawing finds what they wrote. Your new text in a field only shows if they left that field empty or as it was.
  - What a script holds (the step they are at, texts it keeps itself) is only kept if it goes through `bb.save`. The new drawing gets what the old one saved as `bb.saved`. If your script fills fields from it, skip empty texts, or they replace the new text you wrote.
- An answer that isn't on the screen is shown under it by Desk, so nothing is out of reach. Desk's own: the line on top (task, priority, age, Dismiss), and the field for the user's own words with Next at the bottom.
- A text that goes to another person (`--draft`) has to stand on the screen word for word.
- Buttons all look alike: the card suggests no answer.

## What Desk gives every card

- bb's colours as variables (`--foreground`, `--muted-foreground`, `--border`, `--card`, `--background`, `--brand`, `--success`, `--warning`, `--destructive`, `--chart-1` … `--chart-6`) and fonts, dark or light as the user has it.
- Photos and pictures: `<img src="/abs/photo.jpg">` (a file on this server; up to 8 MB each, 40 MB a card) or a web address. They are stored with the card and load one by one. The same on a page (`--page-file`).
- Classes: `k-context` (what it is about, first), `k-h1` (the title), `k-label`, `k-gap`, `k-actions` (the answers, at the end of the card, they scroll with it; `two` puts two side by side), and the older ones in the desk skill (`k-photo`, `k-gallery`, `k-finds`, `k-facts`, `k-compare`, `k-tag` …).
- Links open outside Desk.

## The parts

**Every diff, of code or of text, is the part `k-diff`**, on a card and on the page behind it: `<pre class="k-diff" data-file="shop/cart.py">` with the lines as `git diff` writes them, or old and new text. Give it the change and leave colours, line breaks and indentation to it. A card or page whose own styles use the colours `--diff-added` or `--diff-removed` is refused.

One file each in `parts/` next to this file; `bb desk card parts` lists them, `bb desk card parts diff` prints an example. Using one is writing its class (`k-diff`): Desk writes a copy of the part into the card or its page, so a card never changes when a part does.

A new part is a new file `<name>.md` in your own parts folder (Desk's setting "Your own parts for drawn cards", by default `desk-parts` in bb's data folder; one with the same name replaces Desk's): a title, one line saying what it is for, an example in a `html` block, its `css` and `js` blocks. Everything in it is named `k-<name>…`. The script runs once per card, after the HTML is there. It works from then on, without a release.
