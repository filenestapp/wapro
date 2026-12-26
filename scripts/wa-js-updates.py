"""Run from the repository root. Only the read-only job builds WA-JS."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from urllib.parse import urlencode
import zipfile

REPO = os.environ["GITHUB_REPOSITORY"]
UPSTREAM = "wppconnect-team/wa-js"
BRANCH = "automation/wa-js-update"
REF = f"refs/heads/{BRANCH}"
TITLE = "Update the bundled WA-JS"
MARKER = "<!-- wa-js-updates -->"
END = "<!-- /wa-js-updates -->"
RUNS = f"https://github.com/{REPO}/actions/runs/"
PULLS = f"repos/{REPO}/pulls"
FILTER = f"base=main&head={REPO.split('/')[0]}:{BRANCH}"
APPROVAL = "If the pull request checks are waiting for approval, press **Approve workflows to run**."
RECORD = "vendor/wa-js/source.json"
FILES = {
    "bundle": "content/wapro.js",
    "notices": "content/wppconnect-wa.js.LICENSE.txt",
    "changes": "vendor/wa-js/wapro-changes.diff",
    "license": "vendor/wa-js/LICENSE",
    "packages": "vendor/wa-js/THIRD-PARTY-LICENSES",
}
LIMIT = 10 * 1024 * 1024
CURRENT = json.loads(Path("extension", RECORD).read_bytes())


def run(*args, data=None):
    return subprocess.check_output(args, input=data).decode().strip()


def sha(value):
    if not re.fullmatch("[0-9a-f]{40}", value):
        raise ValueError("Invalid commit")
    return value


def head():
    line = run("git", "ls-remote", "--refs", "origin", REF)
    return sha(line.split()[0]) if line else ""


def check():
    target = sha(run("gh", "api", f"repos/{UPSTREAM}/commits/main", "--jq", ".sha"))
    if target == CURRENT["commit"]:
        return
    previous = head()
    proposed = ""
    if previous:
        run("git", "fetch", "--quiet", "--depth=1", "origin", previous)
        try:
            if json.loads(run("git", "show", f"{previous}:extension/{RECORD}"))["commit"] == target:
                proposed = previous
        except (subprocess.CalledProcessError, ValueError, KeyError, TypeError):
            pass  # The writer checks ownership even if someone removed the record.
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"sha={target}", file=output)
        print(f"proposed={proposed}", file=output)
        if not proposed:
            print("build=true", file=output)


def unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Duplicate source field")
    return fields


def compare(base, tip):
    return run("gh", "api", f"repos/{UPSTREAM}/compare/{sha(base)}...{tip}", "--jq", ".status")


def artifact(target):
    # Read the ZIP directory before any extraction can hide links or duplicate names.
    name = f"wa-js-{int(os.environ['BUILD_ATTEMPT'])}"
    url = f"repos/{REPO}/actions/runs/{os.environ['GITHUB_RUN_ID']}/artifacts?name={name}"
    item, = json.loads(run("gh", "api", url))["artifacts"]
    if item["name"] != name or item["size_in_bytes"] > LIMIT:
        raise ValueError("Unexpected artifact")
    url = f"repos/{REPO}/actions/artifacts/{int(item['id'])}/zip"
    with subprocess.Popen(["gh", "api", url], stdout=subprocess.PIPE) as download:
        raw = download.stdout.read(LIMIT + 1)
        if len(raw) > LIMIT:
            download.kill()
            raise ValueError("Artifact too large")
        if download.wait():
            raise RuntimeError("Download failed")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        expected = sorted([RECORD, *FILES.values()])
        if sorted(e.orig_filename for e in entries) != expected:
            raise ValueError("Unexpected artifact paths")
        if sum(e.file_size for e in entries) > LIMIT or any(
            not stat.S_ISREG(e.external_attr >> 16) for e in entries
        ):
            raise ValueError("Expected small regular files")
        files = {e.filename: archive.read(e) for e in entries}

    record = json.loads(files[RECORD].decode("utf-8"), object_pairs_hook=unique_fields)
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", record["version"]):
        raise ValueError("Invalid version")
    if record != {
        "repository": CURRENT["repository"],
        "commit": sha(target),
        "version": record["version"],
        "sha256": {key: hashlib.sha256(files[path]).hexdigest() for key, path in FILES.items()},
    }:
        raise ValueError("Invalid source record or checksums")
    if compare(target, "main") not in ("identical", "ahead"):
        raise ValueError("Commit is not on WA-JS main")
    return files


def issue():
    issues = json.loads(run("gh", "issue", "list", "--author", "app/github-actions",
                            "--state", "all", "--limit", "200", "--search", f'in:title "{TITLE}"',
                            "--json", "number,title,body,state"))
    matches = [i for i in issues if i["title"] == TITLE and MARKER in i["body"]]
    existing = next((i for i in matches if i["state"] == "OPEN"), matches[0] if matches else None)
    body = existing["body"] if existing else ""
    saved = re.search(re.escape(MARKER) + r"\s*<!-- wa-js-state: (\{.*\}) -->", body)
    if saved:
        return existing, json.loads(saved[1])
    legacy = re.search(r"<!-- wa-js-head: ([0-9a-f]{40}) -->", body)
    return existing, {"head": legacy[1] if legacy else ""}


def replace_section(body, section):
    if body.count(MARKER) != 1 or body.count(END) != 1 or body.index(END) < body.index(MARKER):
        return body
    return body.partition(MARKER)[0] + section + body.partition(END)[2]


def report(existing, message, state):
    body = f"{MARKER}\n<!-- wa-js-state: {json.dumps(state)} -->\n{message}\n\n{APPROVAL}\n{END}"
    url = f"repos/{REPO}/issues"
    if not existing:
        return json.loads(run("gh", "api", url, "-f", f"title={TITLE}", "-f", f"body={body}"))
    url += f"/{existing['number']}"
    old = json.loads(run("gh", "api", url))["body"]
    if END not in old and "wa-js-state:" not in old and old.count(MARKER) == 1:
        # Preserve unmarked notes in an older Issue.
        old = old.replace(MARKER, MARKER + END)
    updated = replace_section(old, body)
    if updated == old and body not in old:
        raise ValueError("Missing or ambiguous Issue markers")
    return json.loads(run("gh", "api", url, "-X", "PATCH", "-f", "state=open", "-f", f"body={updated}"))


def prepare(files, target):
    # Put only these blobs in the index. No artifact file ever enters the working directory.
    for path, content in files.items():
        blob = run("git", "hash-object", "-w", "--stdin", data=content)
        run("git", "update-index", "--cacheinfo", f"100644,{blob},extension/{path}")
    return run("git", "-c", "user.name=github-actions[bot]",
               "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
               "commit-tree", run("git", "write-tree"), "-p", "HEAD", "-m", f"{TITLE} to {target}")


def pull_request(number, target, link):
    title = f"{TITLE} (Closes #{number})"
    compare = f"https://github.com/{UPSTREAM}/compare/{CURRENT['commit']}...{target}"
    section = f"""{MARKER}
