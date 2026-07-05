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

## About this fork

This fork exists to bring push notifications to a community-built **HMS flavor**
of the [Home Assistant Companion Android app](https://github.com/home-assistant/android)
targeting Huawei devices that ship without Google Play Services. The official
app relies on Firebase Cloud Messaging and Home Assistant's hosted push proxy,
neither of which work on HMS-only devices, so this relay replaces the FCM leg
with the Huawei HMS Push Kit REST API while keeping the payload contract of the
upstream proxy intact — Home Assistant Core doesn't need to know the difference.

The entire conversion (the HMS Push Kit client, OAuth token handling, handler
rewiring, tests, and this documentation) was written by **Claude Fable 5**,
Anthropic's AI model, working through Claude Code alongside the matching `hms`
flavor changes in the companion Android app fork.

If you own a Huawei device and want native push notifications with Home
Assistant, feel free to use this as a starting point — issues and improvements
are welcome.

### Status of the companion app changes

The matching `hms` flavor of the Home Assistant Companion Android app (Huawei
Location Kit, HMS Push Kit integration, AppGallery Connect setup) currently
lives in a **private fork**. With the
[AppGallery Connect SDK documentation](https://developer.huawei.com/consumer/en/doc/AppGallery-connect-Guides/agc-get-started-android-0000001058210705)
and an AI assistant, converting the push notification path from FCM to HMS is
remarkably simple — the two APIs are close enough that most of the work is
mechanical.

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
