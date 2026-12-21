import assert from "node:assert/strict";
import { test } from "node:test";

import { sanitizeDeck, sanitizeDeckWithReport, youtubeEmbedUrl } from "../src/lib/deck-sanitize.ts";

/* Studio decks are served on the site's own origin, so this sanitizer is what
 * keeps a teacher's slides from acting as the student who opens them. Each
 * case below is a way a slide could run script, load something, or collect
 * input; each must come out inert. */

const ASSET = "/api/studio/assets/clh3x9k2a0000qwerty123456";

test("keeps ordinary reveal markup intact", () => {
  const deck = `<section data-background-color="#123456"><h2 class="r-fit-text">Title</h2>
<ul><li class="fragment">one $x^2$</li></ul><aside class="notes">speaker</aside>
<pre><code class="language-python">print(1 < 2)</code></pre>
<table><tr><td colspan="2">cell</td></tr></table></section>`;
  const out = sanitizeDeck(deck);
  for (const piece of ['data-background-color="#123456"', 'class="r-fit-text"', 'class="fragment"',
    "$x^2$", '<aside class="notes">', 'class="language-python"', 'colspan="2"']) {
    assert.ok(out.includes(piece), `lost ${piece}: ${out}`);
  }
});

test("drops scripts, styles, frames, forms and their contents", () => {
  const out = sanitizeDeck(`<section><script>alert(1)</script><style>body{}</style>
<iframe src="https://evil.example"></iframe><object data="x"></object>
<form action="https://evil.example"><input name="password"><button>Go</button></form>
<svg><script>alert(2)</script></svg><math><mi>x</mi></math><p>kept</p></section>`);
  for (const bad of ["<script", "alert", "<style", "body{}", "<iframe", "<object", "<form", "<input", "<svg", "<math"]) {
    assert.ok(!out.includes(bad), `${bad} survived: ${out}`);
  }
  assert.ok(out.includes("<p>kept</p>"));
});

test("strips event handlers and javascript: links", () => {
  const out = sanitizeDeck(`<section><p onclick="steal()" onmouseover="x()">hi</p>
<a href="javascript:steal()">a</a><a href="  JaVaScRiPt:steal()">b</a><a href="//evil.example/x">c</a></section>`);
  assert.ok(!/on(click|mouseover)/.test(out), out);
  assert.ok(!/javascript:/i.test(out), out);
  assert.ok(!out.includes("//evil.example"), out);
});

test("external links open in a new tab without referrer; site links stay as they are", () => {
  const out = sanitizeDeck(`<section><a href="https://example.org">ext</a>
<a class="practice" href="/problems/py_basics/fizz_buzz">task</a></section>`);
  assert.match(out, /<a href="https:\/\/example.org" target="_blank" rel="noopener noreferrer nofollow">/);
  assert.match(out, /<a class="practice" href="\/problems\/py_basics\/fizz_buzz">task<\/a>/);
});

test("images load only from our asset route or inline data", () => {
  const out = sanitizeDeck(`<section><img src="${ASSET}" alt="ok">
<img src="https://tracker.example/pixel.gif" alt="tracked">
<img src="data:image/png;base64,iVBORw0KGgo=" alt="inline">
<img src="data:text/html;base64,PHNjcmlwdD4=" alt="html"></section>`);
  assert.ok(out.includes(`src="${ASSET}"`), out);
  assert.ok(out.includes("data:image/png;base64"), out);
  assert.ok(!out.includes("tracker.example"), out);
  assert.ok(!out.includes("data:text/html"), out);
});

test("reveal attributes that would load something are not allowed", () => {
  const out = sanitizeDeck(`<section data-background-iframe="https://evil.example"
data-background-video="https://evil.example/v.mp4" data-background-image="https://evil.example/i.png">x</section>
<section data-background-image="${ASSET}">y</section>`);
  assert.ok(!out.includes("evil.example"), out);
  assert.ok(out.includes(`data-background-image="${ASSET}"`), out);
});

test("style attributes lose foreign url() but keep the rest", () => {
  const out = sanitizeDeck(`<section><div style="color: red; background: url('https://evil.example/t.png')">a</div>
<div style="background-image: url(${ASSET})">b</div><a href="/x" style="background:url(https://evil.example/a)">c</a></section>`);
  assert.match(out, /color: ?red/);
  assert.ok(!out.includes("evil.example"), out);
  assert.ok(out.includes(`url(${ASSET})`), out);
});

