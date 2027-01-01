# Kiwi link preview endpoint

A Cloudflare Worker that reads the title and the Open Graph and Twitter Card tags of a web page and
returns them as JSON. It implements the endpoint used by Kiwi IRC's `linkPreview.endpoint` setting.
Browsers can't do this themselves because CORS stops them from reading most other sites.

## Response

    GET /preview?url=<encoded URL>

```json
{
    "url": "https://www.example.com/post",
    "title": "Page title",
    "meta": { "og:title": "...", "twitter:card": "...", "description": "..." }
}
```

- `url` is the final URL, after redirects. Image URLs may be relative to it.
- All values are plain text with HTML entities decoded. They come from untrusted pages, so escape
  them before use.
- Keys are lowercase. If a tag is repeated, the first one with a value is returned.
- A page with no metadata is a success with an empty `title` and `meta`.
- Only the tags listed in `src/metadata.js` are returned, never the page itself.

Failures have an HTTP error status and a body of `{"error": "..."}`:

| Status | Meaning |
| --- | --- |
| 400 | The URL is invalid or is not allowed |
| 403 | The request came from an origin that is not listed in `ALLOWED_ORIGINS` |
| 415 | The page is not HTML |
| 429 | This client has made too many requests |
| 502 | The page returned an error, redirected too often or could not be reached |
| 504 | The page took more than 8 seconds |

## Local use

Needs Node.js 22 or later.

```bash
npm install
```

```bash
npm test
```

```bash
npm run dev
```

The endpoint is then at http://localhost:8787/preview. Put this in Kiwi's
`static/config.local.json` and run `yarn run dev` there:

```json
"linkPreview": { "endpoint": "http://localhost:8787/preview" }
```

`npm run mock` starts a stand-in at http://localhost:8788/preview that gives canned responses. Use
it to see how Kiwi handles each case. The last part of the URL's path picks the response: `full`,
`twitter-only`, `title-only`, `empty`, `malicious`, `wrong-types`, `broken-image`, `bad-json`, `slow`
or `error-500`, as in `https://example.com/slow`.

## Deployment

1. Check that `namespace_id` in `wrangler.jsonc` is not used by another Worker in your account.
2. Deploy:

   ```bash
   npx wrangler deploy
   ```

3. Set the endpoint in Kiwi's `static/config.json`:

   ```json
   "linkPreview": { "endpoint": "https://kiwi-link-preview.<your subdomain>.workers.dev/preview" }
   ```

If your site has a Content-Security-Policy, `connect-src` must allow the endpoint and `img-src` must
allow images from any site.

### Restricting it to your site

Any website may use the endpoint by default. List the origins that may use it in `ALLOWED_ORIGINS`,
separated by spaces:

```json
"vars": { "ALLOWED_ORIGINS": "https://irc.example.com https://chat.example.com" }
```

This stops other websites, not other programs, which can send any `Origin` or none. The rate limit
is what protects you from those.

### Same origin as Kiwi

If Kiwi's domain is on Cloudflare, the Worker can take over one path of it. Browsers then need no
CORS header at all. Add a route to `wrangler.jsonc`:

```json
"routes": [{ "pattern": "irc.example.com/preview*", "zone_name": "example.com" }],
"workers_dev": false
```

The `*` is needed for the route to match URLs with a query string. Then set the endpoint to a path:

```json
"linkPreview": { "endpoint": "/preview" }
```

A Worker can also serve Kiwi's files itself, as `test-deploy/` does.

## Limits

- Fetches: http and https only, no credentials, 5 redirects, 8 seconds in all, and 1 MiB of HTML
  after decompression. Reading stops at the end of the page's head.
- Every URL, including each redirect, is refused if its host is an IP address, `localhost`, a name
  with no dot, or under `.local`, `.internal`, `.localhost` or `.home.arpa`. Cloudflare itself
  refuses hostnames that resolve to private addresses, but `wrangler dev` may not.
- Images at those hosts are left out, so readers' browsers are not sent to private addresses.
- Cloudflare caches successes for a day and failures for 5 minutes, and sends one request to the
  Worker when many people ask for the same page at once.
- 120 requests a minute per client, counted separately in each Cloudflare location and approximate.
  A client is an IPv4 address or an IPv6 /64, so people sharing an address share the limit. Raise it
  in `wrangler.jsonc` if needed.
- Cloudflare's free plan allows 100,000 requests a day for the whole account, and 10 ms of CPU time
  for each.
- Some sites refuse requests from data centres, or send them a login or generic page. Reddit and, at
  times, YouTube do this. Kiwi then shows no card or a generic one.

## Privacy

The endpoint sees the URL of every link that is previewed, including links in private messages. It
does not log them, and Workers Logs are turned off in `wrangler.jsonc`. URLs and their metadata are
held in Cloudflare's cache until they expire.

The sites being previewed see a request from Cloudflare, with nothing about the reader. Images are
different: readers' browsers load those directly, which shows their IP address to the image's host.

## Test deployment

`test-deploy/` puts a built copy of Kiwi and the endpoint in one Worker named `kiwi-preview-test`,
with a page showing the cards in each layout without an IRC connection.

```bash
node test-deploy/build.js /path/to/kiwiirc/dist test-deploy/public
```

```bash
npx wrangler deploy -c test-deploy/wrangler.jsonc
```

The output folder must not exist yet. This needs a Kiwi build with the `linkPreview.endpoint` setting,
which was in the fork's `master` up to commit `f37c7f3`. Later versions make previews in the browser
instead. To test those, build with `--static` and deploy to Cloudflare Pages, with no Worker:

```bash
node test-deploy/build.js /path/to/kiwiirc/dist /path/to/site --static
```

```bash
npx wrangler pages deploy /path/to/site --project-name kiwiirctest --branch main
```

Open `/cards` for the sample page, or `/` for the normal client, which connects to the public test
network at testnet.ergo.chat. To remove it:

```bash
npx wrangler delete -c test-deploy/wrangler.jsonc
```
