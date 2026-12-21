import sanitizeHtml from "sanitize-html";

/* The one thing standing between a teacher's slides and every student's
 * session: a studio deck is served on this origin, next to the cookies, so
 * anything that can run script there can act as whoever is looking at it.
 *
 * Allowlist, not blocklist. What survives is reveal-shaped markup — sections,
 * text, lists, tables, code, images from our own asset route, links — and
 * nothing that executes, embeds, or collects input:
 *   - no <script>, <style>, <iframe>, <object>, <form>, <input>, <svg>, <math>
 *     — with two deliberate exceptions: PyScript editors and YouTube embeds (below);
 *   - no event-handler attributes, and only the reveal data-* attributes that
 *     cannot load anything (data-background-iframe/-video are out);
 *   - images only from /api/studio/assets/<id> or an inline data: image;
 *   - style attributes keep their declarations but lose every url(...) that is
 *     not one of our assets, so a background cannot phone home.
 * The present route adds a CSP on top (no inline script without its nonce,
 * img-src 'self' data:, form-action 'none'), so a gap here is not by itself
 * an exploit — but this is the layer that is meant to hold. */

const ASSET_SRC = /^\/api\/studio\/assets\/[a-z0-9]{20,32}$/;
const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;

const REVEAL_DATA = [
  "data-background-color",
  "data-background-gradient",
  "data-background-image",
  "data-background-size",
  "data-background-position",
  "data-background-repeat",
  "data-background-opacity",
  "data-transition",
  "data-transition-speed",
  "data-auto-animate",
  "data-auto-animate-id",
  "data-fragment-index",
  "data-id",
  "data-line-numbers",
  "data-trim",
  "data-noescape",
];

