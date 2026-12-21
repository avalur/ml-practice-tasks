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

const PY_ATTR_RE = /([^\s"'=<>\/`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const PY_ENV_VAL = /^[A-Za-z0-9_-]{1,40}$/;

function parsePyConfig(raw: string): { value: string | null; stripped: boolean } {
  const decoded = raw.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return { value: null, stripped: true };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { value: null, stripped: true };
  }
  const obj = parsed as Record<string, unknown>;
  let stripped = Object.keys(obj).some((k) => k !== "packages" && k !== "files");
  const { packages, files } = obj;
  const out: { packages?: string[]; files?: Record<string, string> } = {};
  if (packages !== undefined) {
    if (!Array.isArray(packages)) {
      stripped = true;
    } else {
      const ok = packages.filter((p): p is string => (PY_PACKAGES as readonly string[]).includes(p as string));
      if (ok.length !== packages.length) stripped = true;
      if (ok.length) out.packages = [...new Set(ok)];
    }
  }
  if (files !== undefined) {
    if (!files || typeof files !== "object" || Array.isArray(files)) {
      stripped = true;
    } else {
      const entries = Object.entries(files as Record<string, unknown>);
      const ok = entries.filter(
        ([url, name]) => ASSET_SRC.test(url) && typeof name === "string" && PY_FILE.test(name),
      ) as [string, string][];
      if (ok.length !== entries.length) stripped = true;
      if (ok.length) out.files = Object.fromEntries(ok);
    }
  }
  const value = out.packages || out.files ? JSON.stringify(out) : null;
  if (!value) stripped = true;
  return { value, stripped };
}

/** The editor's config, rebuilt from what is allowed — or null. */
export function pyConfig(attrs: string): string | null {
  const m = PY_CONFIG.exec(attrs);
  if (!m) return null;
  return parsePyConfig(m[1] ?? m[2] ?? "").value;
}

function pyEditor(
  attrs: string,
  code: string,
  configured: Set<string>,
): { html: string; stripped: boolean } {
  const env = PY_ENV.exec(attrs)?.[2];
  const key = env ?? "";
  let stripped = false;
  let hasConfigAttr = false;
  for (const m of attrs.matchAll(PY_ATTR_RE)) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    if (name === "type") {
      if (val.toLowerCase() !== "py-editor") stripped = true;
    } else if (name === "env") {
      if (!PY_ENV_VAL.test(val)) stripped = true;
    } else if (name === "config") {
      hasConfigAttr = true;
    } else {
      stripped = true;
    }
  }
  let config: string | null = null;
  if (hasConfigAttr) {
    if (configured.has(key)) {
      stripped = true;
    } else {
      const cm = PY_CONFIG.exec(attrs);
      if (!cm) {
        stripped = true;
      } else {
        const parsed = parsePyConfig(cm[1] ?? cm[2] ?? "");
        config = parsed.value;
        if (parsed.stripped) stripped = true;
        if (config) configured.add(key);
      }
    }
  }
  const safe = code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  if (safe !== code) stripped = true;
  // The JSON holds no ' (names and URLs are pattern-checked), so it can sit in
  // a single-quoted attribute as it is — the form PyScript's examples use.
  const html = `<script type="py-editor"${env ? ` env="${env}"` : ""}${config ? ` config='${config}'` : ""}>${safe}</script>`;
  return { html, stripped };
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
const YOUTUBE_ALLOW_SET = new Set(
  YOUTUBE_ALLOW.split(";").map((s) => s.trim().toLowerCase()),
);
const IFRAME_OWN_ATTRS = new Set([
  "src", "title", "width", "height", "class", "style",
  "allow", "allowfullscreen", "referrerpolicy", "loading",
]);
const IFRAME_DIM = /^\d{1,4}%?$/;

function parseYoutubeEmbed(raw: string): { url: string; stripped: boolean } | null {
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
  let stripped = u.hash.length > 0;
  for (const [k, v] of u.searchParams.entries()) {
    const rule = YOUTUBE_PARAMS[k];
    if (!rule || !rule.test(v)) stripped = true;
  }
  const params = new URLSearchParams();
  for (const [k, rule] of Object.entries(YOUTUBE_PARAMS)) {
    const v = u.searchParams.get(k);
    if (v !== null && rule.test(v)) params.set(k, v);
  }
  const q = params.toString();
  return { url: `${origin}/embed/${m[1]}${q ? `?${q}` : ""}`, stripped };
}

/** Canonical YouTube embed URL if allowed, or null. */
export function youtubeEmbedUrl(raw: string): string | null {
  return parseYoutubeEmbed(raw)?.url ?? null;
}

/** An allowed YouTube <iframe> must never keep fallback text or nested tags. */
function stripIframeBodies(html: string): { html: string; stripped: boolean } {
  const re = /<iframe\b[^>]*>|<\/iframe>/gi;
  let out = "";
  let last = 0;
  let depth = 0;
  let bodyStart = 0;
  let stripped = false;
  for (const m of html.matchAll(re)) {
    const i = m.index!;
    const tag = m[0];
    if (tag[1] !== "/") {
      if (depth === 0) {
        out += html.slice(last, i) + tag + "</iframe>";
        bodyStart = i + tag.length;
      } else {
        stripped = true;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) {
        if (html.slice(bodyStart, i).trim().length > 0) stripped = true;
        last = i + tag.length;
      }
    }
  }
  if (depth > 0) stripped = true;
  return { html: depth === 0 ? out + html.slice(last) : out, stripped };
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
  if (h.startsWith("/") && !/^[/\\]{2}/.test(h)) return true;
  if (h.startsWith("#")) return true;
  return /^(https?:|mailto:)/i.test(h);
}

const ALLOWED_TAGS = [
  "section", "aside", "div", "span", "p", "br", "hr",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "dl", "dt", "dd",
  "strong", "em", "b", "i", "u", "s", "del", "ins", "mark", "small", "sup", "sub",
  "code", "pre", "kbd", "samp", "blockquote", "q", "cite",
  "a", "img", "iframe", "figure", "figcaption",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
  "details", "summary",
];
const ALLOWED_TAG_SET = new Set(ALLOWED_TAGS);

const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  "*": ["class", "style", "title", "lang", "dir", ...REVEAL_DATA],
  a: ["href", "target", "rel"],
  img: ["src", "alt", "width", "height"],
  iframe: ["src", "title", "width", "height", "allow", "allowfullscreen", "referrerpolicy", "loading"],
  td: ["colspan", "rowspan", "align"],
  th: ["colspan", "rowspan", "align", "scope"],
  ol: ["start", "type"],
  col: ["span"],
};
const ALLOWED_GLOBAL_ATTRS = new Set(ALLOWED_ATTRIBUTES["*"]);
const ALLOWED_TAG_ATTRS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(ALLOWED_ATTRIBUTES)
    .filter(([k]) => k !== "*")
    .map(([k, v]) => [k, new Set(v)]),
);

