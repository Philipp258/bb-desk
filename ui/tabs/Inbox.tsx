// Inbox: the cards waiting for the user, one at a time, in their order (priority, then due date, then age). The user answers
// with a tap, a sentence, the rows of a group, or the card's page; or asks a question right on the card (version A:
// a small chat under it, the card keeps its buttons). Next skips without answering. "All" lists every card by
// title. The card the user is reading doesn't change: it is shown as it was when it came up. A card that is no longer
// waiting (answered elsewhere, taken back) isn't held on screen: the next one shows.
// Later (at the top left of every card, away from its answers and from Next) puts a card in "For later": not counted,
// not in Next, no message to anyone. The list is under the inbox in the sheet of all cards, one tap from the bottom
// bar, and on the empty inbox. A card opened from it is answered as usual; "To inbox" is where Later was.
import { experimental_useSidebarThreads as useSidebarThreads } from "@get-bb/plugin-sdk/app";
import { scrollBeside } from "../mouse.js";
import { Markdown } from "../Md.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AskView, CardFull, CardView, InboxView } from "../../src/views";
import { MAX_WRITTEN } from "../../src/limits.js";
import { AlertBox, ErrorLine, TITLE, TooLong, ago, cn, dueInfo, isLong, when } from "../bits.js";
import { TapError, dropAsk, errText, keepAsk, keptAsks, settleRequest, tapCall, useDeskRpc, useLive, useNav, withTimeout } from "../data.js";
import { loc, locKey } from "../route.js";
import { ChevronDown, ChevronRight, Clock, FileText, Inbox as InboxIcon } from "lucide-react";
import { DueSign, LaterSign, PrioFlag } from "../signs.js";
import { PageFrame, type JsonValue, type Mark, type PageStore } from "../page/Page.js";
import { CardFace } from "../card/CardFace.js";
import { ScreenFrame, type ScreenAnswer } from "../card/ScreenFrame.js";
import { gotStuck } from "../card/stuck.js";
import { leftForDesk } from "../../src/screen";
import { draftIds, dropDraft, joined, readDraft, useDrafts, writeDraft } from "../drafts.js";

type Kept = { text: string; rows: Record<string, "yes" | "no"> };
type Rows = Kept["rows"];
/** What the user typed in a card's field, on this device (ui/drafts.ts), with the card's title for when the card is gone. */
type CardDraft = { text: string; title: string };
const draftOf = (id: string) => readDraft<CardDraft>(`card:${id}`);
const rowsOf = (id: string) => readDraft<Rows>(`rows:${id}`);
/** The card is answered by the user: nothing on it is unsent any more. */
const dropCard = (id: string) => ["card:", "rows:", "screen:", "fields:card:", "pagesent:card:"].forEach((f) => dropDraft(f + id));
/** A text that didn't go out is back in its card's field, before anything typed there since. */
const putBack = (id: string, title: string, text: string) => writeDraft(`card:${id}`, { text: joined(text, draftOf(id)?.text), title });
type Flash = { text: string; tone: "ok" | "info" };

/** One look for every answer button (options, draft buttons, group Send / All N: No, Ask / Send as answer): the app
 * suggests no answer, so no button is stronger than another. Size and layout may differ; outline, weight and colour don't. */
const ANSWER_BTN = "rounded-full border border-foreground/50 px-4 text-sm font-semibold hover:bg-accent disabled:opacity-40";
/** A choice: one full-width row each. */
const CHOICE_ROW = "flex min-h-12 w-full items-center rounded-xl border border-foreground/40 px-4 py-2.5 text-left text-[15px] font-semibold leading-snug hover:bg-accent disabled:opacity-40";