/* PyScript editors: <script type="py-editor" env="…">python</script>.
 *
 * The one kind of script a studio deck may carry, and a conscious trade: the
 * Python runs on this origin in a worker, so a teacher's code could call the
 * site as the student who presses Run. Approved teachers are trusted with that
 * (the terms forbid it; an admin can suspend a course). What is still held:
 *   - it runs only on a click: `setup` (auto-run), `src` and every other
 *     attribute are dropped, and `type` is fixed — no other script type;
 *   - `config` survives only as inline JSON we rebuild ourselves: Pyodide's own
 *     packages from PY_PACKAGES, and data files that are this site's studio
 *     assets. A config file URL, or anything else in it, is dropped — and only
 *     the first config of an env is kept, since PyScript refuses to boot with
 *     two ("duplicated config for env");
 *   - the code cannot end its own <script> or open an HTML comment, so it can
 *     never turn into markup;
 *   - editors are cut out before sanitize-html runs and put back only where a
 *     whole placeholder element survived, so code smuggled into an attribute
 *     value comes back as inert text, never as a tag. */
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const PY_TYPE = /\btype\s*=\s*(["']?)py-editor\1(?=[\s/]|$)/i;
const PY_ENV = /\benv\s*=\s*(["']?)([A-Za-z0-9_-]{1,40})\1(?=[\s/]|$)/i;

/** Packages an editor may ask for: ones Pyodide ships itself, fetched from the
 * jsDelivr CDN the deck's CSP already allows. Nothing that would need PyPI. */
export const PY_PACKAGES = [
  "numpy", "pandas", "matplotlib", "scipy", "scikit-learn", "sympy", "networkx", "statsmodels",
] as const;
const PY_CONFIG = /\bconfig\s*=\s*(?:'([^']*)'|"([^"]*)")/i;
const PY_FILE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,79}$/;

/** The editor's config, rebuilt from what is allowed — or null. */
export function pyConfig(attrs: string): string | null {
  const m = PY_CONFIG.exec(attrs);
  if (!m) return null;
  const raw = (m[1] ?? m[2] ?? "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const { packages, files } = parsed as { packages?: unknown; files?: unknown };
  const out: { packages?: string[]; files?: Record<string, string> } = {};
  if (Array.isArray(packages)) {
    const ok = packages.filter((p): p is string => (PY_PACKAGES as readonly string[]).includes(p as string));
    if (ok.length) out.packages = [...new Set(ok)];
  }
  if (files && typeof files === "object") {
    const ok = Object.entries(files as Record<string, unknown>).filter(
      ([url, name]) => ASSET_SRC.test(url) && typeof name === "string" && PY_FILE.test(name),
    ) as [string, string][];
    if (ok.length) out.files = Object.fromEntries(ok);
  }
  return out.packages || out.files ? JSON.stringify(out) : null;
}

function pyEditor(attrs: string, code: string, configured: Set<string>): string {
  const env = PY_ENV.exec(attrs)?.[2];
  const key = env ?? "";
  const config = configured.has(key) ? null : pyConfig(attrs);
  if (config) configured.add(key);
  const safe = code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  // The JSON holds no ' (names and URLs are pattern-checked), so it can sit in
  // a single-quoted attribute as it is — the form PyScript's examples use.
  return `<script type="py-editor"${env ? ` env="${env}"` : ""}${config ? ` config='${config}'` : ""}>${safe}</script>`;
}

/* YouTube embeds: <iframe src="https://www.youtube[-nocookie].com/embed/<id>">.
 *
 * Cross-origin iframes cannot touch our DOM or cookies. Still, only YouTube's
 * player path (/embed/<11-char id>) is allowed, query parameters are rebuilt
 * from an allowlist (no enablejsapi/origin), `allow` is fixed (no camera/mic),
 * `referrerpolicy` is fixed to `strict-origin-when-cross-origin` (sends only
 * the site origin — never an unlisted course slug — while avoiding YouTube's
 * Error 153 under the page's `Referrer-Policy: same-origin`), and any inner
 * fallback markup is stripped. */
const YOUTUBE_HOSTS = new Map<string, string>([
  ["www.youtube.com", "https://www.youtube.com"],
  ["youtube.com", "https://www.youtube.com"],
  ["www.youtube-nocookie.com", "https://www.youtube-nocookie.com"],
  ["youtube-nocookie.com", "https://www.youtube-nocookie.com"],
]);
const YOUTUBE_EMBED_PATH = /^\/embed\/([A-Za-z0-9_-]{11})$/;
const YOUTUBE_PARAMS: Record<string, RegExp> = {
  start: /^\d{1,6}$/,
  end: /^\d{1,6}$/,
  rel: /^[01]$/,
  cc_load_policy: /^[01]$/,
  cc_lang_pref: /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/,
  hl: /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/,
  controls: /^[01]$/,
};
const YOUTUBE_ALLOW =
  "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
const IFRAME_DIM = /^\d{1,4}%?$/;

/** Canonical YouTube embed URL if allowed, or null. */
export function youtubeEmbedUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.username || u.password || u.port) return null;
  const origin = YOUTUBE_HOSTS.get(u.hostname.toLowerCase());
  if (!origin) return null;
  const m = YOUTUBE_EMBED_PATH.exec(u.pathname);
  if (!m) return null;
  const params = new URLSearchParams();
  for (const [k, rule] of Object.entries(YOUTUBE_PARAMS)) {
    const v = u.searchParams.get(k);
    if (v !== null && rule.test(v)) params.set(k, v);
  }
  const q = params.toString();
  return `${origin}/embed/${m[1]}${q ? `?${q}` : ""}`;
}

/** An allowed YouTube <iframe> must never keep fallback text or nested tags. */
function stripIframeBodies(html: string): string {
  const re = /<iframe\b[^>]*>|<\/iframe>/gi;
  let out = "";
  let last = 0;
  let depth = 0;
  for (const m of html.matchAll(re)) {
    const i = m.index!;
    const tag = m[0];
    if (tag[1] !== "/") {
      if (depth === 0) out += html.slice(last, i) + tag + "</iframe>";
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) last = i + tag.length;
    }
  }
  return depth === 0 ? out + html.slice(last) : out;
}

function cleanStyle(style: string): string {
  return style
    .replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (m, _q, url: string) =>
      ASSET_SRC.test(url.trim()) ? m : "none",
    )
    .replace(/expression\s*\(|behavior\s*:|-moz-binding|javascript:/gi, "");
}

