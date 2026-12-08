# Product requirements — SupersmartX Studio

## Product

A browser-based creator studio. The user records a video take against a
voice-activated teleprompter, edits it on a single canvas, and exports it in
every platform ratio — without a timeline, without an install.

## Audience

Solo creators, coaches, founders and marketers who publish talking-head video
to YouTube, Shorts/Reels/TikTok and LinkedIn, and who lose time to re-recording
takes and to timeline tools.

## Core capabilities

1. **Voice-activated teleprompter** — the script follows the speaker's pace.
2. **Recording** — camera, microphone, and optional screen/webcam composition.
3. **No-timeline editing** — one canvas: text, captions, stickers, background,
   audio.
4. **Multi-ratio export** — the launch platform matrix, server-authorised per plan.
5. **Library/projects** — Creator cloud storage; Free stays local.
6. **Subscription** — Free and Creator (monthly/annual), Paddle as Merchant of
   Record.

## Plan contract (summary)

| | Free | Creator |
| - | ---- | ------- |
| Export resolution | 720p | 1080p (orientation-independent envelope) |
| Watermark | required | none |
| Platforms | YouTube 16:9 | all launch ratios |
| Cloud storage | local/device only | unlimited |
| Voice-follow teleprompter | no | yes |

Full contract: `../engineering/ENTITLEMENTS.md`.

## Payment reliability requirements

Customers must complete one checkout, receive only verified paid access, renew
without reusing an initial transaction identity, recover from interruptions,
and cancel future collection without losing paid coverage. Browser callbacks
never grant access. Live activation and deployment require separate release
evidence (`../billing/PAYMENT_REMEDIATION.md`).

Empty/loading/success/error/offline/permission/rate-limit states are required
for every user-facing workflow, and Free users must reach Studio without
payment or activation popups.