const BASE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTRIBUTES,
  // Schemes are checked in transformTags (hrefs) and by the src regexes
  // (images, YouTube embeds); sanitize-html's own scheme check is kept as a second net.
  allowedSchemes: ["http", "https", "mailto", "data"],
  allowedSchemesByTag: { img: ["data"], a: ["http", "https", "mailto"], iframe: ["https"] },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // Discarded tags drop their text too for these, rather than leaving their
  // script or CSS source on the slide as visible text.
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "object", "svg", "math"],
};

/** Sanitize a studio deck and report whether any disallowed markup was removed
 * (ignoring harmless HTML normalizations such as `<br>` -> `<br />`, style
 * whitespace, entity escaping, or added external-link `target`/`rel`). */
export function sanitizeDeckWithReport(html: string): { deck: string; stripped: boolean } {
  const editors: string[] = [];
  const configured = new Set<string>();
  const marker = `mlp-py-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  let stripped = false;
  const marked = html.replace(SCRIPT_RE, (_m, attrs: string, code: string) => {
    if (!PY_TYPE.test(attrs)) {
      stripped = true;
      return "";
    }
    const ed = pyEditor(attrs, code, configured);
    if (ed.stripped) stripped = true;
    editors.push(ed.html);
    return `<pre class="${marker}-${editors.length - 1}"></pre>`;
  });
  let out = sanitizeHtml(marked, {
    ...BASE_OPTIONS,
    onOpenTag: (name, attribs) => {
      if (!ALLOWED_TAG_SET.has(name)) {
        stripped = true;
        return;
      }
      if (name === "iframe") {
        for (const attr of Object.keys(attribs)) {
          if (!IFRAME_OWN_ATTRS.has(attr)) stripped = true;
        }
        return;
      }
      const tagAttrs = ALLOWED_TAG_ATTRS[name];
      for (const attr of Object.keys(attribs)) {
        if (!ALLOWED_GLOBAL_ATTRS.has(attr) && !tagAttrs?.has(attr)) stripped = true;
      }
    },
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href ?? "";
        if (!isSafeHref(href)) {
          if (attribs.href !== undefined && href.trim() !== "") stripped = true;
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
        if (!ok) stripped = true;
        const next: sanitizeHtml.Attributes = ok ? { ...attribs, src } : { alt: attribs.alt ?? "" };
        return { tagName, attribs: next };
      },
      iframe: (tagName, attribs) => {
        const parsed = parseYoutubeEmbed(attribs.src ?? "");
        if (!parsed) {
          stripped = true;
          return { tagName, attribs: {} };
        }
        if (parsed.stripped) stripped = true;
        const next: sanitizeHtml.Attributes = { src: parsed.url };
        const title = (attribs.title ?? "").trim();
        if (title) next.title = title;
        const width = (attribs.width ?? "").trim();
        if (width) {
          if (IFRAME_DIM.test(width)) next.width = width;
          else stripped = true;
        }
        const height = (attribs.height ?? "").trim();
        if (height) {
          if (IFRAME_DIM.test(height)) next.height = height;
          else stripped = true;
        }
        const cls = (attribs.class ?? "").trim();
        if (cls) next.class = cls;
        if (attribs.style) {
          const cleaned = cleanStyle(attribs.style);
          if (cleaned !== attribs.style) stripped = true;
          const style = cleaned.trim();
          if (style) next.style = style;
        }
        if (attribs.allow) {
          const tokens = attribs.allow.split(";").map((s) => s.trim().toLowerCase()).filter(Boolean);
          if (tokens.some((t) => !YOUTUBE_ALLOW_SET.has(t))) stripped = true;
        }
        if (attribs.referrerpolicy && attribs.referrerpolicy.trim().toLowerCase() !== "strict-origin-when-cross-origin") {
          stripped = true;
        }
        next.allow = YOUTUBE_ALLOW;
        next.referrerpolicy = "strict-origin-when-cross-origin";
        next.allowfullscreen = "";
        if (attribs.loading) {
          if (attribs.loading === "lazy") next.loading = "lazy";
          else stripped = true;
        }
        return { tagName, attribs: next };
      },
      "*": (tagName, attribs) => {
        const next = { ...attribs };
        if (next.style) {
          const cleaned = cleanStyle(next.style);
          if (cleaned !== next.style) stripped = true;
          next.style = cleaned;
        }
        const bg = next["data-background-image"];
        if (bg !== undefined && !ASSET_SRC.test(bg.trim())) {
          if (bg.trim() !== "") stripped = true;
          delete next["data-background-image"];
        }
        return { tagName, attribs: next };
      },
    },
    exclusiveFilter: (frame) => {
      const drop = (frame.tag === "img" || frame.tag === "iframe") && !frame.attribs.src;
      if (drop) stripped = true;
      return drop;
    },
  });
  // Defense-in-depth pass in case a tag-specific transform ever bypasses "*".
  out = out.replace(/<(a|img)\b([^>]*)\sstyle="([^"]*)"/gi, (_m, tag, pre, style: string) => {
    const cleaned = cleanStyle(style);
    if (cleaned !== style) stripped = true;
    return `<${tag}${pre} style="${cleaned}"`;
  });
  out = out.replace(/\srel=""/g, "");
  const iframeRes = stripIframeBodies(out);
  out = iframeRes.html;
  if (iframeRes.stripped) stripped = true;
  let restored = 0;
  out = out.replace(new RegExp(`<pre class="${marker}-(\\d+)"></pre>`, "g"), (_m, i: string) => {
    restored++;
    return editors[Number(i)] ?? "";
  });
  if (restored !== editors.length) stripped = true;
  if (!/<section\b/i.test(out)) out = `<section>\n${out.trim()}\n</section>`;
  return { deck: out.trim() + "\n", stripped };
}

/** Sanitize a studio deck. Always returns a deck with at least one slide. */
export function sanitizeDeck(html: string): string {
  return sanitizeDeckWithReport(html).deck;
}

/** How many top-level slides a deck has — for the editor's status line. */
export function slideCount(html: string): number {
  return (html.match(/<section\b/gi) ?? []).length;
}
