# WA-JS in WAPro

`extension/content/wapro.js` is a build of
[WA-JS](https://github.com/wppconnect-team/wa-js) (Apache License 2.0, see
`LICENSE`), **modified by WAPro**. Do not edit it by hand.

| File | Content |
| --- | --- |
| `source.json` | The WA-JS commit, the version in its `package.json`, and the checksums of the files. The commit can be newer than the release with that version |
| `wapro-changes.diff` | Every change WAPro makes to that commit |
| `LICENSE`, `NOTICE`, `THIRD-PARTY-LICENSES` | The WA-JS license, the notice of the changes and the licenses of the packages in the build, shipped with the extension |

Run these commands in `extension/`, on a task branch:

```bash
npm run update:wa-js                    # build the newest WA-JS main
npm run update:wa-js -- --ref v4.8.6    # build a tag or a full commit SHA
npm run update:wa-js -- --verify        # rebuild the recorded commit and compare, change nothing
```

`--verify` runs code from WA-JS and its packages. Run it in a temporary copy of
the repository with no credentials in the environment.

An update applies the WAPro changes to the new commit, builds it, and writes the
bundle, the notices, `THIRD-PARTY-LICENSES`, `LICENSE`, the changes and
`source.json` together. When the changes conflict, the command stops and names a
directory. Resolve the conflict there,
continue the cherry-pick, and run the command again with `--work-dir`.

The published files of `compressorjs` contain other packages. When an update
changes its version, check that `THIRD-PARTY-LICENSES` still lists all of them.

To change WA-JS itself, prefer a pull request to the WA-JS project. For a change
WAPro has to keep, start from a checkout with the WA-JS commit and one commit of
WAPro changes on top, amend that commit, and pass the checkout with `--work-dir`.

A reviewer of an update has to run `--verify`, because the checksums alone only
show that the files match the record. The recorded commit also has to be on the
WA-JS main branch. This prints `identical` or `ahead` when it is:

```bash
gh api "repos/wppconnect-team/wa-js/compare/$(jq -r .commit vendor/wa-js/source.json)...main" --jq .status
```

`npm test` checks the files against `source.json`. It cannot test WhatsApp Web:
before merging an update, check signing in, reading chats and sending a message
to your own number in the real WhatsApp Web.

## Daily pull request

The **WA-JS updates** workflow runs daily at 09:00 Singapore time and can be
started manually on `main`. It skips a commit already bundled or proposed, and
a rebuild that changes neither the bundle nor the WAPro patch.

A read-only job builds one WA-JS commit and tests the extension without shared
dependency caches. A separate job checks the six files, their checksums and
the commit's ancestry without running the bundle. It prepares one commit on
`automation/wa-js-update` from `main` and starts CI on that branch. It never
merges. If someone changes the branch, the workflow reports it in **Update the
bundled WA-JS** and leaves the branch alone. The same Issue links to failed
runs and provides a comparison link to open the pull request by hand when
GitHub refuses automatic creation.

If the pull request checks are waiting for approval, press **Approve workflows to run**.
Closing an update without merging skips that WA-JS commit even if the branch
is deleted. A newer commit can start a new proposal. Keep review notes outside
the marked sections of the Issue and pull request.

Review the upstream comparison and the WAPro patch. Run
`npm run update:wa-js -- --verify` and complete the real WhatsApp Web checks
above before merging.