function isSafeHref(href: string): boolean {
  const h = href.trim();
  if (h.startsWith("/") && !h.startsWith("//")) return true;
  if (h.startsWith("#")) return true;
  return /^(https?:|mailto:)/i.test(h);
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "section", "aside", "div", "span", "p", "br", "hr",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "dl", "dt", "dd",
    "strong", "em", "b", "i", "u", "s", "del", "ins", "mark", "small", "sup", "sub",
    "code", "pre", "kbd", "samp", "blockquote", "q", "cite",
    "a", "img", "iframe", "figure", "figcaption",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
    "details", "summary",
  ],
  allowedAttributes: {
    "*": ["class", "style", "title", "lang", "dir", ...REVEAL_DATA],
    a: ["href", "target", "rel"],
    img: ["src", "alt", "width", "height"],
    iframe: ["src", "title", "width", "height", "allow", "allowfullscreen", "referrerpolicy", "loading"],
    td: ["colspan", "rowspan", "align"],
    th: ["colspan", "rowspan", "align", "scope"],
    ol: ["start", "type"],
    col: ["span"],
  },
  // Schemes are checked in transformTags (hrefs) and by the src regexes
  // (images, YouTube embeds); sanitize-html's own scheme check is kept as a second net.
  allowedSchemes: ["http", "https", "mailto", "data"],
  allowedSchemesByTag: { img: ["data"], a: ["http", "https", "mailto"], iframe: ["https"] },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // Discarded tags drop their text too for these, rather than leaving their
  // script or CSS source on the slide as visible text.
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "object", "svg", "math"],
  transformTags: {
    a: (tagName, attribs) => {
      const href = attribs.href ?? "";
      if (!isSafeHref(href)) {
        const { href: _drop, ...rest } = attribs;
        return { tagName, attribs: rest };
      }
      const external = /^(https?:|mailto:)/i.test(href.trim());
      return {
        tagName,
        attribs: external
          ? { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" }
          : { ...attribs, rel: attribs.rel === "noopener" ? "noopener" : "" },
      };
    },
    img: (tagName, attribs) => {
      const src = (attribs.src ?? "").trim();
      const ok = ASSET_SRC.test(src) || DATA_IMAGE.test(src);
      const next: sanitizeHtml.Attributes = ok ? { ...attribs, src } : { alt: attribs.alt ?? "" };
      return { tagName, attribs: next };
    },
    iframe: (tagName, attribs) => {
      const src = youtubeEmbedUrl(attribs.src ?? "");
      if (!src) return { tagName, attribs: {} };
      const next: sanitizeHtml.Attributes = { src };
      const title = (attribs.title ?? "").trim();
      if (title) next.title = title;
      const width = (attribs.width ?? "").trim();
      if (IFRAME_DIM.test(width)) next.width = width;
      const height = (attribs.height ?? "").trim();
      if (IFRAME_DIM.test(height)) next.height = height;
      const cls = (attribs.class ?? "").trim();
      if (cls) next.class = cls;
      const style = attribs.style ? cleanStyle(attribs.style).trim() : "";
      if (style) next.style = style;
      next.allow = YOUTUBE_ALLOW;
      next.referrerpolicy = "strict-origin-when-cross-origin";
      next.allowfullscreen = "";
      if (attribs.loading === "lazy") next.loading = "lazy";
      return { tagName, attribs: next };
    },
  },
  exclusiveFilter: (frame) => (frame.tag === "img" || frame.tag === "iframe") && !frame.attribs.src,
};

/** Sanitize a studio deck. Always returns a deck with at least one slide. */
export function sanitizeDeck(html: string): string {
  const editors: string[] = [];
  const configured = new Set<string>();
  const marker = `mlp-py-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  const marked = html.replace(SCRIPT_RE, (_m, attrs: string, code: string) => {
    if (!PY_TYPE.test(attrs)) return "";
    editors.push(pyEditor(attrs, code, configured));
    return `<pre class="${marker}-${editors.length - 1}"></pre>`;
  });
  let out = sanitizeHtml(marked, {
    ...OPTIONS,
    transformTags: {
      ...OPTIONS.transformTags,
      "*": (tagName, attribs) => {
        const next = { ...attribs };
        if (next.style) next.style = cleanStyle(next.style);
        const bg = next["data-background-image"];
        if (bg !== undefined && !ASSET_SRC.test(bg.trim())) delete next["data-background-image"];
        return { tagName, attribs: next };
      },
    },
  });
  // sanitize-html applies "*" only when no tag-specific transform exists, so
  // style on <a>/<img> needs the same pass.
  out = out.replace(/<(a|img)\b([^>]*)\sstyle="([^"]*)"/gi, (_m, tag, pre, style) =>
    `<${tag}${pre} style="${cleanStyle(style)}"`,
  );
  out = out.replace(/\srel=""/g, "");
  out = stripIframeBodies(out);
  out = out.replace(new RegExp(`<pre class="${marker}-(\\d+)"></pre>`, "g"), (_m, i: string) => editors[Number(i)] ?? "");
  if (!/<section\b/i.test(out)) out = `<section>\n${out.trim()}\n</section>`;
  return out.trim() + "\n";
}

/** How many top-level slides a deck has — for the editor's status line. */
export function slideCount(html: string): number {
  return (html.match(/<section\b/gi) ?? []).length;
}
