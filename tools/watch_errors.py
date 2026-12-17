#!/usr/bin/env python3
"""Read the production logs and print the errors that are new since last time.

The scheduled error watcher runs this first (see CLAUDE.md, "Monitoring").
Stdlib only. It talks to Vercel through the `vercel` CLI, and the token comes
from VERCEL_TOKEN or from --token-file, never from argv.

What it reads, in production:
  runtime   level error / warn / fatal: `[client-error]` reports from browsers,
            `upload-submission-token <status>` refusals, server exceptions;
  requests  every 5xx; every 4xx under /api/; 404s on the site's own pages
            (scanners probing /wp or /.env are not ours to fix).

Every record is reduced to a *signature*: ids, hashes and long numbers are
masked, so the same failure for ten students is one line. The state file
remembers each signature. A run prints the ones it has never seen ("New") and
the known ones that came back ("Seen again").

Output contract, which the agent relies on:
  exit 0  first line is either "NOTHING NEW" or "NEW: <n>";
  exit 2  "WATCHER FAILED: <why>": a query failed. That is never an all-clear.
          The site has gone a week with no errors, so "nothing" from a dead
          token and from a healthy site would look the same.

The first run seeds the state: whatever is in the window is recorded as known
and listed as such, so a month of history is not announced as news.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

PROJECT = "ml-practice-tasks"
TEAM = "avalurs-projects"
CLI_VERSION = "65.11.0"

DEFAULT_STATE = Path.home() / ".local/state/mlp-watch/state.json"
DEFAULT_TOKEN_FILE = Path.home() / ".config/mlp-watch/vercel-token"

FIRST_RUN_WINDOW = timedelta(days=7)
MAX_WINDOW = timedelta(days=14)
OVERLAP = timedelta(minutes=20)  # late-arriving records; deduped by record id
MAX_PAGES = 20
PAGE_SIZE = 1000

QUERIES = [
    ("runtime", "level:(error OR warn OR fatal)"),
    ("requests", "httpStatus >= 500"),
    ("requests", "httpStatus >= 400 AND httpStatus < 500 AND requestPath:/api/*"),
    ("requests", "httpStatus:404"),
]

# 404s worth a look: the site's own pages. Everything else is scanners and old links.
APP_PREFIXES = ("/classes", "/problems", "/notebooks", "/profile", "/teach", "/studio",
                "/brainteasers", "/admin", "/signin", "/register", "/reset-password",
                "/forgot-password")


class WatchError(Exception):
    pass


# ----------------------------------------------------------------- the CLI

def vercel_cmd() -> list[str]:
    explicit = os.environ.get("VERCEL_BIN")
    if explicit:
        return explicit.split()
    if shutil.which("vercel"):
        return ["vercel"]
    # `npm i -g vercel@<CLI_VERSION> --prefix ~/.local`, which the VPS has
    # (its non-login shells do not put ~/.local/bin on PATH).
    local = Path.home() / ".local/bin/vercel"
    if local.exists():
        return [str(local)]
    if shutil.which("npx"):
        return ["npx", "-y", f"vercel@{CLI_VERSION}"]
    raise WatchError("neither `vercel` nor `npx` is on PATH")


def run_query(source: str, query: str, since: datetime, until: datetime, env: dict) -> tuple[list[dict], list]:
    """All records of one query in [since, until], following pages. Raises unless
    the CLI ends with its summary line: no summary means the query did not run."""
    base = vercel_cmd() + ["logs"] + (["requests"] if source == "requests" else []) + [
        "-e", "production", "--json", "-n", str(PAGE_SIZE),
        "-p", PROJECT, "-S", TEAM,
        "--since", iso(since), "--until", iso(until), "-q", query,
    ]
    records: list[dict] = []
    excluded: list = []
    cmd = base
    for _ in range(MAX_PAGES):
        # cwd: a dir with no .vercel/, so a linked checkout cannot change the target.
        with tempfile.TemporaryDirectory() as cwd:
            proc = subprocess.run(cmd, capture_output=True, text=True, env=env, cwd=cwd, timeout=180)
        summary = None
        for line in proc.stdout.splitlines():
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if obj.get("type") == "summary":
                summary = obj
            elif isinstance(obj.get("data"), dict):
                records.append(obj["data"])
        if proc.returncode != 0 or summary is None:
            err = (proc.stderr or proc.stdout).strip().splitlines()[-3:]
            raise WatchError(f"{source} `{query}` exited {proc.returncode}: {' | '.join(err)[:400]}")
        excluded += summary.get("excludedIntervals") or []
        page = summary.get("pagination") or {}
        if not page.get("hasMore") or not page.get("next"):
            return records, excluded
        cmd = vercel_cmd() + ["logs", "--next", page["next"], "--json", "-n", str(PAGE_SIZE), "-S", TEAM]
    raise WatchError(f"{source} `{query}`: more than {MAX_PAGES * PAGE_SIZE} records in the window")


# ----------------------------------------------------------- signatures

ID_PATTERNS = [
    (re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I), "<uuid>"),
    (re.compile(r"\bc[a-z0-9]{20,30}\b"), "<id>"),          # cuid (Prisma ids)
    (re.compile(r"\bdpl_[A-Za-z0-9]+\b"), "<dpl>"),
    (re.compile(r"\b[0-9a-f]{12,}\b", re.I), "<hex>"),
    (re.compile(r"\b\d{5,}\b"), "<n>"),
]


def mask(text: str) -> str:
    for pattern, repl in ID_PATTERNS:
        text = pattern.sub(repl, text)
    return re.sub(r"\s+", " ", text).strip()


def mask_path(path: str) -> str:
    path = (path or "").split("?")[0]
    segments = []
    for seg in path.split("/"):
        masked = mask(seg)
        segments.append(":id" if masked != seg and masked.startswith("<") else masked)
    return "/".join(segments) or "/"


def headline(message: str) -> str:
    """The part of a log message that names the failure: first line, without the
    JSON context the routes append after it."""
    first = (message or "").strip().splitlines()[0] if (message or "").strip() else "(empty)"
    cut = first.find(" {")
    return first[:cut] if cut > 0 else first


def json_tail(message: str) -> dict:
    first = (message or "").strip().splitlines()[0] if message else ""
    cut = first.find(" {")
    if cut < 0:
        return {}
    try:
        tail = json.loads(first[cut + 1:])
        return tail if isinstance(tail, dict) else {}
    except json.JSONDecodeError:
        return {}


def runtime_record(d: dict) -> tuple[str, dict]:
    message = d.get("message") or ""
    head = headline(message)[:160]  # the key; the example keeps the full message
    level = d.get("level") or "?"
    if head.startswith("[client-error]"):
        key = f"client | {mask(head)}"
    else:
        key = f"server {level} | {d.get('requestMethod') or ''} {mask_path(d.get('requestPath') or '')} | {mask(head)}"
    tail = json_tail(message)
    example = {
        "time": d.get("timestamp"),
        "level": level,
        "path": d.get("requestPath"),
        "message": message[:700],
    }
    if tail:
        example["page"] = tail.get("page")
        example["user"] = tail.get("userId")
        example["context"] = tail.get("context")
    return key, example


def request_record(d: dict) -> tuple[str, dict] | None:
    status = d.get("httpStatus") or 0
    path = d.get("requestPath") or ""
    if status == 404 and not any(path == p or path.startswith(p + "/") for p in APP_PREFIXES):
        return None
    if status == 499:  # the client went away
        return None
    key = f"http {status} | {d.get('requestMethod') or ''} {mask_path(path)}"
    example = {
        "time": d.get("timestamp"),
        "status": status,
        "path": path,
        "country": d.get("clientIpCountry"),
        "agent": (d.get("clientUserAgent") or "")[:90],
    }
    return key, example


def record_id(d: dict) -> str:
    raw = f"{d.get('requestId')}|{d.get('timestamp')}|{d.get('message') or d.get('httpStatus')}"
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


# ----------------------------------------------------------------- state

def iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def parse_time(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def load_state(path: Path) -> dict | None:
    if not path.exists():
        return None
    return json.loads(path.read_text())


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1, sort_keys=True))
    tmp.replace(path)


# ------------------------------------------------------------------ main

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--state", type=Path, default=DEFAULT_STATE)
    ap.add_argument("--token-file", type=Path, default=DEFAULT_TOKEN_FILE)
    ap.add_argument("--since", help="ISO time; overrides the state's last run")
    ap.add_argument("--dry-run", action="store_true", help="do not update the state")
    ap.add_argument("--examples", type=int, default=3, help="examples per signature")
    args = ap.parse_args()

    env = dict(os.environ)
    if not env.get("VERCEL_TOKEN"):
        if not args.token_file.exists():
            print(f"WATCHER FAILED: no VERCEL_TOKEN and no {args.token_file}")
            return 2
        env["VERCEL_TOKEN"] = args.token_file.read_text().strip()
    env.setdefault("VERCEL_TELEMETRY_DISABLED", "1")

    now = datetime.now(timezone.utc)
    state = load_state(args.state)
    seeding = state is None
    if seeding:
        state = {"version": 1, "signatures": {}, "recent": {}, "last_until": None}
    if args.since:
        since = parse_time(args.since)
    elif state.get("last_until"):
        since = parse_time(state["last_until"]) - OVERLAP
    else:
        since = now - FIRST_RUN_WINDOW
    since = max(since, now - MAX_WINDOW)

    found: dict[str, dict] = {}
    excluded: list = []
    recent = dict(state.get("recent") or {})
    try:
        for source, query in QUERIES:
            records, skipped = run_query(source, query, since, now, env)
            excluded += skipped
            for d in records:
                rid = record_id(d)
                if rid in recent:
                    continue
                recent[rid] = d.get("timestamp") or iso(now)
                parsed = runtime_record(d) if source == "runtime" else request_record(d)
                if parsed is None:
                    continue
                key, example = parsed
                hit = found.setdefault(key, {"count": 0, "first": example["time"], "last": example["time"], "examples": []})
                hit["count"] += 1
                t = example["time"] or iso(now)
                hit["first"] = min(hit["first"] or t, t)
                hit["last"] = max(hit["last"] or t, t)
                if len(hit["examples"]) < args.examples:
                    hit["examples"].append(example)
    except (WatchError, subprocess.TimeoutExpired, OSError) as e:
        print(f"WATCHER FAILED: {e}")
        return 2

    signatures = state["signatures"]
    new = {k: v for k, v in found.items() if k not in signatures}
    again = {k: v for k, v in found.items() if k in signatures}

    window = f"{iso(since)[:16]}Z → {iso(now)[:16]}Z"
    if seeding:
        print(f"NOTHING NEW (first run: seeded {len(found)} signatures from {window})")
    elif new:
        print(f"NEW: {len(new)}")
    else:
        print("NOTHING NEW")
    print(f"window {window}; {len(QUERIES)} queries ok"
          + (f"; Vercel excluded intervals: {json.dumps(excluded)[:300]}" if excluded else ""))

    def show(title: str, items: dict, with_examples: bool) -> None:
        if not items:
            return
        print(f"\n## {title} ({len(items)})")
        for key, hit in sorted(items.items(), key=lambda kv: -kv[1]["count"]):
            total = signatures.get(key, {}).get("count", 0) + hit["count"]
            since_note = f", {total} since {signatures[key]['first'][:10]}" if key in signatures else ""
            print(f"- `{key}`: {hit['count']}× ({hit['first'][:16]}Z – {hit['last'][:16]}Z){since_note}")
            if with_examples:
                for ex in hit["examples"]:
                    print("    " + json.dumps(ex, ensure_ascii=False)[:900])

    show("Seeded as known" if seeding else "New", new, with_examples=not seeding)
    show("Seen again", again, with_examples=False)

    if not args.dry_run:
        for key, hit in found.items():
            sig = signatures.setdefault(key, {"first": hit["first"], "count": 0})
            sig["count"] += hit["count"]
            sig["last"] = hit["last"]
        cutoff = iso(now - OVERLAP - timedelta(hours=1))
        state["recent"] = {rid: t for rid, t in recent.items() if t >= cutoff}
        state["last_until"] = iso(now)
        save_state(args.state, state)
    return 0


if __name__ == "__main__":
    sys.exit(main())