## Summary of Changes

[Compare the WA-JS commits]({compare}). The bundle includes the WAPro changes.

## Scope & Contract Compliance

Only the bundled files, licenses, patch and source record are in scope.

## Verification Results (Exact Commands & Output)

[Build and test run]({link}) passed in `extension/` with `npm run update:wa-js -- --ref {target}`,
`npm ci`, `./node_modules/.bin/tsc --noEmit` and `npm test`.

{APPROVAL}
{END}"""
    prs = json.loads(run("gh", "api", f"{PULLS}?state=open&{FILTER}"))
    if prs:
        pr = prs[0]
        body = replace_section(pr["body"] or "", section)
        if body != (pr["body"] or ""):
            run("gh", "api", f"{PULLS}/{pr['number']}", "-X", "PATCH", "-f", f"body={body}")
        return pr["html_url"]

    body = f"""## Linked Issue

Closes #{number}

{section}

## Reviewer Agent Sign-Off Checklist

- [ ] A reviewer runs `npm run update:wa-js -- --verify` in `extension/` and checks the changes.
- [ ] Before merging, sign in to the real WhatsApp Web, read chats and send a message to your own number. CI cannot do this check.
- [ ] CI and independent review pass on the current commit."""
    fields = ["-f", f"title={title}", "-f", f"body={body}"]
    result = subprocess.run(["gh", "api", PULLS, "-f", "base=main", "-f", f"head={BRANCH}",
                             *fields, "--jq", ".html_url"], capture_output=True, text=True)
    if result.returncode == 0:
        return result.stdout.strip()
    if "HTTP 403" in result.stderr or "not permitted to create" in result.stderr:
        query = urlencode({"quick_pull": 1, "title": title, "body": body})
        return f"[Open the pull request by hand](https://github.com/{REPO}/compare/main...{BRANCH}?{query})"
    raise RuntimeError("Pull request creation failed")


def finish(saved, state, recovering=False):
    target = sha(state["target"])
    commit = sha(state["pending"])
    link = f"{RUNS}{int(state['run'])}"
    ci = f"repos/{REPO}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch={BRANCH}&head_sha={commit}"
    if not recovering or not json.loads(run("gh", "api", ci))["total_count"]:
        run("gh", "workflow", "run", "ci.yml", "--ref", BRANCH)
    pr = pull_request(saved["number"], target, link)
    report(saved, f"WA-JS `{target}` is ready for review. {pr}\n\n[View run]({link}).",
           {"head": commit, "last": target})


def publish():
    existing, state = issue()
    previous = head()
    if previous and previous not in (state.get("head"), state.get("pending")):
        report(existing, f"The head of `{BRANCH}` changed outside this workflow. It was left untouched.", state)
        return

    target = os.environ.get("SHA")
    if target:
        target = sha(target)
        latest = state.get("target") or state.get("last")
        if target == state.get("last"):
            return
        if latest and target != latest and compare(latest, target) != "ahead":
            return

    run_id = int(os.environ["GITHUB_RUN_ID"])
    if os.environ.get("FAILURE"):
        step = {
            "conflict": "Applying WAPro changes (cherry-pick conflict)",
            "build": "WA-JS build",
            "install": "npm ci",
            "types": "TypeScript",
            "tests": "npm test",
        }.get(os.environ["FAILURE"], "Update preparation")
        report(existing, f"{step} failed. [View run]({RUNS}{run_id}).", state)
        return  # The build job remains red.

    if target == state.get("target") and state.get("pending"):
        closed = json.loads(run("gh", "api", f"{PULLS}?state=closed&{FILTER}"))
        if any(p["head"]["sha"] == state["pending"] and not p["merged_at"] for p in closed):
            return
        if previous == state["pending"]:
            finish(existing, state, recovering=True)
            return
    if os.environ.get("PROPOSED"):
        if previous != os.environ["PROPOSED"]:
            raise RuntimeError("Branch changed during the check")
        return

    files = artifact(sha(target))
    if all(files[FILES[k]] == Path("extension", FILES[k]).read_bytes() for k in ("bundle", "changes")):
        return
    if run("git", "rev-parse", "HEAD") != os.environ["GITHUB_SHA"]:
        raise RuntimeError("Main advanced during the build")
    commit = prepare(files, target)
    # Record both possible heads before the push. A failed build never advances "last".
    state.update(head=previous, pending=commit, target=target, run=run_id)
    saved = report(existing, f"Prepared WA-JS `{target}`. [View run]({RUNS}{run_id}).", state)
    try:
        run("git", "push", f"--force-with-lease={REF}:{previous}", "origin", f"{commit}:{REF}")
    except subprocess.CalledProcessError:
        if head() in (previous, commit):
            raise
        report(saved, f"The head of `{BRANCH}` changed while preparing the update. Check the branch.", state)
        return
    finish(saved, state)


if __name__ == "__main__":
    {"check": check, "publish": publish}[sys.argv[1]]()
