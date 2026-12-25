# Desktop Automatic Updates

The backend publishes WA Pro desktop releases to Cloudflare R2 and exposes the
public feed consumed by `electron-updater`.

## Architecture

Release artifacts use immutable R2 object keys:

```text
desktop-updates/{channel}/releases/{version}/{platform}/{filename}
```

The backend creates short-lived presigned PUT URLs so the release process sends
large installers directly to R2. Publishing succeeds only after the backend
verifies each uploaded object's size and MD5 digest. The backend then writes:

```text
desktop-updates/{channel}/releases/{version}/{platform}/release.json
desktop-updates/{channel}/latest-{platform}.json
desktop-updates/{channel}/index-{platform}.json
desktop-updates/{channel}/latest-mac.yml
desktop-updates/{channel}/latest.yml
desktop-updates/{channel}/latest-linux.yml
```

Every successful publish regenerates the platform index with only the newest
three releases. The same JSON is stored in Redis without an expiry and replaced
on the next publish. If Redis is unavailable, the API reads the generated R2
index; existing installations without an index generate it once from immutable
release manifests.

The API serves metadata with short HTTP cache lifetimes. Artifact requests
receive a temporary redirect to either `S3_PUBLIC_URL` or a presigned R2
download URL. Older immutable release files remain in R2, but are omitted from
the download index.

## Server configuration

Configure the existing S3-compatible storage settings for R2:

```dotenv
S3_ACCESS_KEY_ID=replace-with-r2-access-key-id
S3_SECRET_ACCESS_KEY=replace-with-r2-secret-access-key
S3_REGION=auto
S3_ENDPOINT=https://replace-with-account-id.r2.cloudflarestorage.com
S3_BUCKET_NAME=wa-plus-media
S3_PUBLIC_URL=https://downloads.example.com

DESKTOP_UPDATE_R2_PREFIX=desktop-updates
DESKTOP_UPDATE_UPLOAD_URL_EXPIRY=1h
DESKTOP_UPDATE_DOWNLOAD_URL_EXPIRY=1h
```

`S3_PUBLIC_URL` is optional. When it is empty, the backend creates presigned GET
or HEAD URLs for private R2 objects. For production public downloads, configure
an R2 custom domain as `S3_PUBLIC_URL`.

Create a dedicated admin API key and grant only:

```text
desktop_updates:prepare
desktop_updates:publish
```

Pass that key through `X-Admin-API-Key`. Do not expose it to the desktop app or
store it in the repository.

## Publishing API

### Prepare a release

```http
POST /admin/desktop-updates/releases
X-Admin-API-Key: <release-api-key>
Content-Type: application/json
```

The request contains one platform-specific release:

```json
{
  "channel": "stable",
  "version": "1.2.3",
  "platform": "mac",
  "releaseDate": "2026-07-28T08:00:00Z",
  "primaryArtifact": "WA Pro-1.2.3-mac-arm64.zip",
  "releaseNotes": "Optional release notes",
  "artifacts": [
    {
      "name": "WA Pro-1.2.3-mac-arm64.zip",
      "size": 123456,
      "sha512": "<base64-sha512>",
      "md5": "<base64-md5>",
      "contentType": "application/zip",
      "includeInMetadata": true
    }
  ]
}
```

The response contains normalized release data and one presigned R2 PUT request
per artifact. Upload each file with the returned URL and headers.

### Publish a release

```http
POST /admin/desktop-updates/releases/1.2.3/publish
X-Admin-API-Key: <release-api-key>
Content-Type: application/json
```

Send the normalized `release` object returned by the prepare request. The
backend verifies all R2 objects before advancing the latest metadata.

Supported channels are `stable` and `beta`. Supported platforms are `mac`,
`windows`, and `linux`.

## Public API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/desktop-updates/{channel}/latest?platform=mac` | Latest release JSON |
| `GET /api/desktop-updates/{channel}/releases?platform=mac&limit=3` | Latest three published releases for a download page |
| `GET /api/desktop-updates/{channel}/latest-mac.yml` | macOS updater metadata |
| `GET /api/desktop-updates/{channel}/latest.yml` | Windows updater metadata |
| `GET /api/desktop-updates/{channel}/latest-linux.yml` | Linux updater metadata |
| `GET /api/desktop-updates/{channel}/releases/{version}/{platform}/{filename}` | Artifact download redirect |
| `HEAD /api/desktop-updates/{channel}/releases/{version}/{platform}/{filename}` | Artifact metadata redirect |

The production desktop feed URL should include its trailing slash:

```text
https://api.example.com/api/desktop-updates/stable/
```

## One-command desktop release

From `desktop/`:

```bash
export WA_PRO_UPDATE_URL='https://api.example.com/api/desktop-updates/stable/'
export WA_PRO_UPDATE_API_URL='https://api.example.com/admin/desktop-updates'
export WA_PRO_UPDATE_API_KEY='replace-with-a-release-api-key'
npm run dist:update
```

The command builds the signed production application, uploads the generated
artifacts directly to R2, and publishes the new feed metadata. The bundled
extension and the desktop app have the same version, so an extension-only change
is delivered as a desktop application update. Set the next version first, in a
pull request, with `npm --prefix ../extension run release:version -- patch`.
The command stops when the version is not newer than the published one.

For complete architecture matrices, run the platform-specific commands on their
native build hosts:

```bash
npm run dist:update:mac
npm run dist:update:win
```

The macOS release contains x64, arm64, and Universal artifacts. The Windows
release contains x64, ARM64, ia32, and combined NSIS installers. The publisher
reads every artifact from electron-builder metadata and uploads the complete
platform release before the latest feed is advanced.
