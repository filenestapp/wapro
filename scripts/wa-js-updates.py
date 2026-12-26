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
    status = run("gh", "api", f"repos/{UPSTREAM}/compare/{target}...main", "--jq", ".status")
    if status not in ("identical", "ahead"):
        raise ValueError("Commit is not on WA-JS main")
    return files


def issue():
    issues = json.loads(run("gh", "issue", "list", "--author", "app/github-actions",
                            "--state", "all", "--limit", "200", "--search", f'in:title "{TITLE}"',
                            "--json", "number,title,body,state"))
    matches = [i for i in issues if i["title"] == TITLE and i["body"].startswith(MARKER)]
    return next((i for i in matches if i["state"] == "OPEN"), matches[0] if matches else None)


def report(existing, message, commit):
    body = f"{MARKER}\n<!-- wa-js-head: {commit} -->\n{message}"
    url = f"repos/{REPO}/issues"
    if existing:
        return json.loads(run("gh", "api", f"{url}/{existing['number']}", "-X", "PATCH",
                              "-f", "state=open", "-f", f"body={body}"))
    return json.loads(run("gh", "api", url, "-f", f"title={TITLE}", "-f", f"body={body}"))


def push(files, previous, target):
    # Put only these blobs in the index. No artifact file ever enters the working directory.
    for path, content in files.items():
        blob = run("git", "hash-object", "-w", "--stdin", data=content)
        run("git", "update-index", "--cacheinfo", f"100644,{blob},extension/{path}")
    commit = run("git", "-c", "user.name=github-actions[bot]",
                 "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                 "commit-tree", run("git", "write-tree"), "-p", "HEAD", "-m", f"{TITLE} to {target}")
    run("git", "push", f"--force-with-lease={REF}:{previous}", "origin", f"{commit}:{REF}")
    return commit


def pull_request(number, target, link):
    title = f"{TITLE} (Closes #{number})"
    compare = f"https://github.com/{UPSTREAM}/compare/{CURRENT['commit']}...{target}"
    body = f"""## Linked Issue

Closes #{number}

## Summary of Changes

[Compare the WA-JS commits]({compare}). The bundle includes the WAPro changes.

## Scope & Contract Compliance

Only the bundled files, licenses, patch and source record are in scope.

## Verification Results (Exact Commands & Output)

[Build and test run]({link}) passed in `extension/` with `npm run update:wa-js -- --ref {target}`,
`npm ci`, `./node_modules/.bin/tsc --noEmit` and `npm test`.

## Reviewer Agent Sign-Off Checklist

- [ ] A reviewer runs `npm run update:wa-js -- --verify` in `extension/` and checks the changes.
- [ ] Before merging, sign in to the real WhatsApp Web, read chats and send a message to your own number. CI cannot do this check.
- [ ] CI and independent review pass on the current commit."""
    url = f"repos/{REPO}/pulls"
    prs = json.loads(run("gh", "api", f"{url}?state=open&base=main&head={REPO.split('/')[0]}:{BRANCH}"))
    fields = ["-f", f"title={title}", "-f", f"body={body}"]
    if prs:
        return run("gh", "api", f"{url}/{prs[0]['number']}", "-X", "PATCH", *fields, "--jq", ".html_url")
    result = subprocess.run(["gh", "api", url, "-f", "base=main", "-f", f"head={BRANCH}",
                             *fields, "--jq", ".html_url"], capture_output=True, text=True)
    if result.returncode == 0:
        return result.stdout.strip()
    if "HTTP 403" in result.stderr or "not permitted to create" in result.stderr:
        query = urlencode({"quick_pull": 1, "title": title, "body": body})
        return f"[Open the pull request by hand](https://github.com/{REPO}/compare/main...{BRANCH}?{query})"
    raise RuntimeError("Pull request creation failed")


def finish(saved, target, link, commit):
    run("gh", "workflow", "run", "ci.yml", "--ref", BRANCH)
    pr = pull_request(saved["number"], target, link)
    report(saved, f"WA-JS `{target}` is ready for review. {pr}\n\n[View run]({link}).", commit)


def publish():
    runs = f"https://github.com/{REPO}/actions/runs/"
    link = runs + os.environ["GITHUB_RUN_ID"]
    existing = issue()
    previous = head()
    recorded = re.search(r"<!-- wa-js-head: ([0-9a-f]{40}) -->", existing["body"]) if existing else None
    owned = recorded[1] if recorded else ""
    if previous and previous != owned:
        report(existing, f"The head of `{BRANCH}` changed outside this workflow. It was left untouched.", owned)
        return
    if os.environ.get("FAILURE"):
        step = {
            "conflict": "Applying WAPro changes (cherry-pick conflict)",
            "build": "WA-JS build",
            "install": "npm ci",
            "types": "TypeScript",
            "tests": "npm test",
        }.get(os.environ["FAILURE"], "Update preparation")
        report(existing, f"{step} failed. [View run]({link}).", previous)
        return  # The build job remains red.
    target = sha(os.environ["SHA"])
    prepared = f"Prepared WA-JS `{target}`. [View run]("
    if os.environ.get("PROPOSED"):
        if previous != os.environ["PROPOSED"]:
            raise RuntimeError("Branch changed during the check")
        # Resume only an interrupted publication. A closed PR stays closed once marked ready.
        pattern = re.escape(prepared + runs) + r"([0-9]+)\)\."
        match = re.fullmatch(pattern, existing["body"].splitlines()[-1])
        if existing["state"] == "OPEN" and match:
            finish(existing, target, runs + match[1], previous)
        return

    files = artifact(target)
    if all(files[FILES[k]] == Path("extension", FILES[k]).read_bytes() for k in ("bundle", "changes")):
        return
    if run("git", "rev-parse", "HEAD") != os.environ["GITHUB_SHA"]:
        raise RuntimeError("Main advanced during the build")
    try:
        commit = push(files, previous, target)
    except subprocess.CalledProcessError:
        if head() == previous:
            raise
        report(existing, f"The head of `{BRANCH}` changed while preparing the update. Check the branch.", owned)
        return
    saved = report(existing, f"{prepared}{link}).", commit)
    finish(saved, target, link, commit)


if __name__ == "__main__":
    {"check": check, "publish": publish}[sys.argv[1]]()