test("bare content is wrapped into one slide", () => {
  assert.match(sanitizeDeck("<h2>Just a heading</h2>"), /^<section>\s*<h2>Just a heading<\/h2>\s*<\/section>/);
});

/* PyScript editors are the one script a studio deck may carry: kept with their
 * code, and nothing else about them. */
test("keeps py-editors, with only env, and drops every other script type", () => {
  const out = sanitizeDeck(`<section><script type="py-editor" env="shared" setup config="https://evil.example/c.toml" src="https://evil.example/x.py">
for i in range(3):
    if i < 2 and i > 0:
        print(i)
</script>
<script type='py-editor'>print("plain")</script>
<script type="py">import js; js.alert(1)</script><script type="module">alert(2)</script>
<script type="text/py-editor">x</script><script type="py-editor-x">y</script></section>`);
  assert.ok(out.includes('<script type="py-editor" env="shared">\nfor i in range(3):\n    if i < 2 and i > 0:'), out);
  assert.ok(out.includes('<script type="py-editor">print("plain")</script>'), out);
  for (const bad of ["setup", "config", "evil.example", 'type="py"', "js.alert", "module", "alert(2)", "text/py-editor", "py-editor-x"]) {
    assert.ok(!out.includes(bad), `${bad} survived: ${out}`);
  }
  assert.equal((out.match(/<script/g) ?? []).length, 2, out);
});

test("editor code can neither close its script nor open a comment", () => {
  const out = sanitizeDeck(`<section><script type="py-editor">s = "<!--<script"
</SCRIPT ><img src=x onerror=alert(1)></script></section>`);
  // The regex stops at the first </script>, so the rest is markup and is sanitized.
  assert.ok(!/onerror/i.test(out), out);
  const one = sanitizeDeck(`<section><script type="py-editor">print("</scr" + "ipt>")
print('<!-- not a comment')</script></section>`);
  assert.ok(!one.includes("<!--"), one);
  assert.equal((one.match(/<\/script/gi) ?? []).length, 1, one);
});

