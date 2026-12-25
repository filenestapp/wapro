# WA-JS in WAPro

`extension/content/wapro.js` is a build of
[WA-JS](https://github.com/wppconnect-team/wa-js) (Apache License 2.0, see
`LICENSE`), **modified by WAPro**. Do not edit it by hand.

| File | Content |
| --- | --- |
| `source.json` | The WA-JS commit and version, and the checksums of the files |
| `wapro-changes.diff` | Every change WAPro makes to that commit |
| `LICENSE`, `NOTICE` | The WA-JS license and the notice of the changes, shipped with the extension |

Run these commands in `extension/`, on a task branch:

```bash
npm run update:wa-js                    # build the newest WA-JS main
npm run update:wa-js -- --ref v4.8.6    # build a tag or a full commit SHA
npm run update:wa-js -- --verify        # rebuild the recorded commit and compare, change nothing
```

An update applies the WAPro changes to the new commit, builds it, and writes the
bundle, the notices, the changes and `source.json` together. When the changes
conflict, the command stops and names a directory. Resolve the conflict there,
continue the cherry-pick, and run the command again with `--work-dir`.

To change WA-JS itself, prefer a pull request to the WA-JS project. For a change
WAPro has to keep, start from a checkout with the WA-JS commit and one commit of
WAPro changes on top, amend that commit, and pass the checkout with `--work-dir`.

`npm test` checks the files against `source.json`. It cannot test WhatsApp Web:
before merging an update, check signing in, reading chats and sending a message
to your own number in the real WhatsApp Web.
