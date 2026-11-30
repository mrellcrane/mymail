# MyMail

A self-hosted replacement for YouMail. Your missed calls forward to a Twilio number you own, and MyMail handles them on your own server: greetings, spam blocking, transcription, notifications, and a visual voicemail app for your phone and computer.

You pay Twilio a few dollars a month for the phone number and minutes instead of paying for a subscription, and your messages live on your server.

## Features

| | |
|---|---|
| **Visual voicemail** | Inbox, Saved and Trash folders, unread badges, search across transcripts/names/numbers, playback speed, download, private notes, bulk actions. Installable on your phone's home screen. |
| **Transcription** | Twilio's built-in transcription, or OpenAI Whisper (cheaper, more accurate, any language). Re-transcribe any message. |
| **Spam & robocall blocking** | Block lists by number or prefix/area code, one-tap block from any call or message, import/export lists. Automatic spam scoring using carrier caller-ID verification (STIR/SHAKEN), carrier "Scam Likely" labels, neighbor-spoofing detection, impossible numbers, and repeat hang-up callers. Optional Nomorobo/Marchex Twilio add-ons are picked up automatically. |
| **"Ditch" spammers** | Spammers hear the three-tone "the number you have dialed is not in service" message, so autodialers drop your number. |
| **Press-a-key screening** | Optionally make unknown or hidden-number callers press a random digit before they reach voicemail. Stops nearly every robocall. |
| **Personalized greetings** | Default, per-contact, per-group, after-hours (with business hours and time zone) and away/vacation greetings. Type one (natural-sounding neural voices), upload an MP3/WAV, record in the browser, or record by phone. |
| **Smart greetings** | Contacts hear "Hi, Sam" before your greeting. Text greetings can use `{caller}` and `{owner}`. |
| **Contacts & groups** | Import from iPhone/Android (.vcf) or Google Contacts (.csv), export CSV. Contacts always get through. Each contact or group can have its own greeting, call handling (always allow, straight to voicemail, block, ditch) and auto-reply text. |
| **Auto-reply texts** | Text callers back automatically ("Sorry I missed you…"), only contacts or everyone, per-group messages, with a cooldown so nobody gets spammed. |
| **Notifications** | Email with transcript and the audio attached, free push notifications via [ntfy](https://ntfy.sh), text to your cell, browser notifications, and a JSON webhook (Home Assistant, Zapier…). Optional alerts for missed and blocked calls. |
| **Voicemail by phone** | Call your MyMail number from your cell (or press `*` during your greeting from any phone), enter your PIN, then listen, save, delete, call back, or record a new greeting. |
| **Share & forward** | Expiring share links for a voicemail, or email it (with audio) to someone. |
| **Call log** | Every call with what happened and why (answered, voicemail, missed, blocked, ditched), plus the spam reasoning. |
| **Ring-first mode (optional)** | Use the MyMail number as your public number: it rings your cell, announces the caller ("press 1 to answer"), and falls back to voicemail. Do Not Disturb toggle. |
| **Texts to your MyMail number** | Forwarded to your cell, email, and/or push. |

### What it can't copy from YouMail

- **YouMail's crowd-sourced spam database.** That comes from millions of users and is their real moat. MyMail makes up for it with the carrier signals above, your own block lists, the press-a-key check, and (optionally) the Nomorobo add-on in the Twilio Marketplace.
- **Native iOS/Android app.** MyMail is a web app you add to your home screen. Push alerts go through the free ntfy app.
- **Visual voicemail inside your phone's dialer.** That needs carrier integration nobody outside a carrier can do.

## What it costs

Rough Twilio US prices (check [twilio.com/voice/pricing](https://www.twilio.com/en-us/voice/pricing/us) since they change):

- Phone number: about **$1.15/month**
- Incoming call minutes: about **$0.0085/min**
- Transcription: **$0.05/min** with Twilio, or about **$0.006/min** with Whisper
- Caller name lookups (optional): about **$0.01** per unknown caller
- Texts (optional): under a cent each, plus US carrier registration (below)

Twenty voicemails a month averaging 30 seconds is about **$1.50 to $2.00/month all-in**, plus hosting (free if you run it on a computer at home; a few dollars on a small cloud server).

## Setup

### 1. Get a Twilio number
1. Sign up at [twilio.com](https://www.twilio.com) and upgrade out of trial (trial accounts play a message to every caller).
2. Buy a local phone number with Voice capability. A number in your own area code is fine.
3. Copy your **Account SID** and **Auth Token** from the console's Account Info box.

### 2. Run MyMail somewhere Twilio can reach
MyMail needs a public `https://` address. Pick one:

- **A computer at home + Cloudflare Tunnel (free).** Run MyMail with Docker, then `cloudflared tunnel --url http://localhost:3000` (or a named tunnel with your own domain).
- **A small VPS** (Hetzner, DigitalOcean, Oracle free tier…) with Docker and [Caddy](https://caddyserver.com) for automatic HTTPS.
- **Fly.io / Railway / Render** using the included Dockerfile. Attach a persistent volume at `/data`.

```bash
cp .env.example .env
```

Fill in `.env` (at minimum `MYMAIL_PASSWORD`, `PUBLIC_BASE_URL`, and the three `TWILIO_` values), then start it:

```bash
docker compose up -d
```

Or without Docker (Node 22.13 or newer):

```bash
npm install
```

```bash
npm start
```

### 3. Point your Twilio number at MyMail

```bash
npm run configure-twilio
```

That sets the number's voice, call status, and SMS webhooks. Add `-- --cnam` to also have Twilio look up caller names on every call. (You can also paste `https://YOUR-URL/twilio/voice` into the number's "A call comes in" field in the Twilio console, plus `/twilio/status` as the status callback and `/twilio/sms` for messages.)

### 4. Set things up in the web app
Open your `PUBLIC_BASE_URL`, log in, and follow the checklist: your name and cell number, a greeting, a phone PIN, and notifications.

### 5. Turn on call forwarding from your carrier
**Settings → Connect your phone** shows the exact codes with your number filled in (tap them on your phone to dial). For example:

- AT&T: `**61*1NUMBER#` (unanswered), `**67*1NUMBER#` (busy), `**62*1NUMBER#` (phone off)
- T-Mobile: `**004*1NUMBER#`
- Verizon: `*71NUMBER`

If you're switching from YouMail, these codes replace YouMail's forwarding. Cancel YouMail after you've confirmed a test call lands in MyMail.

Call your cell from another phone, let it ring out, and leave a message. It should show up in MyMail within a few seconds.

## Texts in the US (auto-replies and SMS alerts)

US carriers block texts from regular local numbers unless the sender registers for "A2P 10DLC". If you want auto-reply texts or SMS alerts, register as a **Sole Proprietor** in the Twilio console (Messaging → Regulatory Compliance). It's a small one-time fee plus a couple of dollars a month. Everything else works without it, and ntfy push notifications are free and need no registration.

## Ring-first mode

By default your phone rings as usual and only unanswered calls come to MyMail. If you'd rather give people your MyMail number (or port your number to Twilio), switch **Settings → Call handling** to ring-first. MyMail rings your cell, says who's calling, and asks you to press 1. If you don't, the caller goes to MyMail voicemail. That announcement keeps your cell's own voicemail from grabbing the call.

## Backups and privacy

Everything lives in `DATA_DIR` (`./data` by default): the SQLite database, voicemail MP3s, and greetings. Back up that folder. By default MyMail deletes each recording from Twilio once it has its own copy.

## Security notes

- Every request from Twilio is checked against Twilio's signature, so nobody can fake calls into your server. `PUBLIC_BASE_URL` must exactly match the address Twilio uses or those checks fail (the server logs a hint if so).
- The web app uses a password, rate-limited logins, HTTP-only session cookies, and CSRF protection.
- Audio that Twilio plays (greetings, messages during phone access) and share links use signed URLs. Share links expire.
- Phone access requires a PIN. "Skip the PIN from my cell" is available but off by default, because caller ID can be spoofed.

## Development

```bash
npm test
```

The tests run full call flows against a fake Twilio: greetings, recordings, transcription order races, spam blocking, press-a-key screening, ring-first, phone access, auto-replies, notifications, and the API.

Code map: `src/routes/voice.js` (everything that happens on a call), `src/screening.js` (spam decisions), `src/greetings.js` (which greeting plays), `src/service.js` (after the call: audio, transcripts, alerts, auto-replies, cleanup), `src/routes/api.js` + `public/app.js` (web app).
