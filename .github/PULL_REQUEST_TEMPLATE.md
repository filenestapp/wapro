## Linked Issue

Closes #<!-- ISSUE_NUMBER -->

- **Authoring Agent**: `agent:antigravity | agent:claude-code | agent:codex | agent:zcode`
- **Execution Engine**: `codex-session | codex-cli | antigravity | agy-cli | claude-cli | zcode-cli` (identify any authorized subagent and parent)
- **Dispatch / takeover**: <Issue record, contributors, recovery verification or N/A>
- **Worktree Slot**: `wapro-commercial (AGY) | wapro-slot-claude | wapro-slot-codex | wapro-slot-codex-2 | wapro-slot-codex-3 | wapro-slot-zcode`
- **Designated Reviewer**: `agent:...`

---

## Summary of Changes

- 

---

## Scope & Contract Compliance

- [ ] All modified files are strictly inside the Issue's **Allowed Directories (Scope)**
- [ ] No unapproved changes were made to `docs/COMMERCIAL_CONTRACT.md`
- [ ] No hardcoded secrets, private IPs, mock save stubs, or legacy `WA Plus` / `WA+` branding introduced

---

## Verification Results (Exact Commands & Output)

```bash
# Paste exact commands run and pass/fail summary here
```

---

## Reviewer Agent Sign-Off Checklist

- [ ] Scope verified (`git diff --stat` matches Issue Allowed Directories)
- [ ] Contract verified against `docs/COMMERCIAL_CONTRACT.md`
- [ ] Tests and production build verified
- [ ] docs-only: no product build affected (document validation above)
- [ ] Tooling only: affected script checks verified above
- [ ] GitHub Actions CI checks are green on this PR
- [ ] CI waived by owner: <link> (CI only)
- [ ] Security & code hygiene verified (`APPROVE` / `REQUEST_CHANGES`)
- [ ] Formal PR review comment posted by the designated independent reviewer with agent, engine, current head SHA, four results and verdict
- [ ] Latest formal review on this head is APPROVE (link) and the reviewer contributed no code
