# WA Pro Desktop

The Electron desktop shell embeds WhatsApp Web in a persistent Chromium session
and loads a desktop-compatible build of the existing WA Pro extension.

## Requirements

- Node.js 20 or newer
- Extension dependencies installed in `../extension`
- macOS, Windows, or Linux

## Development and production channels

The desktop project has two isolated build channels:

| Channel | App name | App ID | Extension build | Updates | Data partition |
| --- | --- | --- | --- | --- | --- |
| Development | WA Pro Dev | `ai.wapro.desktop.dev` | Development, source maps, development WPP | Disabled | `persist:wa-pro-development` |
| Production | WA Pro | `ai.wapro.desktop` | Minified production extension | Enabled when configured | `persist:wa-pro` |

Run the development app:

```bash
cd desktop
npm install
npm run dev
```

Run the production app locally:

```bash
npm run dev:prod
```

The development extension keeps its existing unminified build and source maps.
The desktop shell does not pass `debug=1` by default.

### Google sign-in for packaged WA Pro Dev

Use Node.js 20.12 or newer for local env file parsing. Set
`GOOGLE_OAUTH_DESKTOP_CLIENT_ID` in the repository's ignored `server/.env.local`
to the public Google OAuth **Desktop app** client ID used by the local server.
Keep the matching client secret on the server. Do not source the full server
environment into a build or copy it into a client distribution.

Dev packaging checks the following sources in order:

1. `WA_PRO_GOOGLE_DESKTOP_CLIENT_ID` in the build environment.
2. `GOOGLE_OAUTH_DESKTOP_CLIENT_ID` in the build environment.
3. `server/.env.local` in the current checkout.
4. The same file in the primary checkout of a linked Git worktree when the local key is absent.

For an exported source snapshot, supply only the public ID through the first
environment variable or a minimal `server/.env.local` under the snapshot root.
Run `npm run pack:dev` from `desktop/` to rebuild without launching the app.
`npm run restart:dev:mac` uses the same packaging path and also relaunches it.

The Dev build stores the validated ID in `wapro.googleDesktopClientId` inside
the packaged `package.json`. Finder launches use that value. A valid runtime
`WA_PRO_GOOGLE_DESKTOP_CLIENT_ID` still overrides it, including for the
unpackaged `npm run dev` command. Rebuild after changing the local ID.
With a missing or malformed ID, the default Dev build warns without printing
the value and Google sign-in returns `not_configured`. Other sign-in methods
remain available. Production packaging does not use this Dev hook.

## Developer Tools and debug mode

- WhatsApp DevTools on macOS: `Command+Option+I`
- WhatsApp DevTools on Windows/Linux: `Ctrl+Shift+I`
- Panel DevTools on macOS: `Command+Option+Shift+I`
- Panel DevTools on Windows/Linux: `Ctrl+Alt+Shift+I`
- Application menu: `View > Toggle Developer Tools`
- Application menu: `View > Toggle WA Pro Panel Developer Tools`
- Application menu: `View > Enable WA Pro Debug Logging`

The debug logging checkbox is persisted independently for WA Pro Dev and WA Pro.
Changing it reloads both renderers. When enabled, the shell passes `debug=1` to
both WhatsApp Web and the isolated Panel.

Start both renderers with a temporary debug override and automatically open
their DevTools:

```bash
npm run dev:debug
```

Debug mode can also be enabled explicitly:

```bash
npm start -- --channel=development --wa-pro-debug=1 --devtools
WA_PRO_DEBUG=1 npm start
WA_PRO_DESKTOP_URL='https://web.whatsapp.com/?debug=1' npm start
```

The WhatsApp page and WA Pro Panel use separate renderer processes, so each has
its own DevTools window. Panel debug messages are visible in Panel DevTools.

To collect the Panel URL, DOM state, viewport, computed visibility, and body
text:

```bash
npm start -- --wa-pro-debug=1 --devtools --diagnose-panel
```

The same inspection is available from
`View > Log WA Pro Panel Diagnostics`.

## Verify

```bash
npm test
npm run smoke:dev
npm run smoke:prod
```

The smoke tests load the selected extension build, confirm WhatsApp content and
WPP injection, exercise the native screenshot bridge, and verify the isolated
Panel runtime.

