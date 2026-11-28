# Demo Recording

A 15-second screen capture of the starter kit, exported as a GIF and embedded at the top of `README.md` as `docs/assets/demo-preview.gif`.

## Storyboard (15 s)

| Time | Screen | Action |
| --- | --- | --- |
| 0–3 s | Sign-in | One-click Demo OAuth sign-in (`POST /api/auth/oauth/demo`), or email + password via `POST /api/auth/login`. Show the session cookie landing and the console loading. |
| 3–7 s | Projects | Create 3 projects in quick succession, then attempt a 4th and show `403 PLAN_LIMIT_REACHED` on the Free plan. |
| 7–11 s | Billing | Dispatch a signed `checkout.session.completed` webhook via `POST /api/billing/simulate-webhook`. Show `200 { received: true, duplicate: false }`, the plan flipping to PRO in `GET /api/billing/status`, and the 4th project now being created successfully. |
| 11–15 s | Webhook hardening | Replay the same `event.id` and show `200 { received: true, duplicate: true }`, then send a tampered signature (`tamperSignature: true`) and show `400 { code: "INVALID_SIGNATURE" }`. |

## Recording Tips

- Record at 1920x1080, 30 fps, with the browser window maximized and dev tools closed.
- Keep the cursor visible and move it deliberately; pause ~0.5 s on each result so the viewer can read the status codes.
- Crop to the console viewport only (no OS chrome) before encoding.

## GIF Export (ffmpeg, 2-pass palette)

Run from the repository root after recording `docs/assets/demo-raw.mp4`:

```bash
mkdir -p docs/assets

ffmpeg -y -i docs/assets/demo-raw.mp4 -vf "fps=15,scale=960:-1:flags=lanczos,palettegen=stats_mode=diff" docs/assets/_palette.png

ffmpeg -y -i docs/assets/demo-raw.mp4 -i docs/assets/_palette.png -lavfi "fps=15,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" docs/assets/demo-preview.gif

rm docs/assets/_palette.png
```

The first pass builds an optimized palette (`palettegen`), the second pass maps the video to it (`paletteuse`). Adjust `fps` and `scale` to trade file size for smoothness; keep `demo-preview.gif` under ~8 MB for fast README loading.
