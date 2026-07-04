# HMS Push Relay for Home Assistant Companion (Android, HMS flavor)

Self-hosted push notification relay for a fork of the Home Assistant Companion
Android app built with the `hms` flavor (Huawei devices without Google Play
Services). It is a stripped-down fork of
[home-assistant/mobile-apps-fcm-push](https://github.com/home-assistant/mobile-apps-fcm-push)
that sends **data-only messages through Huawei HMS Push Kit** instead of
Firebase Cloud Messaging.

Home Assistant Core sends the notification to this relay (the app registers the
relay URL as its `push_url`), the relay applies per-token daily rate limiting,
converts the payload with the same logic as the official FCM proxy
(`functions/android.js` is unchanged), and forwards it to the HMS Push Kit REST
API.

## Endpoints

| Route | Description |
| --- | --- |
| `POST /api/sendPush/android/v1` | Same contract as the upstream FCM proxy |
| `POST /push` | Alias of the above (short URL for the app) |
| `POST /api/checkRateLimits` | Current rate limit counters for a token |
| `GET /health` | Health check |

## Configuration (AppGallery Connect)

1. Create a project + Android app in [AppGallery Connect](https://developer.huawei.com/consumer/en/service/josp/agc/index.html) and enable **Push Kit**.
2. In **Project settings > General information** you will find:
   - **App ID** → `HUAWEI_APP_ID`
   - **Client ID** → `HUAWEI_CLIENT_ID` (usually equal to the App ID)
   - **Client secret** → `HUAWEI_CLIENT_SECRET`
3. Copy `.env.example` to `.env` and fill in the values.

The relay authenticates with Huawei OAuth 2.0 (client credentials) and caches
the access token, refreshing it about a minute before expiry.

## Deployment

```bash
cp .env.example .env   # then edit .env
docker compose up -d
curl http://localhost:8080/health
```

The service listens on port 8080, restarts automatically
(`restart: unless-stopped`), and keeps rate limit counters in memory (reset at
midnight UTC, default 500 notifications per token per day via
`MAX_NOTIFICATIONS_PER_DAY`). Counters are lost on restart — acceptable for a
single-instance personal deployment.

## Link with the Android app

The `hms` flavor of the Companion app registers this relay's URL as its push
URL when the device registers with the Home Assistant server (Gradle property
`hmsPushProxyUrl`, e.g. `http://10.14.12.1:8080/push`). The relay must be
reachable from your Home Assistant server, not from the phone.

## Development

```bash
cd functions
npm ci
npm test        # Jest
npm start       # requires HUAWEI_* env vars
```