## Package

Create unpacked applications:

```bash
npm run pack:dev
npm run pack:prod
```

Rebuild, locally sign, and restart the development application for the current
Mac architecture:

```bash
npm run restart:dev:mac
```

Outputs:

- `release/dev/*/WA Pro Dev.app` on macOS development builds
- `release/prod/*/WA Pro.app` on macOS production builds

Create installers for the current platform and CPU architecture:

```bash
npm run dist:dev
npm run dist:prod
```

Create the complete macOS matrix:

```bash
npm run pack:dev:mac
npm run pack:prod:mac
npm run dist:dev:mac
npm run dist:prod:mac
```

These commands build Intel `x64`, Apple Silicon `arm64`, and Universal
applications. Distributable builds contain a DMG and ZIP for every
architecture.

Create only one macOS Universal build, compatible with both Intel and Apple
Silicon Macs:

```bash
npm run dist:mac:universal
```

The command uses the production configuration. Use
`npm run dist:dev:mac:universal` when a development build is specifically
needed.

Build and notarize only the macOS Universal production release:

    npm run release:mac:universal

Publish that Universal-only release to R2:

    npm run release:mac:universal:publish

Create only one Windows installer:

```bash
npm run dist:win:unified
```

This command creates an x64 installer without an architecture suffix. x64 is
the broadly compatible Windows target, including Windows on ARM systems that
support x64 emulation. Use `npm run dist:dev:win:unified` when a development
build is specifically needed.

Create the complete Windows matrix:

```bash
npm run pack:dev:win
npm run pack:prod:win
npm run dist:dev:win
npm run dist:prod:win
```

These commands build x64, ARM64, and legacy ia32 applications. The NSIS
distribution produces one installer per architecture and a combined installer.
Electron 43 is the final Electron series that supports Windows ia32, so ia32
should be treated as a legacy compatibility artifact.

An individual target can also be built directly:

```bash
node scripts/build-app.mjs production dist mac universal
node scripts/build-app.mjs production dist windows x64
node scripts/build-app.mjs development dir windows arm64
```

The accepted architectures are:

| Platform | Architectures |
| --- | --- |
| macOS | `x64`, `arm64`, `universal`, `all` |
| Windows | `x64`, `arm64`, `ia32`, `all` |
| Linux | `x64`, `arm64`, `all` |

Both applications use icons generated from `extension/assets/icon.svg`.
Unpacked macOS builds receive a local ad-hoc signature for local testing.

## Microsoft Store package

The Microsoft Store build is a production AppX package that contains the
production extension. Microsoft Store signs the package after certification
and manages installation and automatic updates. The Store build therefore
does not use the R2/electron-updater feed. Direct EXE downloads continue to use
the existing R2 update flow.

The checked-in [`store-identity.json`](./store-identity.json) contains the
public manifest identity assigned to the `WA Pro Desktop` Partner Center
product:

```text
Store ID: 9NZ0MRBL19KD
Package/Identity/Name: tensorshift.WAProDesktop
Package/Identity/Publisher: CN=9E6BBB71-8716-41E8-B40F-8E390E741BDB
Package/Properties/PublisherDisplayName: tensorshift
```

`WA_PRO_STORE_APPLICATION_ID` is optional and defaults to `WAPro`. Validate the
identity before building:

```bash
npm run validate:store
```

Build x64, ARM64, and legacy x86 packages:

```bash
npm run dist:store:win
```

Run Store package builds on Windows. On macOS, use the GitHub Actions workflow
below because creating the final AppX container requires Microsoft Windows
packaging tools.

Build only x64:

```bash
npm run dist:store:win:x64
```

The output is written to `release/store` and uses names such as
`WA Pro-1.0.90-win-store-x64.appx`. Local packages are intentionally unsigned
and are intended for Partner Center submission. They are not trusted for
public sideloading until Microsoft Store has certified and signed them.

The identity fields can be overridden with the corresponding
`WA_PRO_STORE_*` environment variables when testing a different Partner Center
product.

The manually triggered
[`Microsoft Store AppX build`](../.github/workflows/desktop-store-build.yml)
workflow uses the checked-in public identity and produces all three Windows
architectures without a paid Windows code signing certificate.

