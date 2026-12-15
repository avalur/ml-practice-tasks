import assert from "node:assert/strict";
import { test } from "node:test";

import { renderDeckPage } from "../src/lib/deck-shell.ts";

const base = {
  classSlug: "ml-for-teachers",
  classTitle: "ML for Teachers",
  lessonSlug: "l01-intro",
  lessonTitle: "Intro",
  deck: "<section><h2>Hello</h2></section>",
  deckHash: "deadbeef",
  nonce: "nonce123",
};

test("renderDeckPage enables c/t full-slide numbering in view and preview modes", () => {
  const viewHtml = renderDeckPage(base);
  const previewHtml = renderDeckPage({ ...base, preview: true });
  assert.ok(viewHtml.includes('"slideNumber":"c/t"'), "missing slideNumber c/t in view mode");
  assert.ok(previewHtml.includes('"slideNumber":"c/t"'), "missing slideNumber c/t in preview mode");
});