export function Inbox() {
  const rpc = useDeskRpc();
  const nav = useNav();
  const live = useLive((r) => r.call("inboxAll", null) as Promise<InboxView>, [], 20_000);
  /** The cards waiting (not those in For later). */
  const cards = live.data?.waiting;
  /** The card the user opened from For later (or by its address): it is on screen although it isn't waiting. */
  const [openedLater, setOpenedLater] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  /** Cards the user skipped, in the order the user skipped them: they come after the others. Kept for this visit of the app. */
  const [skipped, setSkipped] = useState<string[]>([]);
  // The card on screen is in the address (inbox/<cardId>, ui/route.ts), replaced as the user steps through, so a reload
  // or back from another screen shows the same card. A card's page (inbox/<cardId>/page) is a screen of its own and
  // the list of all cards a sheet: back closes them.
  const here = nav.locOf("inbox");
  const active = nav.tab === "inbox";
  const urlCard = here.rest[0] ?? null;
  const pageFor = urlCard && here.rest[1] === "page" ? urlCard : null;
  /** The sheet of all cards; "later": opened at the For later list. */
  const showAll = active && (here.overlay === "all" || here.overlay === "later");
  const [flash, setFlash] = useState<Flash | null>(null);
  /** The card as it was when it came up (cards never change, but its asks and its presence in the list do). */
  const shown = useRef<CardView | null>(null);
  /** Cards shown in this visit, to say when Next comes round to one again. */
  const seenIds = useRef(new Set<string>());
  // The text the user is typing and the user's ✓/✕ marks are kept per card on this device (ui/drafts.ts): a release, a reload or a
  // closed app doesn't take them.
  useDrafts();
  /** A question being sent: it stays in the field until Desk confirms it, but is no longer an unsent text. */
  const [asking, setAsking] = useState<{ id: string; text: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** Where the card's answer field sits: always on screen, above Next. */
  const [composerSlot, setComposerSlot] = useState<HTMLDivElement | null>(null);
  /** Whether the card goes on below what is on screen: then the answer bar casts a shadow and gets a brighter edge
   * (a sign that it scrolls). Nothing is drawn over the card, so no button looks dimmed or disabled. */
  const [more, setMore] = useState(false);
  const [screenMore, setScreenMore] = useState(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 24);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  });

  /** The last answer the user gave here, while Desk sends it on: its state shows in the fixed status line. */
  const [last, setLast] = useState<Outgoing | null>(null);
  /** Why an answer the user gave here didn't go through, per card: shown on that card when it comes up again. */
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** What became of each answer given here in this visit, as far as this page knows: "pending" (Desk is sending it,
   * or hasn't said yet), "done" (answered or taken back) or "back" (not sent, failed, or bb didn't confirm). Pending
   * and done cards are left out of the queue whatever an older read of the inbox says, so a card the user just answered is
   * never shown again as open; one that is back is marked and comes next, without replacing the card on screen. */
  const [fates, setFates] = useState<Record<string, "pending" | "done" | "back">>({});
  const setFate = (id: string, f: "pending" | "done" | "back" | null) =>
    setFates((x) => {
      const y = { ...x };
      if (f) y[id] = f;
      else delete y[id];
      return y;
    });
  /** When the card on screen came up: taps on its answers in the first moment are ignored, so the second tap of a
   * double tap never answers the card that just replaced the one the user answered. */
  const shownAt = useRef(0);
  const GUARD_MS = 600;
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const say = useCallback((f: Flash) => {
    setFlash(f);
    window.setTimeout(() => setFlash((x) => (x === f ? null : x)), 4500);
  }, []);

  /** The user's order, with skipped cards after the rest (in skip order). */
  /** The inbox as read, without the cards answered here that are pending or done. */
  const inbox = useMemo(() => (cards ? cards.filter((c) => fates[c.id] !== "pending" && fates[c.id] !== "done") : null), [cards, fates]);
  const queue = useMemo(() => {
    if (!inbox) return [];
    const skip = new Map(skipped.map((id, i) => [id, i]));
    return [...inbox.filter((c) => !skip.has(c.id)), ...inbox.filter((c) => skip.has(c.id)).sort((a, b) => skip.get(a.id)! - skip.get(b.id)!)];
  }, [inbox, skipped]);

  /** The user's For later list, without cards just answered here. */
  const later = useMemo(() => (live.data?.later ?? []).filter((c) => fates[c.id] !== "pending" && fates[c.id] !== "done"), [live.data, fates]);
  const byId = (id: string | null) => (id ? (cards?.find((c) => c.id === id) ?? live.data?.later.find((c) => c.id === id)) : undefined);
  // A card in For later is on screen only when the user opened it from there; put there elsewhere, it makes room.
  const found = byId(currentId);
  const liveCurrent = found && (!found.forLater || openedLater === currentId) ? found : undefined;
  /** Where the card on screen last stood in the user's order, for "the next one" once it has left the list. */
  const lastIndex = useRef(0);
  if (liveCurrent && inbox && inbox.includes(liveCurrent)) lastIndex.current = inbox.indexOf(liveCurrent);
  if (liveCurrent) shown.current = liveCurrent; // asks update live; the card itself never changes
  const current = currentId && shown.current?.id === currentId ? shown.current : null;
  const gone = !!current && !!cards && !liveCurrent; // answered or taken back elsewhere
  const readyElsewhere = queue.filter((c) => c.answerReady && c.id !== currentId);
  const laterMark = later.some((c) => fates[c.id] === "back" && c.id !== currentId) ? "back" : later.some((c) => c.answerReady && c.id !== currentId) ? "ready" : null;
  const cameBack = queue.filter((c) => fates[c.id] === "back" && c.id !== currentId);
  /** An answer's outcome, from wherever it is learnt (the tap's reply, asking Desk, the inbox): marks the card, and
   * the status line if it is about that answer. One that came back is read again so it is in the queue at once. */
  const outcome = (id: string, state: Outgoing["state"], extra: { to?: string | null; why?: string } = {}) => {
    const mine = keptAsks().find((k) => k.cardId === id && k.answer);
    // Not delivered (it came back, or the card was taken back first): the user's words are theirs again. Not known: they stay
    // apart until the user says whether it arrived (settleUnsure), or the next load finds out.
    if (state === "sent" || state === "queued") dropCard(id);
    if (mine && (state === "back" || state === "closed")) putBack(id, titles.current[id] ?? "", mine.text);
    if (state !== "sending" && state !== "unsure") dropAsk(id);
    if (!alive.current) return;
    setFate(id, state === "sending" ? "pending" : state === "back" || state === "unsure" ? "back" : "done");
    setLast((l) => (l && l.id === id ? { ...l, ...extra, state, at: Date.now() } : l));
    if (state === "back" || state === "unsure") void live.reload();
  };
  // A pending answer whose card the inbox now lists as unsure (bb didn't confirm it): back.
  useEffect(() => {
    if (!cards) return;
    for (const c of [...cards, ...live.data!.later]) if (fates[c.id] === "pending" && c.unsure) outcome(c.id, "unsure", { to: c.unsure.chat });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards]);
  const titles = useRef<Record<string, string>>({});
  for (const c of [...(cards ?? []), ...(live.data?.later ?? [])]) titles.current[c.id] = c.title;
  /** While an answer is being sent: ask Desk how it went, until bb confirmed it or it came back. Each answer is
   * followed on its own, so one given before the last still comes back marked if it fails. */
  const follow = async (id: string, what: string) => {
    for (let i = 0; i < 40 && alive.current; i++) {
      await new Promise((r) => window.setTimeout(r, i < 4 ? 700 : 1500));
      if (!alive.current) return;
      try {
        const c = (await rpc.call("card", { id, light: true })) as CardFull;
        const to = c.answerTo ?? c.unsure?.chat ?? undefined;
        if (c.state === "answered") return outcome(id, c.answerDelivery === "queued" ? "queued" : "sent", { to });
        if (c.state === "closed") return outcome(id, "closed");
        if (c.unsure) return outcome(id, "unsure", { to });
        if (c.state === "open") {
          const why = c.sendError ?? undefined;
          setErrors((x) => ({ ...x, [id]: `${what} didn't go through${why ? `: ${why}` : "."}` }));
          return outcome(id, "back", { to, why });
        }
      } catch {
        /* a failed read: try again; the line keeps saying it is being sent */
      }
    }
    // Desk never said (about a minute): no longer held out of the queue; the inbox shows it if it is open or unsure.
    if (alive.current) setFate(id, null);
  };

  /** What became of questions kept from an earlier visit (the page closed before Desk confirmed them), per card. */
  const [notices, setNotices] = useState<Record<string, { text: string; red: boolean }>>({});
  const askedBefore = useRef(false);
  useEffect(() => {
    if (!cards || askedBefore.current) return;
    askedBefore.current = true;
    const known = new Set([...cards, ...live.data!.later].map((c) => c.id));
    // Marks and fields kept for a card that is over are worth nothing any more (its text is: Orphan).
    for (const id of new Set([...draftIds("rows"), ...draftIds("screen")]))
      if (!known.has(id))
        rpc.call("card", { id, light: true }).then(
          (c) => ["answered", "closed"].includes((c as CardFull).state) && ["rows", "screen"].forEach((f) => dropDraft(`${f}:${id}`)),
          () => {},
        );
    for (const k of keptAsks()) {
      const card = byId(k.cardId);
      // bb didn't confirm this answer: the card itself asks the user whether it arrived, with the user's words.
      if (k.answer && card?.unsure) continue;
      const it = k.answer ? "Your answer" : "Your question";
      if (!k.answer && card?.asks.some((a) => a.text === k.text && a.at >= k.at - 60_000)) {
        dropAsk(k.cardId); // it is on the card: it arrived
        continue;
      }
      const short = k.text.length > 80 ? `${k.text.slice(0, 79)}…` : k.text;
      const tell = (text: string, red: boolean) => {
        if (card) setNotices((n) => ({ ...n, [k.cardId]: { text, red } }));
        else say({ text, tone: "info" });
      };
      const backInField = () => putBack(k.cardId, card?.title ?? "", k.text);
      (Date.now() - k.at > 6 * 86_400_000 ? Promise.reject(new TapError("maybe-sent", "it was being sent days ago, and Desk no longer knows whether it arrived.")) : settleRequest(rpc, k.requestId, () => {}, 10 * 60_000))
        .then(() => {
          // Desk took the answer before the page closed; whether bb delivered it is followed like any other.
          if (k.answer) return void follow(k.cardId, it);
          dropAsk(k.cardId);
          tell(`Your question “${short}” reached Desk before the page closed.`, false);
          void live.reload();
        })
        .catch((e) => {
          if (e instanceof TapError && e.outcome === "not-sent") {
            dropAsk(k.cardId);
            backInField();
            tell(`${it} “${short}” was not sent: the page closed before it reached Desk. It is back in the field.`, true);
          } else if (e instanceof TapError && e.outcome === "failed") {
            dropAsk(k.cardId);
            backInField();
            tell(`${it} “${short}” didn't go out: ${e.message} It is back in the field.`, true);
          } else {
            // May have gone out (or Desk can't be asked): said with all of the user's words, not put back, so it isn't sent
            // twice. Said again at the next load, until something on this card has gone through.
            tell(`${it} “${k.text}”: ${e instanceof Error ? e.message : String(e)}`, true);
          }
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!cards]);

  // First card once loaded, or when the inbox had been empty (unless the address names one).
  useEffect(() => {
    if (!currentId && queue[0] && (!urlCard || urlSeen.current === urlCard)) go(queue[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, queue]);

  /** The next card: one whose answer is ready first, else the next in order (skipped ones last). */
  const pickNext = useCallback(
    (from: string | null, skipping: boolean) => {
      const nowSkipped = skipping && from ? [...skipped.filter((x) => x !== from), from] : skipped;
      if (skipping && from) setSkipped(nowSkipped);
      const rest = queue.filter((c) => c.id !== from);
      const back = rest.find((c) => fates[c.id] === "back");
      if (back) return back.id;
      const ready = rest.find((c) => c.answerReady);
      if (ready) return ready.id;
      const fresh = rest.filter((c) => !nowSkipped.includes(c.id));
      if (fresh.length) {
        // The next one after this card in the user's order (priority, due, age; not the queue, where skipped cards sit at
        // the end), wrapping round. (Was: after answering a card the user had skipped, it went back to card 1.)
        const order = inbox ?? queue;
        const i = order.findIndex((c) => c.id === from);
        // Already gone from the list (answered, or the reply came late): the one now in its place.
        const k = Math.min(lastIndex.current, order.length);
        const after = i >= 0 ? [...order.slice(i + 1), ...order.slice(0, i)] : [...order.slice(k), ...order.slice(0, k)];
        return (after.find((c) => fresh.some((f) => f.id === c.id)) ?? fresh[0]!).id;
      }
      // Everything left was skipped: the one skipped longest ago.
      const oldest = nowSkipped.find((id) => rest.some((c) => c.id === id));
      return oldest ?? rest[0]?.id ?? null;
    },
    [inbox, queue, skipped, fates],
  );
  /** Shows a card (Next, after an answer, a pick from the list): the address follows without a new history entry. */
  const go = (id: string | null) => {
    if (id !== currentId) keepOnLeave();
    // Opened from the list (or the undo of taking one out): it may show although it isn't waiting.
    setOpenedLater(id && live.data?.later.some((c) => c.id === id) ? id : null);
    if (id && id !== currentId && seenIds.current.has(id) && inbox?.some((c) => c.id === id) && inbox.every((c) => seenIds.current.has(c.id)))
      say({ text: `Round again: you have seen all ${inbox.length} cards; this one is still open.`, tone: "info" });
    show(id);
    if (!active) return nav.remember(loc("inbox", id ? [id] : []));
    const to = loc("inbox", id ? [id] : []);
    if (here.overlay) nav.closeOverlay(to);
    else if (locKey(to) !== locKey(here)) nav.go(to, { replace: true });
  };
  const show = (id: string | null) => {
    if (id !== currentId) {
      scroller.current?.scrollTo({ top: 0 });
      shownAt.current = performance.now();
      setScreenMore(false);
    }
    urlSeen.current = id;
    setCurrentId(id);
  };
  // The address changed by itself (back, forward, a reload, a link, a card opened from a task): it shows that card.
  // A card no longer in the inbox is said so, and the next one shows instead.
  const urlSeen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!cards || urlCard === urlSeen.current) return;
    urlSeen.current = urlCard;
    if (!urlCard) return;
    const named = byId(urlCard);
    if (named) {
      setOpenedLater(named.forLater ? urlCard : null);
      if (urlCard !== currentId) {
        scroller.current?.scrollTo({ top: 0 });
        shownAt.current = performance.now();
        setCurrentId(urlCard);
      }
    } else if (urlCard !== currentId || !shown.current) {
      say({ text: "That card is no longer in the inbox.", tone: "info" });
      const nextId = queue[0]?.id ?? null;
      setCurrentId(nextId);
      if (active) nav.go(loc("inbox", nextId ? [nextId] : []), { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlCard, !!cards]);
  const next = () => {
    setMoved(null);
    go(pickNext(currentId, !shown.current?.forLater));
  };

  /** What the user typed or marked on a card right now. */
  const keptNow = (c: CardView): Kept => ({ text: draftOf(c.id)?.text ?? c.kept?.text ?? "", rows: rowsOf(c.id) ?? c.kept?.rows ?? {} });
  /** Kept with the card in Desk now, so it is there on the user's other device too: this device's copy would only get old. */
  const keptInDesk = async (id: string, k: Kept) => {
    await live.reload();
    if (draftOf(id)?.text === k.text) dropDraft(`card:${id}`);
    if (JSON.stringify(rowsOf(id)) === JSON.stringify(k.rows)) dropDraft(`rows:${id}`);
  };
  /** A card in For later can lie there for days: what the user typed or marked on it since is kept with it when the user leaves it. */
  const keepOnLeave = () => {
    const c = current;
    if (!(c?.forLater || c?.kept) || !liveCurrent || fates[c.id]) return;
    const k = keptNow(c);
    if (JSON.stringify(k) === JSON.stringify(c.kept ?? { text: "", rows: {} })) return;
    withTimeout(rpc.call("cardLater", { id: c.id, later: !!c.forLater, kept: k }), 20_000, "keeping what you wrote")
      .then(() => keptInDesk(c.id, k))
      .catch((e) => alive.current && say({ text: `What you wrote on “${c.title.slice(0, 40)}” is only kept on this device: ${errText(e)}`, tone: "info" }));
  };
  /** The card the user just put in For later: the status line says so and takes it back out with one tap. */
  const [moved, setMoved] = useState<{ id: string; title: string; at: number } | null>(null);
  const [moving, setMoving] = useState(false);
  const movingNow = useRef(false);
  /**
   * Later / To inbox. Not an answer. The card moves only once Desk has done it: until then, and if it fails, it stays
   * where it is, with the reason on it.
   */
  const move = async (card: { id: string; title: string }, toLater: boolean) => {
    const onScreen = current?.id === card.id ? current : null;
    // The second tap of a double tap lands on the card that just came up: ignored.
    if (movingNow.current || (onScreen && performance.now() - shownAt.current < GUARD_MS)) return;
    movingNow.current = true;
    setMoving(true);
    setErrors(({ [card.id]: _old, ...x }) => x);
    const kept = onScreen ? keptNow(onScreen) : null;
    try {
      await withTimeout(rpc.call("cardLater", { id: card.id, later: toLater, ...(kept ? { kept } : {}) }), 20_000, toLater ? "putting it in For later" : "putting it back in the inbox");
      if (!alive.current) return;
      setMoved(toLater ? { id: card.id, title: card.title, at: Date.now() } : null);
      setFlash(null);
      if (!toLater) {
        frozen.current = null;
        if (onScreen) shownAt.current = performance.now();
        else backTo.current = card.id;
      }
      await (kept ? keptInDesk(card.id, kept) : live.reload());
    } catch (e) {
      const why = `Couldn't ${toLater ? "put this card in For later" : "put this card back in the inbox"}: ${errText(e)}`;
      if (onScreen) setErrors((x) => ({ ...x, [card.id]: why }));
      else say({ text: why, tone: "info" });
      void live.reload();
    } finally {
      movingNow.current = false;
      if (alive.current) setMoving(false);
    }
  };
  /** Taken back with Undo: shown again once the inbox is read. */
  const backTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!live.data) return;
    if (backTo.current && cards!.some((c) => c.id === backTo.current)) {
      const id = backTo.current;
      backTo.current = null;
      go(id);
    }
    // Opened from the list and now waiting again: no longer "opened from For later".
    if (openedLater && !live.data.later.some((c) => c.id === openedLater)) setOpenedLater(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.data]);
  // A card that left the inbox (answered elsewhere, taken back) makes room for the next one, before anything is drawn,
  // also while the user is in another tab. Two things wait: the list of all cards is open over it (it would close), and its
  // page, when the user answered from there themselves (it says so there).
  const sentFromPage = useRef(new Set<string>());
  const leaving = gone && !showAll && !(pageFor === currentId && sentFromPage.current.has(pageFor!));
  useLayoutEffect(() => {
    if (leaving) go(pickNext(currentId, false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving, currentId]);

  /**
   * The user's answer to a card: the next card shows on the tap itself. Desk records the answer (one per card, sent once by
   * its request id) and sends it on; the status line says how it went. If Desk didn't take it (not sent, failed) the
   * card is back in the queue, marked and next, with the reason on it; the card on screen never changes.
   */
  const submit = (card: CardView, a: Answer, what: string): boolean => {
    // The second tap of a double tap, landing on the card that just came up: ignored.
    if (performance.now() - shownAt.current < GUARD_MS) return false;
    // Known to be offline before the tap: nothing is sent, and the card stays where it is, saying so.
    if (!navigator.onLine) {
      setErrors((x) => ({ ...x, [card.id]: `${what}: you're offline, nothing was sent. The card stays open.` }));
      return false;
    }
    const title = card.title.length > 50 ? `${card.title.slice(0, 49)}…` : card.title;
    setErrors((x) => {
      const y = { ...x };
      delete y[card.id];
      return y;
    });
    // The user's words from the field: from here on they are being sent, no longer an unsent text (the next load asks Desk).
    const words = a.kind === "text" ? a.text : a.kind === "dismiss" ? a.reason : undefined;
    const typed = draftOf(card.id)?.text ?? card.kept?.text ?? "";
    const own = words && words === typed.trim() ? keepAsk(card.id, typed, true) : undefined;
    if (own) dropDraft(`card:${card.id}`);
    setFate(card.id, "pending");
    setFlash(null);
    setMoved(null);
    setLast({ id: card.id, title, what, to: null, state: "sending", later: !!card.forLater, at: Date.now() });
    go(pickNext(card.id, false));
    tapCall<CardView>(rpc, (requestId) => rpc.call("cardAnswer", { id: card.id, answer: a, requestId }), { ms: 40_000, what: "sending the answer", status: () => {}, requestId: own })
      .then((r) => {
        const to = r.answerTo ?? null;
        if (r.state === "answered") {
          outcome(card.id, r.answerDelivery === "queued" ? "queued" : "sent", { to });
        } else {
          outcome(card.id, "sending", { to });
          void follow(card.id, what);
        }
      })
      .catch((e: unknown) => {
        // Not taken (or not known): the card is still in the inbox. It is back at once (marked, next), with what is known.
        const maybe = e instanceof TapError && e.outcome === "maybe-sent";
        const msg = e instanceof TapError ? e.message : errText(e);
        const why = e instanceof TapError && e.outcome === "failed" ? `didn't go through: ${msg}` : msg;
        setErrors((x) => ({ ...x, [card.id]: maybe ? `${msg}${own ? ` You wrote: “${typed}”` : ""}` : `${what}: ${why}` }));
        outcome(card.id, maybe ? "unsure" : "back", { why: msg });
      })
      .finally(() => void live.reload());
    return true;
  };

  // Seen: an answer ready on the card on screen is seen once it shows.
  const seenSent = useRef(new Set<string>());
  useEffect(() => {
    if (!current || !current.answerReady) return;
    const k = `${current.id}:${current.asks.length}`;
    if (seenSent.current.has(k)) return;
    seenSent.current.add(k);
    rpc.call("cardSeen", { id: current.id }).catch(() => seenSent.current.delete(k));
  }, [current, rpc]);

  useEffect(() => {
    if (currentId) seenIds.current.add(currentId);
    if (currentId && fates[currentId] === "back") {
      // a card that came back is unmarked once the user sees it; the line about it is no longer news (the card says why)
      setFate(currentId, null);
      setLast((l) => (l && l.id === currentId ? null : l));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);
  // A line saying an answer arrived is cleared after a while: it isn't news any more.
  useEffect(() => {
    if (!last || (last.state !== "sent" && last.state !== "queued" && last.state !== "closed")) return;
    const t = window.setTimeout(() => setLast((l) => (l === last ? null : l)), 8000);
    return () => window.clearTimeout(t);
  }, [last]);


  /** Where it stands in the user's order (priority, due, age): fixed for a card, whatever was skipped. */
  // "card N of M" as it was when the card came up: like the rest of the card, it doesn't change under the user.
  const frozen = useRef<{ id: string; position: number; total: number } | null>(null);
  if (current && inbox && frozen.current?.id !== current.id) frozen.current = { id: current.id, position: inbox.findIndex((c) => c.id === current.id) + 1, total: queue.length };
  const position = current && frozen.current?.id === current.id ? frozen.current.position : 0;
  const total = queue.length;
  const text = !current ? "" : asking?.id === current.id ? asking.text : (draftOf(current.id)?.text ?? current.kept?.text ?? "");
  const setText = (v: string) => {
    if (!current || asking?.id === current.id) return;
    // Emptied by the user: gone, unless Desk keeps an older text with the card, which must not come back.
    if (v || current.kept?.text) writeDraft(`card:${current.id}`, { text: v, title: current.title } satisfies CardDraft);
    else dropDraft(`card:${current.id}`);
  };

  // Text on a card that left the inbox without an answer from here (taken back, answered elsewhere): the card is gone,
  // the user's words are shown until the user copies or drops them. Worked out only when another card comes up, so nothing above the
  // bar moves while the user reads.
  const [orphans, setOrphans] = useState<string[]>([]);
  useLayoutEffect(() => {
    if (!cards) return;
    const known = new Set([...cards, ...live.data!.later].map((c) => c.id));
    setOrphans(draftIds("card").filter((id) => !known.has(id) && fates[id] !== "pending" && id !== currentId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, !!cards]);
  const orphan = orphans.find((id) => draftOf(id)?.text.trim());

  if (pageFor && current && current.id === pageFor) return <CardPage cardId={pageFor} title={current.title} onSent={() => sentFromPage.current.add(pageFor)} onArrived={() => (dropCard(pageFor), dropAsk(pageFor))} onBack={() => nav.up(loc("inbox", [pageFor]))} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col" onWheel={nav.wide ? (e) => scrollBeside(e, scroller.current) : undefined}>
    <div className={cn("relative flex min-h-0 flex-1 flex-col", nav.wide && "mx-auto w-full max-w-2xl border-x")}>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!cards ? (
          <div className="p-8 text-center text-sm text-muted-foreground">{live.error ? "" : "Loading…"}</div>
        ) : !current ? (
          <Empty later={later} onPick={go} />
        ) : (
          <CardScreen
            key={current.id}
            card={current}
            position={position}
            total={frozen.current?.id === current.id ? frozen.current.total : total}
            text={text}
            setText={setText}
            onAsking={(q) => setAsking(q === null ? null : { id: current.id, text: q })}
            composerSlot={composerSlot}
            notice={errors[current.id] ? { text: errors[current.id]!, red: true } : (notices[current.id] ?? null)}
            onAnswer={(a, what) => submit(current, a, what)}
            initialRows={rowsOf(current.id) ?? current.kept?.rows}
            moving={moving}
            onMove={() => void move(current, !current.forLater)}
            onRows={(r) => {
              if (JSON.stringify(r) !== JSON.stringify(rowsOf(current.id) ?? current.kept?.rows ?? {})) writeDraft(`rows:${current.id}`, r);
            }}
            onAnswered={(c, what) => {
              const t = current.title.length > 50 ? `${current.title.slice(0, 49)}…` : current.title;
              // Recorded: the card leaves now; Desk sends it on, and the status line says how that went.
              const st: Outgoing["state"] = c.state === "answered" ? (c.answerDelivery === "queued" ? "queued" : "sent") : "sending";
              setFlash(null);
              setFate(c.id, st === "sending" ? "pending" : "done");
              setLast({ id: c.id, title: t, what, to: c.answerTo ?? c.unsure?.chat ?? null, state: st, later: !!current.forLater, at: Date.now() });
              if (st === "sending") void follow(c.id, what);
              go(pickNext(current.id, false));
              void live.reload();
            }}
            onOpenPage={() => nav.push(loc("inbox", [current.id, "page"]))}
            onMore={setScreenMore}
            reload={live.reload}
          />
        )}

      </div>
      {/* Below the card, not above it: a failed read must not move the card the user is reading. */}
      {live.error ? (
        <AlertBox closeKey={live.error} className="shrink-0 border-t border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive">
          Couldn't read the inbox: {live.error}
          {cards && live.loadedAt ? ` (showing what was read ${ago(live.loadedAt) === "just now" ? "just now" : `${ago(live.loadedAt)} ago`})` : ""}. It tries again by itself.
        </AlertBox>
      ) : null}
      {orphan ? <Orphan key={orphan} draft={draftOf(orphan)!} onDrop={() => dropDraft(`card:${orphan}`)} /> : null}
      {/* One line of fixed height, always there: a short note, or how the user's last answer is going. Its text changes
          (being sent → reached / queued / came back) without moving anything. */}
      <StatusLine flash={flash} last={last} chief={nav.chief} moved={moved} onUndo={() => moved && void move(moved, false)} busy={moving} />
      {/* One bar: All, the answer field, Next in one row while the user isn't typing; while the user types (or has text), the
          field takes the full width above All and Next. The field is always the same element (focus is kept), and
          All / Next keep focus in it on tap, so nothing jumps between the user's press and their release. */}
      <div className={cn("relative z-10 flex shrink-0 flex-wrap items-end gap-2 border-t bg-card px-2 py-2", (more || screenMore) && "border-t-foreground/30 shadow-[0_-10px_14px_-6px_rgba(0,0,0,0.55)]")}>
        <button type="button" className="order-1 min-h-10 shrink-0 rounded-full border px-3 text-sm font-medium hover:bg-accent disabled:opacity-40" disabled={!total && !later.length} onMouseDown={(e) => e.preventDefault()} onClick={() => nav.openOverlay("all")} aria-label={`All cards (${total})`}>
          ☰ {position ? `${position}/${total}` : total}
        </button>
        {later.length ? (
          <button type="button" className="relative order-1 flex min-h-10 shrink-0 items-center gap-1 rounded-full border px-2.5 text-sm font-medium text-muted-foreground hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => nav.openOverlay("later")} aria-label={`For later (${later.length})${laterMark === "back" ? ", a card came back" : laterMark ? ", an answer is ready" : ""}`}>
            <Clock className="size-4" /> {later.length}
            {laterMark ? <span className={cn("absolute -right-0.5 -top-0.5 size-2.5 rounded-full", laterMark === "back" ? "bg-red-600" : "bg-blue-600")} /> : null}
          </button>
        ) : null}
        <div ref={setComposerSlot} className={cn("order-2 min-w-0 flex-1 focus-within:order-first focus-within:basis-full", text.trim() && "order-first basis-full")} />
        <span className="relative order-3 ml-auto shrink-0">
          <button
            type="button"
            className="flex min-h-10 min-w-14 items-center rounded-full border border-foreground px-3 text-sm font-semibold hover:bg-accent disabled:opacity-40"
            disabled={!current || (!current.forLater && total <= 1)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={next}
            title={current?.forLater ? "To the cards waiting; this one stays in For later" : "Skip this card for now; it stays in the inbox"}
          >
            <ChevronRight className="mx-auto size-5" aria-label="Next" />
          </button>
          {/* On Next's edge, outside the layout: Next never moves when it comes or goes. */}
          {cameBack.length ? (
            <span className="pointer-events-none absolute -top-2.5 right-1 whitespace-nowrap rounded-full bg-red-600 px-1.5 py-px text-[10px] font-semibold leading-tight text-white" role="status">
              card came back
            </span>
          ) : readyElsewhere.length ? (
            <span className="pointer-events-none absolute -top-2.5 right-1 whitespace-nowrap rounded-full bg-blue-600 px-1.5 py-px text-[10px] font-semibold leading-tight text-white" role="status">
              answer ready
            </span>
          ) : null}
        </span>
      </div>
      {showAll ? (
        <AllCards
          cards={queue}
          later={later}
          atLater={here.overlay === "later"}
          current={currentId}
          skipped={skipped}
          onPick={(id) => {
            setMoved(null);
            go(id);
          }}
          onClose={() => nav.closeOverlay()}
        />
      ) : null}
    </div>
    </div>
  );
}

type Outgoing = { id: string; title: string; what: string; to: string | null; state: "sending" | "sent" | "queued" | "back" | "unsure" | "closed"; why?: string; later?: boolean; at: number };

/** What the user had typed on a card that is no longer in the inbox. */
function Orphan({ draft, onDrop }: { draft: CardDraft; onDrop: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.text);
      setCopied("Copied");
    } catch {
      // Not allowed here: selected, so the user can copy it themselves.
      const s = window.getSelection();
      if (box.current && s) s.selectAllChildren(box.current);
      setCopied("Selected");
    }
  };
  return (
    <div role="status" className="shrink-0 border-t bg-amber-500/10 px-3 py-2 text-sm">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">Your text, not sent. Its card is gone{draft.title ? `: “${draft.title}”` : ""}</span>
        <button type="button" className="min-h-9 shrink-0 rounded-full border border-foreground/40 px-3 text-xs font-semibold hover:bg-accent" onClick={() => void copy()}>
          {copied ?? "Copy"}
        </button>
        <button type="button" className="min-h-9 min-w-9 shrink-0 rounded-full text-base hover:bg-accent" onClick={onDrop} aria-label="Drop this text">
          ✕
        </button>
      </div>
      <div ref={box} className="max-h-24 select-text overflow-y-auto whitespace-pre-wrap break-words">{draft.text}</div>
    </div>
  );
}

/** The fixed status line above the answer bar (one line, fixed height, cut with … ; nothing under it ever moves). */
function StatusLine({ flash, last, chief, moved, onUndo, busy }: { flash: Flash | null; last: Outgoing | null; chief: string; moved: { title: string; at: number } | null; onUndo: () => void; busy: boolean }) {
  const chat = (to: string | null) => (to === chief ? "the chief" : "its chat");
  let text = "";
  let tone = "text-muted-foreground";
  const next = last?.later ? "it's still in For later" : "card is next";
  // An answer that came back is said first: it is the news.
  const trouble = !!last && (last.state === "back" || last.state === "unsure") && last.at > (moved?.at ?? 0);
  if (moved && !flash && !trouble)
    return (
      <div className="flex h-6 shrink-0 items-center gap-2 px-3 text-xs font-medium text-muted-foreground" role="status" aria-live="polite">
        <span className="min-w-0 truncate">For later: “{moved.title}”</span>
        {/* The tap area reaches over the line's own height, which stays as it is. */}
        <button type="button" disabled={busy} onClick={onUndo} className="relative z-20 shrink-0 px-1 font-semibold text-blue-600 underline-offset-2 after:absolute after:-inset-x-3 after:-bottom-1.5 after:-top-4 after:content-[''] hover:underline disabled:opacity-50 dark:text-blue-400">
          Undo
        </button>
      </div>
    );
  if (flash) {
    text = flash.text;
    tone = flash.tone === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-blue-600 dark:text-blue-300";
  } else if (last) {
    // What matters first: the line is one line and is cut at its end on a phone.
    const on = `on “${last.title}”`;
    if (last.state === "sending") text = `Sending… ${last.what} to ${chat(last.to)}, ${on}`;
    else if (last.state === "sent") [text, tone] = [`✓ Sent: ${last.what} to ${chat(last.to)}, ${on}`, "text-emerald-700 dark:text-emerald-300"];
    else if (last.state === "queued") [text, tone] = [`✓ Queued: ${last.what} to ${chat(last.to)}, it answers after its current work, ${on}`, "text-emerald-700 dark:text-emerald-300"];
    else if (last.state === "back") [text, tone] = [`Not sent, ${next}: ${last.what} ${on}${last.why ? ` (${last.why})` : ""}`, "text-destructive"];
    else if (last.state === "unsure") [text, tone] = [`Not confirmed by bb, ${next}: ${last.what} ${on}`, "text-amber-700 dark:text-amber-300"];
    else text = `Taken back by its agent: “${last.title}”`;
  }
  return (
    <div className={cn("h-6 shrink-0 truncate px-3 text-xs font-medium leading-6", tone)} role="status" aria-live="polite">
      {text}
    </div>
  );
}

function Empty({ later, onPick }: { later: CardView[]; onPick: (id: string) => void }) {
  return (
    <>
      <div className="flex flex-col items-center gap-2 p-10 text-center">
        <div className={TITLE}>Nothing waiting for you</div>
        <div className="text-sm text-muted-foreground">New cards appear here as agents write them.</div>
      </div>
      {later.length ? <LaterList cards={later} current={null} onPick={onPick} /> : null}
    </>
  );
}

/** The user's For later list: under the inbox in the sheet of all cards, and on the empty inbox. */
function LaterList({ cards, current, onPick }: { cards: CardView[]; current: string | null; onPick: (id: string) => void }) {
  return (
    <section aria-label="For later" className="border-t">
      <h3 className="flex h-11 items-center gap-1.5 px-4 text-[15px] font-semibold">
        <Clock className="size-4 text-muted-foreground" /> For later <span className="font-normal text-muted-foreground">{cards.length}</span>
      </h3>
      <ul className="divide-y border-t">
        {cards.map((c) => (
          <CardRow key={c.id} c={c} current={c.id === current} onPick={onPick} />
        ))}
      </ul>
    </section>
  );
}

/** One card in a list, by title. */
function CardRow({ c, current, skipped, onPick }: { c: CardView; current: boolean; skipped?: boolean; onPick: (id: string) => void }) {
  return (
    <li>
      <button type="button" className={cn("flex min-h-14 w-full flex-col gap-0.5 px-4 py-2 text-left hover:bg-accent", current && "bg-accent/60")} onClick={() => onPick(c.id)}>
        <span className="line-clamp-2 text-[15px] font-medium">{c.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{c.taskTitle}</span>
          {current ? <span className="shrink-0">· you are here</span> : null}
          {c.unsure ? <span className="shrink-0 font-semibold text-amber-700 dark:text-amber-300">not confirmed</span> : c.sendError ? <span className="shrink-0 font-semibold text-destructive">not sent</span> : null}
          {c.answerReady ? <span className="shrink-0 rounded-full bg-blue-500/15 px-2 font-semibold text-blue-700 dark:text-blue-300">answer ready</span> : c.asks.some((a) => a.status === "sent") ? <span className="shrink-0">· asked</span> : null}
          {skipped ? <span className="shrink-0">· skipped</span> : null}
          {c.priority === "now" && !c.forLater ? <PrioFlag p="now" className="size-3.5" /> : null}
        </span>
      </button>
    </li>
  );
}

// ------------------------------------------------------------------ one card
type Answer = { kind: "option"; option: string } | { kind: "text"; text: string } | { kind: "dismiss"; reason?: string } | { kind: "items"; items: { label: string; answer: "yes" | "no" }[] };

function CardScreen({ card, position, total, text, setText, onAsking, composerSlot, notice, onAnswer, initialRows, onRows, moving, onMove, onAnswered, onOpenPage, onMore, reload }: { card: CardView; position: number; total: number; text: string; setText: (v: string) => void; onAsking: (q: string | null) => void; composerSlot: HTMLElement | null; notice: { text: string; red: boolean } | null; onAnswer: (a: Answer, what: string) => boolean; initialRows?: Record<string, "yes" | "no">; onRows: (rows: Record<string, "yes" | "no">) => void; moving: boolean; onMove: () => void; onAnswered: (c: CardView, what: string) => void; onOpenPage: () => void; onMore: (more: boolean) => void; reload: () => Promise<void> }) {
  const rpc = useDeskRpc();
  const nav = useNav();
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(card.sendError);
  /** The red line says it may have gone out: then it offers its chat to look in. */
  const [maybeSent, setMaybeSent] = useState(false);
  /** While the page finds out what became of a tap whose reply was lost (not an error: grey). */
  const [checking, setChecking] = useState<string | null>(null);
  // Where the answer went (answerTo, once known), else where it goes; the chief when no chat is set.
  const target = card.answerTo ?? card.responsible ?? card.taskResponsible ?? nav.chief;
  /** The group row opened over the card (its full detail and the same ✓/✕), or null. */
  // A sheet over the card: back closes it. In the address as ?o=item-<row number>.
  const itemMatch = nav.tab === "inbox" ? /^item-(\d+)$/.exec(nav.here.overlay ?? "") : null;
  const openItem = itemMatch ? (card.items[Number(itemMatch[1])]?.label ?? null) : null;
  const setOpenItem = (label: string | null) => (label === null ? nav.closeOverlay() : nav.openOverlay(`item-${card.items.findIndex((i) => i.label === label)}`));
  const mark = (label: string, v: "yes" | "no") => setRows((r) => ({ ...r, [label]: v }));
  const [focused, setFocused] = useState(false);
  const [rows, setRows] = useState<Record<string, "yes" | "no">>(initialRows ?? {});
  useEffect(() => onRows(rows), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const disabled = !!busy || card.state === "sending";

  /** What to say when a tap didn't go through: the truth as far as it is known. */
  const failed = (e: unknown, what: "answer" | "question" | "choice") => {
    const it = what === "answer" ? "Your answer" : what === "question" ? "Your question" : "That";
    if (e instanceof TapError) {
      setMaybeSent(e.outcome === "maybe-sent");
      if (e.outcome === "not-sent") return setError(`${e.message} ${what === "question" ? "Your question is still in the field." : "The card stays open."}`);
      if (e.outcome === "failed") return setError(`${it} didn't go through: ${e.message}`);
      return setError(e.message);
    }
    setMaybeSent(false);
    setError(what === "question" ? `Your question didn't go out: ${errText(e)}` : errText(e));
  };

  /** The user's answer: the inbox moves on at once, and Desk records and sends it from there (onAnswer). */
  const long = isLong(text, MAX_WRITTEN);
  const answer = (a: Answer, label: string) => {
    if (inFlight.current || (long && (a.kind === "text" || a.kind === "dismiss"))) return;
    inFlight.current = true;
    // Not taken (a double tap's second tap, or offline before the tap): the card stays and can be answered.
    if (!onAnswer(a, a.kind === "text" ? "Your answer" : a.kind === "items" ? "Your choices" : a.kind === "dismiss" ? "Dismissed" : `“${label}”`)) inFlight.current = false;
  };
  const ask = async () => {
    const q = text.trim();
    if (!q || inFlight.current || long) return;
    inFlight.current = true;
    setBusy("ask");
    setError(null);
    setMaybeSent(false);
    // Kept in this browser until Desk confirms it, so a question isn't lost if the page closes mid-way.
    const requestId = keepAsk(card.id, text);
    onAsking(text);
    if (card.kept?.text) writeDraft(`card:${card.id}`, { text: "", title: card.title });
    else dropDraft(`card:${card.id}`);
    try {
      await tapCall(rpc, (id) => rpc.call("cardAsk", { id: card.id, text: q, requestId: id }), { ms: 40_000, what: "sending the question", status: setChecking, requestId });
      dropAsk(card.id);
      void reload();
    } catch (e) {
      // Not sent / failed: the text stays in the field. May have gone out: it is out of the field, so it isn't sent
      // twice, and shown with the reason (again after a reload, unless it turns up on the card).
      const maybe = e instanceof TapError && e.outcome === "maybe-sent";
      if (!maybe) {
        dropAsk(card.id);
        putBack(card.id, card.title, text);
      }
      failed(e, "question");
      if (maybe) setError(`${errText(e)} You asked: “${q}”`);
      void reload();
    } finally {
      onAsking(null);
      inFlight.current = false;
      setBusy(null);
    }
  };

  /** bb didn't confirm the user's answer: the user says whether it arrived (it can't be answered again until then). */
  const settleUnsure = async (arrived: boolean) => {
    if (inFlight.current || !card.unsure) return;
    inFlight.current = true;
    setBusy(arrived ? "arrived" : "notArrived");
    setError(null);
    setMaybeSent(false);
    try {
      const r = await tapCall<CardView>(rpc, (requestId) => rpc.call("cardUnsure", { id: card.id, arrived, requestId }), { ms: 20_000, what: arrived ? "saying it arrived" : "saying it didn't arrive", status: setChecking });
      const mine = keptAsks().find((k) => k.cardId === card.id && k.answer);
      dropAsk(card.id);
      if (arrived) dropCard(card.id);
      else if (mine) putBack(card.id, card.title, mine.text); // it didn't arrive: the user's words are back in the field
      if (arrived) onAnswered(r, `“${card.unsure.answer.replace(/\s+/g, " ").slice(0, 60)}”`);
      else void reload();
    } catch (e) {
      if (e instanceof TapError) failed(e, "choice");
      else setError(`Couldn't record that: ${errText(e)}`);
      void reload();
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const [faceReady, setFaceReady] = useState(!card.html);
  const cardDraft = card.drafts.find((d) => d.option === null);
  const withDraft = card.options.filter((o) => card.drafts.some((d) => d.option === o));
  const plainOptions = card.options.filter((o) => !withDraft.includes(o));
  const decided = Object.keys(rows).length;
  const due = card.due ? dueInfo(card.due) : null;

  const open = focused || !!text.trim();
  const composer = (
    <div className="flex flex-col gap-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        rows={open ? (text.split("\n").length > 2 || text.length > 60 ? 4 : 2) : 1}
        placeholder={open ? "Answer in your own words, or ask…" : "Answer or ask…"}
        aria-label="Answer in your own words, or ask"
        className="block min-h-10 w-full resize-none rounded-[20px] border bg-background px-3 py-[9px] text-[15px] leading-5 outline-none placeholder:text-muted-foreground focus:border-foreground/40"
      />
      <TooLong text={text} max={MAX_WRITTEN} />
      {text.trim() ? (
        <div className="flex gap-2">
          <button type="button" disabled={disabled || long} className={cn("min-h-10 flex-1 px-3", ANSWER_BTN)} onMouseDown={(e) => e.preventDefault()} onClick={ask}>
            {busy === "ask" ? "Sending…" : "Ask (card stays)"}
          </button>
          <button type="button" disabled={disabled || long} className={cn("min-h-10 flex-1 px-3", ANSWER_BTN)} onMouseDown={(e) => e.preventDefault()} onClick={() => answer({ kind: "text", text: text.trim() }, "text")}>
            {busy === "text" ? "Sending…" : "Send as answer"}
          </button>
        </div>
      ) : null}
    </div>
  );

  // The card drawn by its agent: it has the whole space between Desk's line on top and the bar at the bottom. As it was
  // when the card came up: a new drawing shows the next time the user comes to it.
  const [screen] = useState(card.screen);
  const [plain, setPlain] = useState<string | null>(() => (screen && gotStuck(card.id, screen) ? "This card's own screen got stuck when it was opened last time, so here it is in plain form." : null));
  const [note, setNote] = useState<string | null>(null);
  const top = (
    <header className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        {/* First in the line: far from the card's answers, from Dismiss (the line's end) and from Next. */}
        {card.unsure ? card.forLater ? <LaterSign /> : null : (
          <button type="button" disabled={disabled || moving} className="flex min-h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 font-medium text-foreground/80 hover:bg-accent disabled:opacity-40" onMouseDown={(e) => e.preventDefault()} onClick={onMove} title={card.forLater ? "This card is in For later; back into the inbox" : "Into For later, under the inbox: not an answer, nobody is told"}>
            {card.forLater ? <InboxIcon className="size-3.5" /> : <Clock className="size-3.5" />} {card.forLater ? "To inbox" : "Later"}
          </button>
        )}
        <button type="button" className="min-h-8 min-w-0 truncate rounded-md text-left font-medium text-foreground/80 hover:underline" onClick={() => nav.openTask(card.taskId)} title="Open its task">
          {card.taskTitle}
        </button>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {card.priority === "now" ? <PrioFlag p="now" /> : null}
          {due ? <span className={cn("rounded-full border px-2 py-0.5", due.passed && "border-red-500 text-red-700 dark:text-red-300")}><DueSign due={card.due!} /></span> : null}
          <span title={`${card.arrivedAt ? `arrived ${new Date(card.arrivedAt).toLocaleString()}, ` : ""}card written ${new Date(card.createdAt).toLocaleString()}`}>{ago(card.arrivedAt ?? card.createdAt)}</span>
          {screen && plain === null && !card.unsure ? (
            <button type="button" disabled={disabled} className="-mr-1.5 min-h-8 rounded-full px-2 hover:bg-accent disabled:opacity-40" onMouseDown={(e) => e.preventDefault()} onClick={() => answer(text.trim() ? { kind: "dismiss", reason: text.trim() } : { kind: "dismiss" }, "dismiss")} title={text.trim() ? "Dismiss, with what you wrote as the reason" : "The card leaves the inbox"}>
              Dismiss
            </button>
          ) : null}
        </span>
      </header>
  );
  const itemRows = card.items.length ? (
        <>
          <ul className="flex flex-col divide-y rounded-xl border">
            {card.items.map((it) => {
              const v = rows[it.label];
              return (
                <li key={it.label} className="flex min-h-12 items-center gap-2 py-1.5 pl-1 pr-3">
                  <button type="button" className="min-h-10 min-w-0 flex-1 rounded-lg px-2 py-0.5 text-left hover:bg-accent" onClick={() => setOpenItem(it.label)} aria-label={`Open: ${it.label}`}>
                    <div className="text-[15px] leading-snug">{it.label}</div>
                    {it.detail ? <div className="text-xs text-muted-foreground">{it.detail}</div> : null}
                  </button>
                  <Marks label={it.label} value={v} disabled={disabled} onMark={mark} />
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            {decided ? <button type="button" disabled={disabled} className={cn("min-h-11", ANSWER_BTN)} onClick={() => answer({ kind: "items", items: Object.entries(rows).map(([label, a]) => ({ label, answer: a })) }, "rows")}>
              {busy === "rows" ? "Sending…" : decided === card.items.length ? "Send" : `Send (${decided} of ${card.items.length} marked)`}
            </button> : null}
            {decided < card.items.length ? (
              <button type="button" disabled={disabled} className={cn("min-h-11", ANSWER_BTN)} onClick={() => answer({ kind: "items", items: card.items.map((i) => ({ label: i.label, answer: rows[i.label] ?? "no" })) }, "rest")}>
                {busy === "rest" ? "Sending…" : decided ? "No to the rest" : `✕ all ${card.items.length}`}
              </button>
            ) : null}
          </div>
        </>
      ) : null;
  const pageButton = card.hasPage ? (
        <button type="button" className="flex min-h-12 w-full items-center gap-2.5 rounded-xl border bg-card px-3 text-left text-[15px] hover:bg-accent" onClick={onOpenPage}>
          <FileText className="size-5 shrink-0 text-blue-600 dark:text-blue-400" />
          <span className="min-w-0 flex-1 text-blue-600 dark:text-blue-400">{card.pageLabel ?? "The page behind this card"}</span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </button>
      ) : null;
  const itemSheet = openItem && card.items.some((i) => i.label === openItem) ? (
        <ItemSheet item={card.items.find((i) => i.label === openItem)!} index={card.items.findIndex((i) => i.label === openItem)} count={card.items.length} value={rows[openItem]} disabled={disabled} onMark={mark} pageLabel={card.hasPage ? (card.pageLabel ?? "The page behind this card") : null} onOpenPage={onOpenPage} onClose={() => setOpenItem(null)} />
      ) : null;
  /** What happened with the user's taps, and their questions with their answers. */
  const told = (
    <>
      {notice ? notice.red ? <ErrorLine>{notice.text}</ErrorLine> : <div role="status" className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">{notice.text}</div> : null}
      {checking ? (
        <div role="status" className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          {checking}
        </div>
      ) : null}
      {error ? (
        <ErrorLine>
          {error}
          {maybeSent ? (
            <>
              {" "}
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => nav.openChat(target)}>
                Open {target === nav.chief ? "the chief's chat" : "its chat"} ›
              </button>
            </>
          ) : null}
        </ErrorLine>
      ) : null}

      {card.asks.length ? <Asks asks={card.asks} /> : null}
    </>
  );

  const left = useMemo(() => (screen ? leftForDesk(screen, card) : null), [screen]); // eslint-disable-line react-hooks/exhaustive-deps
  if (screen && left && plain === null) {
    const fromScreen = (a: ScreenAnswer): string | null => {
      if (disabled || card.unsure) return "This card can't be answered right now.";
      if ("rows" in a) {
        const marked = card.items.filter((i) => a.rows[i.label]).map((i) => ({ label: i.label, answer: a.rows[i.label]! }));
        if (!marked.length) return "Nothing is marked yet.";
        answer({ kind: "items", items: marked }, "rows");
      } else if (!a.text) return "The answer is empty.";
      else if (/^[/$]/.test(a.text)) return "It starts with / or $, which could run as a command.";
      else if (card.options.includes(a.text)) answer({ kind: "option", option: a.text }, a.text);
      else answer({ kind: "text", text: a.text }, "text");
      return inFlight.current ? null : "Not sent.";
    };
    const under = !!(card.unsure || left.options.length || left.items || left.drafts.length || left.page || notice || checking || error || note || card.asks.length);
    return (
      <article className="flex h-full min-h-0 flex-col">
        {composerSlot ? createPortal(composer, composerSlot) : null}
        <div className="shrink-0 px-3 pt-1">{top}</div>
        <div className="min-h-0 flex-1">
          <ScreenFrame
            html={screen}
            title={card.title}
            cardId={card.id}
            onAnswer={fromScreen}
            onOpenPage={() => card.hasPage && onOpenPage()}
            onMore={onMore}
            onBroken={(why) => setPlain(`This card's own screen couldn't be shown (${why}), so here it is in plain form.`)}
            onNote={setNote}
          />
        </div>
        {under ? (
          <div className="flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-t px-3 py-2">
            {card.unsure ? (
              <UnsureBox unsure={card.unsure} busy={busy} disabled={!!busy} onSettle={(a) => void settleUnsure(a)} />
            ) : (
              <>
                {left.items ? itemRows : null}
                {left.drafts.map((d) => (
                  <Draft key={d.option ?? ""} text={d.text} label={d.option ? `“${d.option}” sends` : "What would be sent"} boxed />
                ))}
                {left.page ? pageButton : null}
                {left.options.map((o) => (
                  <OptionButton key={o} label={o} busy={busy === o} disabled={disabled} onClick={() => answer({ kind: "option", option: o }, o)} />
                ))}
              </>
            )}
            {note ? (
              <AlertBox className="text-xs text-amber-700 dark:text-amber-300">
                {note}{" "}
                <button type="button" className="underline" onClick={() => setPlain("")}>
                  Show this card plainly
                </button>
              </AlertBox>
            ) : null}
            {told}
          </div>
        ) : null}
        {itemSheet}
      </article>
    );
  }

  return (
    <article className="flex flex-col gap-3 px-3 pb-6 pt-3">
      {composerSlot ? createPortal(composer, composerSlot) : null}
      {top}
      {plain ? <AlertBox className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">{plain}</AlertBox> : null}

      {/* The context first: what this is about and why it is here now, before the card itself. */}
      {card.context ? <p className="whitespace-pre-line border-l-2 border-muted-foreground/40 pl-3 text-[14px] leading-snug text-muted-foreground">{card.context}</p> : null}
      <h2 className="text-[19px] font-bold leading-snug">{card.title}</h2>
      {card.body ? <CardBody key={card.id} text={card.body} /> : null}
      {card.html ? <CardFace html={card.html} title={card.title} onReady={() => setFaceReady(true)} /> : null}
      {card.source === "job" ? <div className="text-xs text-muted-foreground">Written by Desk: a regular job's run failed.</div> : card.source === "due" || card.source === "back" ? <div className="text-xs text-muted-foreground">Written by Desk from the task's date.</div> : null}

      {/* Desk's buttons show once the card's own face has its final height, so nothing moves under the user's thumb. */}
      <div className="flex flex-col gap-3" style={faceReady ? undefined : { visibility: "hidden" }}>
      {card.unsure ? (
        <UnsureBox unsure={card.unsure} busy={busy} disabled={!!busy} onSettle={(a) => void settleUnsure(a)} />
      ) : (
        <>
      {card.facts.length ? (
        <dl className="flex flex-col gap-1.5">
          {card.facts.map((f, i) => (
            <div key={i} className="text-[15px] leading-snug">
              <dt className={f.detail ? "text-xs text-muted-foreground" : ""}>{f.label}</dt>
              {f.detail ? <dd className="m-0">{f.detail}</dd> : null}
            </div>
          ))}
        </dl>
      ) : null}
      {itemRows}
      {cardDraft ? <Draft text={cardDraft.text} label="What would be sent" boxed /> : null}
      {withDraft.map((o) => (
        <div key={o} className="flex flex-col gap-2 rounded-xl border p-2.5">
          <Draft text={card.drafts.find((d) => d.option === o)!.text} label={`“${o}” sends`} />
          <OptionButton label={o} busy={busy === o} disabled={disabled} onClick={() => answer({ kind: "option", option: o }, o)} />
        </div>
      ))}
      {pageButton}
      <div className="flex flex-col gap-2">
        {plainOptions.map((o) => (
          <OptionButton key={o} label={o} busy={busy === o} disabled={disabled} onClick={() => answer({ kind: "option", option: o }, o)} />
        ))}
        {/* Every card can be made to go away; what is in the field goes along as the reason. */}
        <button
          type="button"
          disabled={disabled}
          className="flex min-h-11 w-full items-center rounded-xl px-4 text-left text-sm text-muted-foreground hover:bg-accent disabled:opacity-40"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => answer(text.trim() ? { kind: "dismiss", reason: text.trim() } : { kind: "dismiss" }, "dismiss")}
        >
          {busy === "dismiss" ? "Sending…" : text.trim() ? "Dismiss, with what you wrote as the reason" : "Dismiss"}
        </button>
      </div>
        </>
      )}
      </div>

      {itemSheet}
      {told}

    </article>
  );
}

/** ✓ / ✕ for one row of a group card: two separate tap targets; the mark is the same in the list and in the sheet. */
function Marks({ label, value, disabled, onMark }: { label: string; value: "yes" | "no" | undefined; disabled: boolean; onMark: (label: string, v: "yes" | "no") => void }) {
  return (
    <>
      <button type="button" disabled={disabled} aria-pressed={value === "yes"} aria-label={`Yes: ${label}`} onClick={() => onMark(label, "yes")} className={cn("size-10 shrink-0 rounded-full border text-lg disabled:opacity-40", value === "yes" ? "border-emerald-500 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300" : "hover:bg-accent")}>
        ✓
      </button>
      <button type="button" disabled={disabled} aria-pressed={value === "no"} aria-label={`No: ${label}`} onClick={() => onMark(label, "no")} className={cn("size-10 shrink-0 rounded-full border text-lg disabled:opacity-40", value === "no" ? "border-red-500 bg-red-500/15 text-red-700 dark:text-red-300" : "hover:bg-accent")}>
        ✕
      </button>
    </>
  );
}

/**
 * One row of a group card, opened over the card: its label, its full detail, the same ✓ / ✕ (the mark shows back in
 * the list), and the card's page when it has one. Rows have no photos or page of their own (yet).
 */
function ItemSheet({ item, index, count, value, disabled, onMark, pageLabel, onOpenPage, onClose }: { item: { label: string; detail?: string }; index: number; count: number; value: "yes" | "no" | undefined; disabled: boolean; onMark: (label: string, v: "yes" | "no") => void; pageLabel: string | null; onOpenPage: () => void; onClose: () => void }) {
  // Escape closes it like every sheet (Desk.tsx), as back does on the phone.
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-label={item.label}>
      <button type="button" aria-label="Close the row" className="absolute inset-0 cursor-default bg-black/50" onClick={onClose} />
      <div className="relative mx-auto flex max-h-[80vh] w-full max-w-2xl flex-col rounded-t-2xl border-t bg-background text-foreground shadow-lg">
        <div className="flex h-11 shrink-0 items-center border-b px-3">
          <span className="text-xs text-muted-foreground">
            Row {index + 1} of {count}
          </span>
          <button type="button" className="ml-auto min-h-10 min-w-10 rounded-full text-lg hover:bg-accent" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="text-[17px] font-semibold leading-snug">{item.label}</div>
          {item.detail ? <div className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-foreground/90">{item.detail}</div> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <Marks label={item.label} value={value} disabled={disabled} onMark={onMark} />
          <span className="text-sm text-muted-foreground">{value === "yes" ? "marked ✓" : value === "no" ? "marked ✕" : "not marked"}</span>
          {pageLabel ? (
            <button type="button" className="ml-auto min-h-10 min-w-0 truncate rounded-full border px-3 text-sm hover:bg-accent" onClick={onOpenPage}>
              {pageLabel} ›
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    // Inside Desk's root, where its styles apply (they don't on document.body).
    document.querySelector("[data-desk-root]") ?? document.body,
  );
}

/** bb didn't confirm the user's answer, so it may have arrived: the user looks in the chat and says which. */
function UnsureBox({ unsure, busy, disabled, onSettle }: { unsure: NonNullable<CardView["unsure"]>; busy: string | null; disabled: boolean; onSettle: (arrived: boolean) => void }) {
  const nav = useNav();
  return (
    <AlertBox closeKey={String(unsure.since)} className="rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
      <div className="flex flex-col gap-2">
      <div>
        Not sure your answer “{unsure.answer}” arrived (bb didn't confirm, {when(unsure.since)}).{" "}
        {unsure.chat ? "Look in its chat." : "Desk doesn't know which chat it went to."}
      </div>
      {unsure.chat ? (
        <button type="button" className="min-h-9 self-start text-sm font-medium text-blue-600 hover:underline dark:text-blue-400" onClick={() => nav.openChat(unsure.chat!)}>
          Open the chat ›
        </button>
      ) : null}
      <div className="flex gap-2">
        <button type="button" disabled={disabled} className={cn("min-h-11 flex-1", ANSWER_BTN)} onClick={() => onSettle(true)}>
          {busy === "arrived" ? "Saving…" : "It arrived"}
        </button>
        <button type="button" disabled={disabled} className={cn("min-h-11 flex-1", ANSWER_BTN)} onClick={() => onSettle(false)}>
          {busy === "notArrived" ? "Saving…" : "It didn't arrive"}
        </button>
      </div>
      </div>
    </AlertBox>
  );
}

/** Long text is folded so the answers are on screen; the fold sits on the text itself and says what it does. */
function CardBody({ text }: { text: string }) {
  const long = text.length > 420 || text.split("\n").length > 9;
  const [open, setOpen] = useState(!long);
  return (
    <div>
      <div className={cn("relative", !open && "h-[8.6rem] overflow-hidden [mask-image:linear-gradient(#000_60%,transparent)]")}>
        <Markdown content={lines(text)} className="text-[15px] leading-relaxed text-foreground/90" />
      </div>
      {long ? (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-10 items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400">
          <ChevronDown className={cn("size-4", open && "rotate-180")} /> {open ? "Less" : "Read all"}
        </button>
      ) : null}
    </div>
  );
}

/** The card's text as written: each line stays a line, and a leading "+" stays a "+" (not a list). */
function lines(body: string): string {
  return body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^(\s*)\+(\s)/, "$1\\+$2"))
    .join("  \n")
    .replace(/  \n  \n/g, "\n\n");
}

/** Every answer button looks the same: the app suggests no answer. */
function OptionButton({ label, busy, disabled, onClick }: { label: string; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={CHOICE_ROW}>
      {busy ? "Sending…" : label}
    </button>
  );
}

/** The exact text a button sends to another person, readable before the user taps. */
function Draft({ text, label, boxed }: { text: string; label: string; boxed?: boolean }) {
  return (
    <div className={cn("flex flex-col gap-1", boxed && "rounded-xl border p-2.5")}>
      <div className="text-xs font-medium text-muted-foreground">{label}:</div>
      <div className="whitespace-pre-wrap rounded-lg bg-muted/60 px-3 py-2 text-[14px] leading-relaxed">{text}</div>
    </div>
  );
}

// ------------------------------------------------------------------ the small chat under a card
function Asks({ asks }: { asks: AskView[] }) {
  const nav = useNav();
  const threads = useSidebarThreads();
  const running = (id: string | null) => !!id && threads.threads.some((t) => t.id === id && ["active", "starting", "stopping"].includes(t.status));
  return (
    <section className="flex flex-col gap-2 rounded-xl bg-muted/40 p-2.5" aria-label="Questions on this card">
      {asks.map((a) => (
        <div key={a.id} className="flex flex-col gap-1.5">
          <div className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-foreground/10 px-3 py-1.5 text-[15px]">{a.text}</div>
          {a.status === "answered" && a.answer ? (
            <div className="flex flex-col gap-1">
              <Markdown content={a.answer} className="text-[15px] leading-relaxed" />
              {a.thread ? (
                <button type="button" className="min-h-8 self-start text-sm font-medium text-blue-600 hover:underline dark:text-blue-400" onClick={() => nav.openChat(a.thread!)}>
                  Open the full chat ›
                </button>
              ) : null}
            </div>
          ) : a.status === "failed" ? (
            <div className="text-sm text-destructive">Didn't go out: {a.error}</div>
          ) : a.status === "sending" ? (
            <div className="text-sm text-muted-foreground">Sending…</div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              <span>{running(a.thread) ? "looking it up…" : a.delivery === "queued" ? "queued: its chat is busy and answers after" : `sent ${ago(a.at)} ago, no answer yet`}</span>
              {a.thread ? (
                <button type="button" className="min-h-8 text-sm text-blue-600 hover:underline dark:text-blue-400" onClick={() => nav.openChat(a.thread!)}>
                  Open the chat ›
                </button>
              ) : null}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

// ------------------------------------------------------------------ All
function AllCards({ cards, later, atLater, current, skipped, onPick, onClose }: { cards: CardView[]; later: CardView[]; atLater: boolean; current: string | null; skipped: string[]; onPick: (id: string) => void; onClose: () => void }) {
  const laterRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (atLater) laterRef.current?.scrollIntoView({ block: "start" });
  }, [atLater]);
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background" role="dialog" aria-label="All cards">
      <div className="flex h-12 shrink-0 items-center border-b px-3">
        <h2 className="text-[17px] font-semibold">Inbox</h2>
        <span className="ml-2 text-sm text-muted-foreground">{cards.length}</span>
        <button type="button" className="ml-auto min-h-10 min-w-10 rounded-full text-lg hover:bg-accent" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {cards.length ? (
          <ul className="divide-y">
            {cards.map((c) => (
              <CardRow key={c.id} c={c} current={c.id === current} skipped={skipped.includes(c.id)} onPick={onPick} />
            ))}
          </ul>
        ) : (
          <div className="px-4 py-4 text-sm text-muted-foreground">Nothing waiting for you</div>
        )}
        {later.length ? (
          <div ref={laterRef}>
            <LaterList cards={later} current={current} onPick={onPick} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the card's page (Open)
function CardPage({ cardId, title, onSent, onArrived, onBack }: { cardId: string; title: string; onSent: () => void; onArrived: () => void; onBack: () => void }) {
  const rpc = useDeskRpc();
  const [card, setCard] = useState<CardFull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    withTimeout(rpc.call("card", { id: cardId }) as Promise<CardFull>, 20_000, "reading the page")
      .then((c) => {
        setCard(c);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  }, [cardId, rpc]);
  useEffect(load, [load]);
  const store: PageStore = useMemo(
    () => ({
      load: async () => {
        const c = (await rpc.call("card", { id: cardId })) as CardFull;
        return { sent: c.pageSent.map((m): Mark => ({ text: m.text, at: new Date(m.at).toISOString(), ...(m.delivery === "queued" ? { queued: true } : {}) })), saved: (c.pageSaved ?? null) as JsonValue };
      },
      send: async (text) => {
        onSent();
        // Once per send; a lost reply is checked with Desk (within the page's own 30 s limit) instead of guessed.
        const c = await tapCall<CardView>(rpc, (requestId) => rpc.call("pageSend", { id: cardId, text, requestId }), { ms: 18_000, what: "sending", status: () => {}, settleMs: 9_000 });
        onArrived();
        load();
        // What bb said: "queued" when its chat was busy (it answers after its turn), else "sent".
        return { delivery: c.answerDelivery === "queued" ? "queued" : "sent" };
      },
      image: async (key) => ((await rpc.call("cardImage", { id: cardId, key })) as { url: string }).url,
      save: async (value) => {
        await rpc.call("pageSave", { id: cardId, value });
      },
    }),
    [cardId, rpc, load],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
        <button type="button" className="min-h-10 shrink-0 whitespace-nowrap rounded-full px-3 text-[15px] font-medium hover:bg-accent" onClick={onBack}>
          ‹ Card
        </button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{title}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
        {error ? (
          <ErrorLine className="mt-2">Couldn't open the page: {error}</ErrorLine>
        ) : !card ? (
          <div className="p-6 text-center text-sm text-muted-foreground">Loading…</div>
        ) : !card.page ? (
          <div className="p-6 text-center text-sm text-muted-foreground">This card has no page.</div>
        ) : (
          <PageFrame code={card.page} base={`card:${card.id}`} threadId={card.answerTo ?? card.responsible ?? card.taskResponsible ?? ""} title="Card page" store={store} />
        )}
        {card && card.state === "answered" ? <div className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">This card is answered: “{(card.answer ?? "").slice(0, 160)}”. ‹ Card goes on to the next one.</div> : card && card.state === "closed" ? <div className="mt-2 text-sm text-muted-foreground">This card was taken back.</div> : null}
      </div>
    </div>
  );
}