The application identity GUID visible in the Partner Center overview is not a
package identity or a signing certificate. Do not use it for any of the values
above.

## macOS distribution signing

A public macOS release distributed outside the Mac App Store requires a
`Developer ID Application` certificate. Create it from an active Apple
Developer Program account:

1. Open Keychain Access and select
   `Certificate Assistant > Request a Certificate from a Certificate Authority`.
2. Save the certificate signing request to disk.
3. Open Apple Developer
   `Certificates, Identifiers & Profiles > Certificates`, add a certificate,
   and select `Developer ID > Developer ID Application`.
4. Upload the certificate request, download the `.cer`, and double-click it to
   install it in the login keychain.
5. In Keychain Access, open `My Certificates`, expand the new certificate, and
   confirm that its private key is present.
6. Export the certificate and private key together as a password-protected
   `.p12` file for CI.

Verify the local identity:

```bash
security find-identity -v -p codesigning
```

The output must contain `Developer ID Application`. Configure local or CI
release builds without committing the certificate:

```bash
export CSC_LINK='/absolute/path/to/developer-id-application.p12'
export CSC_KEY_PASSWORD='replace-with-p12-password'
xcrun notarytool store-credentials "wa-pro-notarization" \
  --apple-id "developer@example.com" \
  --team-id "replace-with-team-id" \
  --keychain "$HOME/Library/Keychains/login.keychain-db"
export APPLE_KEYCHAIN_PROFILE='wa-pro-notarization'
export APPLE_KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"
npm run dist:update:mac
```

`notarytool store-credentials` securely prompts for an app-specific password,
validates it with Apple, and stores it in the macOS login Keychain. Keep both
`APPLE_KEYCHAIN_PROFILE` and the explicit `APPLE_KEYCHAIN` path configured so
multi-architecture builds use the same persistent credential for every
notarization submission. CI can instead configure `APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`, or use an App Store Connect
API key. Production macOS update builds fail when no complete notarization
credential set is available, preventing an unnotarized release from being
uploaded silently.

`Developer ID Installer` is not needed for the current DMG/ZIP targets; it is
used for signed `.pkg` installers.

The repository includes
[`Desktop build matrix`](../.github/workflows/desktop-build.yml), a manually
triggered GitHub Actions workflow that builds macOS on a macOS runner and
Windows on a Windows runner. Enable `publish_updates` to sign a production
matrix and upload it through the backend to R2. Configure these repository
variables:

```text
WA_PRO_UPDATE_URL
WA_PRO_UPDATE_API_URL
```

Configure these repository secrets for publishing:

```text
WA_PRO_UPDATE_API_KEY
MAC_CSC_LINK
MAC_CSC_KEY_PASSWORD
WIN_CSC_LINK
WIN_CSC_KEY_PASSWORD
APPLE_ID
APPLE_APP_SPECIFIC_PASSWORD
APPLE_TEAM_ID
```

## Production automatic updates

The production app checks for updates after startup and every six hours. A
manual check is available from `WA Pro > Check for Updates…` on macOS. Updates
download in the background. Every newly detected production version displays
an important update dialog. When the download is ready, the app presents a
restart-first warning; choosing the reminder option displays the warning again
after ten minutes.

The desktop app and the bundled extension have the same version. Builds never
change it. Before a release, set the next version in a pull request with
`npm --prefix ../extension run release:version -- patch` (or `minor`, `major`,
or an exact version), and build the release from the merged commit. The updater
offers a release only when its version is newer than the installed one, so
publishing stops when the version is not newer than the published one.
The update feed is served by the backend, while installers and block maps are
stored in Cloudflare R2. Configure the production feed, authenticated publishing
API, and an API key with `desktop_updates:prepare` and
`desktop_updates:publish` permissions:

```bash
export WA_PRO_UPDATE_URL='https://api.example.com/api/desktop-updates/stable/'
export WA_PRO_UPDATE_API_URL='https://api.example.com/admin/desktop-updates'
export WA_PRO_UPDATE_API_KEY='replace-with-a-release-api-key'
npm run dist:update
```

This command:

