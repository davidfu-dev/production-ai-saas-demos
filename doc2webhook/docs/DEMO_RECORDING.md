# Demo Recording Guide — 15s Silent Walkthrough

This document describes how to record and encode the 15-second silent demo GIF shown at the
top of `README.md`:

```markdown
[![Doc2Webhook 15s Demo](./docs/assets/demo-preview.gif)](./docs/DEMO_RECORDING.md)
```

Target output: `docs/assets/demo-preview.gif`, 1280 px wide, 15 fps, under 5 MB, no audio.

---

## Recording Setup

- Browser window at 1280x800, 100% zoom, dark or light theme consistent throughout.
- App running locally: `docker compose up -d --build` then open `http://localhost:8000`.
- Close bookmarks bar, notifications, and any unrelated tabs. Use a clean demo workspace.
- Record at 1280x800 (or 1280x720) at 30 fps; the encoder downsamples to 15 fps.
- No voiceover, no background music, no cursor highlight effects. Keep the pointer visible
  and move it deliberately.

---

## Second-by-Second Storyboard (15 seconds)

| Time | Screen / Action | What the viewer sees |
| --- | --- | --- |
| 0.0 – 1.5 s | App loads. Top bar shows `Guest Demo Mode (No Key)`. | Title, mode pill, dual-pane layout. |
| 1.5 – 3.0 s | Click **Demo Samples (No Key)** tab, select `invoice-saas`. | Sample invoice text appears in the left preview pane. |
| 3.0 – 4.5 s | Click **Extract**. | Loading state, then the right pane fills with structured output. |
| 4.5 – 6.5 s | Hover the guardrail strip. | `Schema Valid`, `2/3 · Auto-Repaired`, latency, tokens, `$0.000xxx` cost, `Arithmetic Check` badges. |
| 6.5 – 8.0 s | Expand the retry trace. | `retry_log`: attempt 1 `validation_error` (dirty currency string), attempt 2 `passed`. |
| 8.0 – 9.5 s | Switch to **Raw JSON View**, click **Copy JSON**. | Clean JSON payload with `data`, `validation`, `telemetry`. |
| 9.5 – 11.0 s | Click **Export CSV**. | Browser downloads `extracted-invoice.csv`; brief toast/confirmation. |
| 11.0 – 13.0 s | Paste `https://webhook.site/...` into the Webhook Push bar, click **Send Webhook POST**. | Delivery log expands: `200`, latency in ms, response body snippet. |
| 13.0 – 15.0 s | Return to the structured table view and hold. | Final frame: full pipeline result on screen. |

Pacing notes: keep each click with a 200–300 ms pause before the next action so the GIF does
not feel rushed. Do not scroll during the recording; resize the panes instead if content is
cut off.

---

## Capture Command

Record the raw clip with your preferred tool. Two common options:

```bash
# ffmpeg screen capture (X11)
ffmpeg -y -f x11grab -framerate 30 -video_size 1280x800 -i :0.0+0,0 -t 15 -an docs/assets/demo-raw.mp4

# macOS
ffmpeg -y -f avfoundation -framerate 30 -capture_cursor 1 -i "1:none" -t 15 -an docs/assets/demo-raw.mp4
```

---

## Two-Pass GIF Encoding (palettegen / paletteuse)

Two-pass palette encoding keeps the file small and the colors clean. Run from the repository
root:

```bash
# Pass 1 — build an optimal 256-color palette
ffmpeg -y -i docs/assets/demo-raw.mp4 \
  -vf "fps=15,scale=1280:-1:flags=lanczos,palettegen=stats_mode=diff" \
  docs/assets/_palette.png

# Pass 2 — encode the GIF using that palette
ffmpeg -y -i docs/assets/demo-raw.mp4 -i docs/assets/_palette.png \
  -lavfi "fps=15,scale=1280:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
  -loop 0 docs/assets/demo-preview.gif
```

Windows (PowerShell) equivalent, same filters:

```powershell
ffmpeg -y -i docs/assets/demo-raw.mp4 -vf "fps=15,scale=1280:-1:flags=lanczos,palettegen=stats_mode=diff" docs/assets/_palette.png
ffmpeg -y -i docs/assets/demo-raw.mp4 -i docs/assets/_palette.png -lavfi "fps=15,scale=1280:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" -loop 0 docs/assets/demo-preview.gif
```

### Output constraints

| Property | Target |
| --- | --- |
| Path | `docs/assets/demo-preview.gif` |
| Width | 1280 px (height auto, keeps aspect ratio) |
| Frame rate | 15 fps |
| Duration | 15 s |
| File size | < 5 MB |
| Audio | none |

If the GIF exceeds 5 MB, re-run pass 2 with `scale=1100:-1` or raise `bayer_scale` to `6`.
Verify the result before committing:

```bash
ls -lh docs/assets/demo-preview.gif
ffprobe -v error -select_streams v:0 -show_entries stream=width,r_frame_rate,duration -of default=nw=1 docs/assets/demo-preview.gif
```

Clean up intermediates (`docs/assets/_palette.png`, `docs/assets/demo-raw.mp4`) and keep only
`demo-preview.gif` in the repository.