test("an editor smuggled into an attribute comes back as text, not a tag", () => {
  const out = sanitizeDeck(`<section><img src="${ASSET}" alt='<script type="py-editor">" onerror="alert(1)</script>'>
<p title="<script type='py-editor'>x</script>">t</p></section>`);
  assert.ok(!/onerror="alert/.test(out), out);
  assert.ok(!/<script/.test(out), out);
});

test("sanitizing twice changes nothing (save, then render)", () => {
  const deck = `<section><script type="py-editor" env="a">print("</script>")\nx = '<!--'</script>
<iframe width="960" height="540" src="https://www.youtube.com/embed/vJG698U2Mvo?rel=0&start=5" title="video" allowfullscreen></iframe><p>t</p></section>`;
  const once = sanitizeDeck(deck);
  assert.equal(sanitizeDeck(once), once);
});

/* YouTube embeds are the one iframe a studio deck may carry: only /embed/<id>
 * on youtube.com or youtube-nocookie.com, safe query params, fixed allow and
 * referrerpolicy, and never any inner markup. */
test("youtubeEmbedUrl accepts only canonical YouTube /embed/<11-char> URLs", () => {
  assert.equal(
    youtubeEmbedUrl("https://www.youtube.com/embed/vJG698U2Mvo"),
    "https://www.youtube.com/embed/vJG698U2Mvo",
  );
  assert.equal(
    youtubeEmbedUrl("https://youtube.com/embed/vJG698U2Mvo?start=12&rel=0&si=track&enablejsapi=1&origin=https://evil.example"),
    "https://www.youtube.com/embed/vJG698U2Mvo?start=12&rel=0",
  );
  assert.equal(
    youtubeEmbedUrl("https://youtube-nocookie.com/embed/5028bTvDwO8?end=90&start=10&cc_load_policy=1&cc_lang_pref=en-US"),
    "https://www.youtube-nocookie.com/embed/5028bTvDwO8?start=10&end=90&cc_load_policy=1&cc_lang_pref=en-US",
  );
  for (const bad of [
    "http://www.youtube.com/embed/vJG698U2Mvo",
    "https://www.youtube.com/watch?v=vJG698U2Mvo",
    "https://youtu.be/vJG698U2Mvo",
    "https://www.youtube.com/embed/short",
    "https://www.youtube.com/embed/vJG698U2Mvo/extra",
    "https://www.youtube.com/embed/vJG698U2Mvo/../../redirect",
    "https://www.youtube.com.evil.example/embed/vJG698U2Mvo",
    "https://user@www.youtube.com/embed/vJG698U2Mvo",
    "https://www.youtube.com:8443/embed/vJG698U2Mvo",
    "javascript:alert(1)",
  ]) {
    assert.equal(youtubeEmbedUrl(bad), null, `should reject ${bad}`);
  }
});

test("keeps YouTube iframes with safe attributes and strips non-YouTube or hostile ones", () => {
  const out = sanitizeDeck(`<section>
<iframe width="960" height="540" src="https://youtube.com/embed/vJG698U2Mvo?rel=0&amp;si=abc&amp;enablejsapi=1"
  title="Basketball passes" allow="camera *; microphone *; geolocation *" referrerpolicy="unsafe-url"
  srcdoc="<script>alert(1)</script>" sandbox="allow-top-navigation" onload="steal()"
  style="border:0; background: url('https://evil.example/t.png')">fallback <b>bold</b><script>alert(2)</script></iframe>
<iframe src="https://www.youtube.com/embed/vJG698U2Mvo"><iframe src="https://www.youtube.com/embed/5028bTvDwO8"></iframe></iframe>
<iframe src="https://www.youtube.com/embed/vJG698U2Mvo"><p title="</iframe><img src=x onerror=alert(3)>"></p></iframe>
<iframe src="https://evil.example/embed/vJG698U2Mvo">evil fallback</iframe>
<iframe src="https://www.youtube.com/watch?v=vJG698U2Mvo">watch</iframe>
<iframe srcdoc="<script>alert(4)</script>"></iframe>
</section>`);
  assert.equal((out.match(/<iframe\b/g) ?? []).length, 3, out);
  assert.ok(out.includes('src="https://www.youtube.com/embed/vJG698U2Mvo?rel=0"'), out);
  assert.ok(out.includes('width="960"'), out);
  assert.ok(out.includes('height="540"'), out);
  assert.ok(out.includes('title="Basketball passes"'), out);
  assert.ok(out.includes('referrerpolicy="strict-origin-when-cross-origin"'), out);
  assert.ok(out.includes("allowfullscreen"), out);
  for (const bad of [
    "si=abc", "enablejsapi", "camera", "microphone", "geolocation", "unsafe-url",
    "srcdoc", "sandbox", "onload", "evil.example", "fallback", "bold", "alert",
    "onerror", "5028bTvDwO8", "watch",
  ]) {
    assert.ok(!out.includes(bad), `${bad} survived: ${out}`);
  }
  assert.equal(sanitizeDeck(out), out, "sanitizing twice changes nothing");
});

test("iframe markup inside py-editor code is not mangled, and smuggled iframe in attributes stays text", () => {
  const out = sanitizeDeck(`<section>
<script type="py-editor">html = '<iframe src="https://www.youtube.com/embed/vJG698U2Mvo">hi</iframe>'\nprint(html)</script>
<img src="${ASSET}" alt='<iframe src="https://www.youtube.com/embed/vJG698U2Mvo"></iframe>'>
</section>`);
  assert.ok(out.includes(`<iframe src="https://www.youtube.com/embed/vJG698U2Mvo">hi</iframe>`), out);
  assert.equal((out.match(/<iframe\b/g) ?? []).length, 1, out); // only inside py-editor code
});

test("sanitizeDeckWithReport does not flag harmless HTML normalizations as stripped", () => {
  const cleanCases = [
    ["<br> and <hr> void tags", `<section><p>score),<br> \\(\\sum\\limits_i \\alpha_{ti} = 1\\)</p><hr></section>`],
    ["uploaded <img> without self-closing slash", `<section><img src="${ASSET}" alt="slide.png"></section>`],
    ["inline data image with empty alt", `<section><img src="data:image/png;base64,iVBORw0KGgo=" alt=""></section>`],
    ["style whitespace, trailing semicolon, and our asset url", `<section><p style="text-align: left; background-image: url(${ASSET});">hi</p></section>`],
    ["bare & in LaTeX and < in code", `<section>$$a &= b$$<pre><code class="language-python">print(1 < 2)</code></pre></section>`],
    ["external, relative, and hash links", `<section><a href="https://example.org">ext</a><a class="practice" href="/problems/py_basics/fizz_buzz">task</a><a href="#/1/2">jump</a></section>`],
    ["single-quoted attrs and uppercase tags", `<SECTION><P CLASS='fragment'>hi</P><BR></SECTION>`],
    ["bare content wrapped in section", `<h2>Just a heading</h2>`],
    ["valid YouTube iframe without boilerplate allow/referrerpolicy", `<section><iframe width="960" height="540" src="https://youtube.com/embed/vJG698U2Mvo?rel=0&amp;start=5" title="video" allowfullscreen></iframe></section>`],
    ["valid YouTube iframe with standard allow and referrerpolicy", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" loading="lazy" allowfullscreen></iframe></section>`],
    ["valid py-editor with env and formatted config", `<section><script type="py-editor" env="shared" config='{"packages": ["numpy", "pandas"], "files": {"${ASSET}": "data.csv"}}'>print(1 < 2)</script></section>`],
  ];
  for (const [label, input] of cleanCases) {
    const res = sanitizeDeckWithReport(input);
    assert.equal(res.stripped, false, `${label}: unexpectedly flagged as stripped (out: ${res.deck})`);
    const twice = sanitizeDeckWithReport(res.deck);
    assert.equal(twice.stripped, false, `${label}: second pass flagged as stripped`);
    assert.equal(twice.deck, res.deck, `${label}: not idempotent`);
  }
});

test("sanitizeDeckWithReport flags actual disallowed markup removals as stripped", () => {
  const dirtyCases = [
    ["script tag", `<section><script>alert(1)</script><p>ok</p></section>`],
    ["module script", `<section><script type="module">alert(1)</script></section>`],
    ["unclosed script tag", `<section><script>alert(1)</section>`],
    ["style tag", `<section><style>body{}</style><p>ok</p></section>`],
    ["form and input", `<section><form><input name="x"></form></section>`],
    ["svg tag", `<section><svg><rect width="10" height="10"/></svg></section>`],
    ["unknown tag eaten by parser", `<section><p>token <BOS> here</p></section>`],
    ["event handler attribute", `<section><p onclick="steal()">hi</p></section>`],
    ["disallowed reveal data attr", `<section data-background-iframe="https://evil.example"><p>hi</p></section>`],
    ["foreign data-background-image", `<section data-background-image="https://evil.example/bg.png"><p>hi</p></section>`],
    ["javascript href", `<section><a href="javascript:steal()">x</a></section>`],
    ["protocol-relative href", `<section><a href="//evil.example/x">x</a></section>`],
    ["backslash protocol-relative href", `<section><a href="/\\evil.example/x">x</a></section>`],
    ["external image", `<section><img src="https://tracker.example/p.gif" alt="t"></section>`],
    ["image without src", `<section><img alt="missing"></section>`],
    ["foreign url() in style", `<section><div style="background: url('https://evil.example/t.png')">a</div></section>`],
    ["foreign url() in link style", `<section><a href="/x" style="background:url(https://evil.example/a)">c</a></section>`],
    ["non-YouTube iframe", `<section><iframe src="https://evil.example/embed/vJG698U2Mvo"></iframe></section>`],
    ["YouTube iframe with disallowed query param", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo?enablejsapi=1"></iframe></section>`],
    ["YouTube iframe with hostile allow", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo" allow="camera *"></iframe></section>`],
    ["YouTube iframe with hostile referrerpolicy", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo" referrerpolicy="unsafe-url"></iframe></section>`],
    ["YouTube iframe with srcdoc", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo" srcdoc="<script>1</script>"></iframe></section>`],
    ["YouTube iframe with fallback body", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo">fallback</iframe></section>`],
    ["YouTube iframe with bad width", `<section><iframe src="https://www.youtube.com/embed/vJG698U2Mvo" width="calc(100%)"></iframe></section>`],
    ["py-editor with setup attr", `<section><script type="py-editor" setup>print(1)</script></section>`],
    ["py-editor with disallowed package", `<section><script type="py-editor" config='{"packages":["numpy","requests"]}'>print(1)</script></section>`],
    ["py-editor with toml config", `<section><script type="py-editor" config="/classes/a/pyscript.toml">print(1)</script></section>`],
    ["py-editor with duplicate env config", `<section><script type="py-editor" env="a" config='{"packages":["numpy"]}'>x=1</script><script type="py-editor" env="a" config='{"packages":["pandas"]}'>y=2</script></section>`],
    ["py-editor smuggled in attribute", `<section><img src="${ASSET}" alt='<script type="py-editor">x</script>'></section>`],
  ];
  for (const [label, input] of dirtyCases) {
    const res = sanitizeDeckWithReport(input);
    assert.equal(res.stripped, true, `${label}: expected stripped=true (out: ${res.deck})`);
    const twice = sanitizeDeckWithReport(res.deck);
    assert.equal(twice.stripped, false, `${label}: second pass should be clean (out: ${twice.deck})`);
  }
});
