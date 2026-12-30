# Build backend

Voice runs through **desktop recording → local WAV conversion → Rust authentication → Cloudflare Worker → OpenAI**. It needs no separate transcription server. Secret files (`.dev.vars`, `.env`, `.secrets.*.json`) stay gitignored; never commit them.

Build uses its existing webview audio APIs on macOS, Windows and Linux to decode and resample recordings locally. It uploads canonical mono 16 kHz, 16-bit PCM WAV. There is no external codec executable, native audio package, or temporary audio file. The Worker validates the complete WAV header and payload and measures duration from actual sample bytes, never a client-supplied duration.

Usage analytics and crash reports run through **Rust → Cloudflare Worker → OML**. All routes run entirely in the Worker. No origin URL, gateway secret or separate server is needed.

## Local development

Use Node 24.12+.

```sh
cd backend
npm ci
cp .dev.vars.example .dev.vars
# Configure AUTH_SIGNING_KEY (32 random bytes as hex) and OPENAI_API_KEY here.
npm run worker:dev
```

Build's root `.env` uses `BUILD_BACKEND_URL=http://127.0.0.1:8788`. The local Worker needs no OML secret. `NODE_ENV` is configured in `wrangler.jsonc`: `development` locally and `production` in the production environment. It is ordinary configuration, not a secret.

Worker secrets live in `.dev.vars` locally. `VOICE_ENABLED=1` in `wrangler.jsonc` enables voice; set it to `0` to explicitly disable it. There are no dollar-cap environment variables. Spending controls are managed in the provider account.

## Authentication and limits

- Rust generates an installation-specific Ed25519 key with AWS-LC and persists it using `keyring`: macOS Keychain, Windows Credential Manager, or Linux Secret Service. It never falls back to plaintext storage or sends private keys to the server or frontend.
- Usage analytics and crash reports use a second, unrelated key in an owner-only file, so installations without a working credential store can report. They ask for a token with `{"scope":"reports"}`, which allows `telemetry:write diagnostics:write` but never voice. Such keys are free to create: treat reports as untrusted.
- A challenge also returns the server's `time`, so a computer with a wrong clock can still sign valid proofs.
- A signed 60-second challenge and an Ed25519 DPoP proof obtain a five-minute access token. Rust renews it automatically, in memory, with the same installation key. Without a requested scope, tokens have `voice:transcribe telemetry:write` scopes and a key-thumbprint binding.
- `jose` verifies signatures, algorithms, timestamps, issuer, audience and scopes. Request proofs bind the method, URL, token, content type, body hash and voice request ID. This is account-free installation authentication, not an OAuth login flow or trusted-device attestation.
- An explicit 401 permits one token renewal/retry. Voice never automatically retries network failures, 429, 5xx or ambiguous paid responses.
- Native Cloudflare Rate Limiting bindings throttle requests: authentication 120/minute/IP, registration challenges 20/minute/IP, token renewal 6/minute/installation, telemetry 12/minute/installation, voice 12/minute/installation, and crash reports 6/minute/installation, 6/minute/IP and 60/minute for all installations together. The IP key is a rotating daily HMAC of the IPv4 address or the IPv6 /64 network, because one connection can use every address in its /64. Raw IPs are not stored.
- These native bindings are approximate and local to each Cloudflare location. Strict quotas and replay state use the existing `global-v1` Durable Object with native key-value storage and atomic transactions. There is no standalone Workers KV, custom request-rate counter or installation registry/cap.
- Both log routes also have strict maximums per UTC day, defined as `DAILY_LOGS` in `worker/protocol.ts`:

  | Logs per day | Installation | IP | Everybody |
  | --- | --- | --- | --- |
  | Usage analytics | 300 | 5,000 | 100,000 |
  | Crash reports | 100 | 500 | 20,000 |

  Anyone can create installation keys, so only the last column protects the allowance of the OML account. Once it is reached, the route answers 429 until 00:00 UTC and nothing goes to OML; the desktop keeps its data and tries again. Versions up to 0.1.2 send usage every five minutes of use, later ones about twice a day. Raise the total before the number of daily users needs it.
- Each installation gets **200 minutes per UTC day** and **600 minutes per UTC week**, resetting Monday at 00:00 UTC. Both quotas must pass before OpenAI is called. Seconds are rounded up; recordings are limited to 301 seconds (five minutes plus encoder padding) and 10 MiB.
- Invalid audio costs no allowance. Admitted failures/timeouts are not refunded because provider billing outcomes may be ambiguous. Voice IDs, proofs and admission tickets are one-use, including across restarts. There is no public admission-consumption endpoint.
- Entries use `{ value, expires }`. Reads enforce expiry; a Durable Object alarm cleans expired entries in bounded 128-record pages. No application SQL tables or queries are used. Keep the object name/namespace stable when deploying.