1. Builds the production extension.
2. Verifies that the desktop version matches it.
3. Builds the DMG and ZIP.
4. Generates the electron-updater metadata.
5. Requests temporary upload URLs from the backend.
6. Uploads installers and block maps directly to R2 with MD5 validation.
7. Publishes the immutable release manifest and latest update metadata.

`WA_PRO_UPDATE_CHANNEL` can be set to `stable` or `beta`; it defaults to
`stable`. `WA_PRO_RELEASE_NOTES` is optional. Use `npm run dist:update:build`
to build and validate locally without uploading, or `npm run publish:update`
to upload an already-built release.

### Unified release command

Use the `release` command for the normal versioned desktop release workflow.
It builds all supported architectures for the selected platform by default. It
does not upload anything unless `--publish` is explicitly provided.

```bash
cd desktop

# Build and publish a new macOS version, including R2 artifacts and update metadata.
npm run release -- --platform=mac --publish --notes="Bug fixes and stability improvements"

# Publish Windows under the same version, from the same commit.
npm run release -- --platform=windows --publish

# Build a development installer without publishing an update.
npm run release -- --channel=development --platform=mac
```

The command reads the same `WA_PRO_UPDATE_URL`, `WA_PRO_UPDATE_API_URL`,
`WA_PRO_UPDATE_API_KEY`, signing, and notarization environment variables as
the existing update commands. On a release machine, copy
`.env.release.example` to the ignored `.env.release` file and set the publishing
API key there. The unified command loads that file automatically; explicitly
exported environment variables still take precedence for CI. Use
`--env-file=PATH` to select a different local file. Use
`npm run release -- --help` for all options.
For a coordinated multi-platform production release, run every native platform
job from the same commit so every installer and update feed has the same
version. On a macOS release machine, the same flow is available as one command:

```bash
npm run release:all -- --notes="Bug fixes"
```

It builds and publishes a notarized macOS release first, then builds and
publishes the matching Windows version.

For local QA of a macOS production artifact where Apple credentials are not
available, use:

```bash
npm run release:mac:unsigned
```

This command skips macOS signing and notarization and cannot upload artifacts to R2. The generated files are suitable
only for local testing because Gatekeeper will not treat them as a trusted
distribution.

Build and publish the complete architecture set for one operating system:

```bash
npm run dist:update:mac
npm run dist:update:win
```

Run the macOS command on macOS and the Windows command on Windows for signed
production releases. Both commands increment from the same source version when
run as separate jobs in the build matrix, producing the same app version for
both platforms.

Windows update builds require `WIN_CSC_LINK` by default. If an existing
unsigned distribution must be repaired before a certificate is available, an
unsigned update build must be explicitly approved:

```bash
export WA_PRO_UPDATE_URL='https://api.example.com/api/desktop-updates/stable/'
export WA_PRO_ALLOW_UNSIGNED_WINDOWS_UPDATE=1
node scripts/build-app.mjs production update windows all
```

This still embeds `app-update.yml` and generates `latest.yml`, but it does not
establish publisher trust. Windows SmartScreen may warn or block the installer.
Do not use an ordinary `dist` build for R2 automatic updates because it does
not contain the packaged update feed configuration.

macOS automatic updates require a Developer ID signed application. Public
distribution also requires notarization. Configure the normal electron-builder
signing credentials before running `dist:update`; local ad-hoc signatures are
only suitable for `pack:dev` and `pack:prod`.

For feed testing, a packaged production build can override its feed at runtime:

```bash
WA_PRO_UPDATE_URL='https://api.example.com/api/desktop-updates/stable/' \
  ./release/prod/mac-arm64/WA\ Pro.app/Contents/MacOS/WA\ Pro
```

Backend and R2 setup is documented in
[`server/DESKTOP_UPDATES.md`](../server/DESKTOP_UPDATES.md).

## Desktop compatibility layer

Electron supports only a subset of Chrome extension behavior. The desktop
extension omits the Manifest V3 background service worker, browser action, and
popup. The Panel is rendered in an isolated `WebContentsView` and communicates
through a validated IPC bridge.

Remote content runs with Node integration disabled, context isolation enabled,
web security enabled, and Chromium renderer sandboxing enabled.
