import assert from "node:assert/strict";
import { test } from "node:test";

import { deckCsp, hasYouTube, renderDeckPage } from "../src/lib/deck-shell.ts";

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

test("deckCsp opens frame-src to YouTube only when the deck has a YouTube embed", () => {
  assert.equal(hasYouTube("<section><p>plain</p></section>"), false);
  assert.equal(hasYouTube('<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo"></iframe></section>'), true);
  assert.equal(hasYouTube('<section><iframe src="https://www.youtube-nocookie.com/embed/vJG698U2Mvo"></iframe></section>'), true);
  assert.equal(hasYouTube('<section><iframe src="https://evil.example/embed/vJG698U2Mvo"></iframe></section>'), false);

  const plain = deckCsp("n1", { python: false, youtube: false });
  assert.match(plain, /frame-src 'self'(?:;|$)/);
  assert.ok(!plain.includes("youtube.com"), plain);

  const yt = deckCsp("n1", { python: false, youtube: true });
  assert.match(yt, /frame-src 'self' https:\/\/www\.youtube\.com https:\/\/www\.youtube-nocookie\.com/);
  assert.ok(!yt.includes("unsafe-eval"), yt);
  assert.ok(!yt.includes("pyscript.net"), yt);
});
