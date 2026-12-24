// Desk: the app (a full page with four tabs), plus the two renderers agents use in any chat: reply buttons
// (::reply{options="A|B"}: a tap sends the text as a normal message) and answer pages (```reply-page: an HTML page
// whose bb.send(text) sends a normal message).
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { recoverableLazy } from "./ui/recover.js";
import { ReplyButtons } from "./ui/Reply.js";
import { AnswerPage, PAGE_LANGUAGE } from "./ui/page/Page.js";
import { DeskLayer, withFullScreen } from "./ui/full.js";
import { DeskCatch } from "./ui/catch.js";

const DeskApp = withFullScreen(recoverableLazy(() => import("./ui/Desk.js").then((m) => ({ default: m.DeskApp })), "Desk"));

export default definePluginApp((app) => {
  // Spike: Desk full screen over bb's header (ui/full.tsx).
  app.slots.experimental_appOverlay({ id: "desk-full", component: DeskLayer });
  // Check: in full screen, bb's links to a chat open it in Desk's Chat tab (ui/catch.tsx).
  app.slots.experimental_appOverlay({ id: "desk-catch", component: DeskCatch });
  app.slots.navPanel({ id: "desk", title: "Desk", icon: "desk/inbox", path: "desk", component: DeskApp });
  app.slots.messageDirective({ id: "reply", component: ReplyButtons });
  app.slots.experimental_codeFenceRenderer({ id: "reply-page", languages: [PAGE_LANGUAGE], component: AnswerPage });
});
