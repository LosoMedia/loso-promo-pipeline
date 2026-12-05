# Loso Jones promo pipeline

New video drops, the promo shouldn't sit around waiting on me. This pipeline watches the Loso Jones YouTube channel, writes the captions, and gets the cut in front of people — Facebook, Instagram, TikTok, the whole run — while I stay in the booth. Built in-house. Official APIs only.

Repo: [github.com/LosoMedia/loso-promo-pipeline](https://github.com/LosoMedia/loso-promo-pipeline). Render deploys from `main`.

## What it does

It watches [YouTube channel `UCf1nE42OEknmPd5wVXiiyaA`](https://www.youtube.com/channel/UCf1nE42OEknmPd5wVXiiyaA) for new uploads, then:

- Cross-posts promo versions to **Facebook** (Page video) and **Instagram** (Reel)
- Sends a **TikTok inbox draft**
- Hands you a **Spotify for Artists** checklist (Canvas, Countdown Pages). There is no Spotify posting API.

The YouTube feed needs no login. Captions and hashtags are generated per platform.

## One-time setup

1. Sign in to the dashboard with `ADMIN_PASSWORD` (same idea as the Loungin With Loso host page).
2. Open **Setup**. That connect-all page walks you through three approval screens, one after another — Google, Meta, then TikTok. They can't share a single consent page because each company runs its own sign-in.
3. **Meta is one screen** for both Facebook and Instagram, as long as Instagram is a Creator or Business account linked to the Loso Jones Facebook Page.
4. You do this once. Tokens are stored encrypted and refreshed automatically.

Google is optional (`youtube.readonly` for extra video details). The watcher works without it. If the Google Cloud consent screen stays in Testing mode, refresh tokens expire after 7 days; publish the app to production to fix that.

## Post everywhere

Once a new video has its file attached:

- Turn **AUTO_POST** on, and it posts to every connected platform at once, or
- Leave auto-post off and hit **Go** on that video — one tap.

Spotify stays a checklist item on the dashboard. Leave `DRY_RUN=true` until you've watched a dry-run log and you're ready. While it's on, adapters only log what they would send and never publish.

## TikTok limitation

Automatic TikTok posting is **inbox drafts only**. You finish the post in the TikTok app.

Even after TikTok reviews the app, **direct posting is not fully hands-off**. Their [Content Sharing Guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) require a confirmation for every Direct Post: you pick who can see it (no default), and you set the commercial-content toggles. Until then, unaudited direct posts can only be private (`SELF_ONLY`).

For TikTok to pull the file from a link, verify `PUBLIC_BASE_URL` in the TikTok developer app.

## The video file step

YouTube's API will not hand over the video file. TikTok and Meta still need it.

On the dashboard, drop the original file onto the matching video (or paste a public file URL). The app stores it on the Render disk and serves it at a public `/media` link so Meta and TikTok can fetch it. Posting waits until that file is attached.

You can download a copy from the dashboard, and there's a one-tap **Copy TikTok caption** button so you can paste it when you finish a TikTok draft in the app.

Videos downloaded from this pipeline are auto-deleted from server storage three days after download to save space. The timer resets if the video is used again (download, `/media`, re-attach, or Go). Captions and post history stay. A file is never erased while a post for it is still pending. After a file is gone, the dashboard shows **File erased** and you can re-attach it.

## Hosting on Render

This is its **own** Render web service, not part of Loungin With Loso, so uploads or a restart can't take the show site down.

Checked on [render.com/pricing](https://render.com/pricing) (5 Dec 2026):

- Always-on service, plan `0.5c-512mb` (the old Starter size): **$7/month**
- 10 GB persistent disk for video files: **$2.50/month** ($0.25/GB)
- Database: a new database in the **existing Neon** account

**About $9.50/month.** The free Render plan sleeps and can't attach a disk, so it won't work here. `render.yaml` is in the repo. Don't deploy until you're ready.

## Environment variables

Put values in **Render's environment settings only**, never in the repo or in chat. Copy `.env.example` for local use. Safe defaults: `DRY_RUN=true` and `AUTO_POST=false`.

| Name | What it's for | Where to get it |
| --- | --- | --- |
| `DATABASE_URL` | Neon Postgres (use the pooled URL) | Neon dashboard, new database in the existing project |
| `ADMIN_PASSWORD` | Dashboard login | You choose this |
| `SESSION_SECRET` | Signs the login cookie | You choose this, or let Render generate it |
| `TOKEN_ENCRYPTION_KEY` | Encrypts Google, Meta, and TikTok tokens | You choose this, or let Render generate it |
| `PUBLIC_BASE_URL` | Public site URL, for OAuth callbacks and media links | Your Render URL, e.g. `https://loso-promo-pipeline.onrender.com` |
| `YT_CHANNEL_ID` | YouTube channel to watch | Defaults to `UCf1nE42OEknmPd5wVXiiyaA` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional YouTube Data API (`youtube.readonly`) | [Google Cloud Console](https://console.cloud.google.com/) — enable YouTube Data API v3, create an OAuth web client, redirect `{PUBLIC_BASE_URL}/auth/google/callback` |
| `META_APP_ID` / `META_APP_SECRET` | Facebook Page video and Instagram Reel | [Meta for Developers](https://developers.facebook.com/apps) — Facebook Login, redirect `{PUBLIC_BASE_URL}/auth/meta/callback` |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET` | TikTok inbox drafts (`video.upload`) | [TikTok for Developers](https://developers.tiktok.com/apps) — Login Kit + Content Posting API, redirect `{PUBLIC_BASE_URL}/auth/tiktok/callback` |
| `DRY_RUN` | `true` (default): log only, don't publish | Set `false` only when you're ready to send for real |
| `AUTO_POST` | `false` (default): wait for **Go** | Set `true` to post as soon as a new video has its file |
| `FILE_RETENTION_DAYS` | Days of inactivity after a download before the file is erased from the disk (default `3`) | Leave at `3` unless you want a longer window. The timer resets on download, `/media` access, re-attach, or Go. Metadata is kept. |

Optional: `PORT`, `POLL_MS`, `DATA_DIR`.

Local: `npm install && npm test && npm start` (http://localhost:8796). Without `DATABASE_URL`, it uses an in-memory store, which is fine for tests, not for Render.