Anonymous installations remain untrusted: resetting credentials can create a new installation allowance. Provider-side billing controls are managed separately by the operator.

## Production

Worker: `oneminute-build-gateway`, public origin **https://api.oneminute.build**.

Encrypted Worker secrets `AUTH_SIGNING_KEY`, `OPENAI_API_KEY`, and `ONE_MINUTE_LOGS_API_KEY` are provisioned. The private local production-secret file is `.secrets.production.json` (mode 600, gitignored). Development secrets are separate. Provider/signing keys must never enter the public repository or desktop binary.

```sh
npx wrangler deploy --env production
```

Configuration values in `env.production.vars` override dashboard variables during deployment. Existing Cloudflare secrets are retained; use `wrangler secret put NAME --env production` for individual changes. Secret values must not appear in command arguments or Wrangler `vars`.

For desktop releases, export `BUILD_BACKEND_URL=https://api.oneminute.build` before the Tauri build. Only this public URL is compiled into the desktop; release traffic requires HTTPS.

Voice calls OpenAI directly from the Worker using `gpt-transcribe`. Redirects are rejected, provider response size is bounded, and audio/transcripts/authorization headers/provider diagnostics are never logged.

Telemetry sends the same minimal event directly to OML using the installed SDK's ingestion format. `NODE_ENV=production` labels deployed events. Cloudflare manages the API domain's DNS and TLS; the website records are unchanged. Neither route uses an origin server.

## Telemetry privacy

Only the production Worker forwards reports. Other environments acknowledge valid reports with HTTP 202 and `accepted: 0` so clients discard them without retrying. The same applies to diagnostic batches containing known E2E markers, including the test launch panic. These reports never consume daily log quotas.

The Worker accepts `installationId`, `firstLaunchDate`, `date`, and cumulative `activeSeconds`. New clients also report `os` (`windows`, `macos` or `linux`) and `buildVersion` (the app's X.Y.Z release). Older reports can omit both. The Worker forwards these fields as attributes on one `build.daily_usage` event per accepted report. There is no additional telemetry database, buffer or queue. Automatic request logging is off. Only unexpected failures of the Worker itself are logged, with the route and the type of error. Cloudflare attaches its own metadata of that request. Audio, transcripts, credentials, code and filenames are never telemetry fields. The desktop analytics opt-out cancels collection and pending uploads.

For production usage, HTTP 202 is returned after OML accepts the HTTP request. OML manages persistence. Upstream failures return an error, allowing the desktop to retry a later cumulative report. Take the maximum cumulative value per installation/date rather than summing reports. Security key identities are not added to OML events. Anonymous analytics is not authoritative.

## Crash reports

`POST /v1/diagnostics` accepts up to 20 events in 32 KB. `worker/diagnostics.ts` lists every allowed field and value; anything else is refused with 400, including texts that look like a path, an address or a long number. Each event becomes one OML log of the service `build-desktop`:

| Event name | Level |
| --- | --- |
| `system.startup.failed` | error |
| `system.session.failed` | error, or warn for `unexpected_exit` |
| `system.webview.failed` | error |
| `system.interface.failed` | error |
| `system.update.failed` | error |

`error.type` names the cause, and `code.location`, `error.code` and `error.message` explain it if known. The resource has `service.version`, `os.type`, `os.version` and `host.arch`. `timestamp` is the arrival, because a report can wait for days; `build.occurred_at` is the time on the computer. `build.installation` is a hash of the key's thumbprint, to count affected installations. It has no connection to the installation ID of usage analytics.

For forwarded reports, HTTP 202 means that OML accepted the batch, and 503 that the desktop should keep it for the time in `Retry-After`: five minutes, or six hours when OML refuses more logs because the plan's allowance is used up. A copied request is refused, because its proof works once. If the desktop sends a report again because it got no answer, both logs have the same `build.event_id`.

## Checks

```sh
npm run worker:check
npm run worker:test
npm run worker:build
```

`worker:build` bundles the Worker without deploying it.

References: [Web Audio decoding](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData), [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [DPoP](https://www.rfc-editor.org/rfc/rfc9449.html), [Cloudflare rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
