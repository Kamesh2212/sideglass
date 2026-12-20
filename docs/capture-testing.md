# Capture testing

Sideglass uses a Windows feature (`setContentProtection`) to ask that its window is left out of captures. It is not a
guarantee: each capture app behaves in its own way, and a screen can always be seen by eye or by a camera.

## Built-in self-test
Settings, "Screen capture", "Test on this PC". A small test window appears in a corner for a few seconds. Keep the
screen unlocked and that corner uncovered. It tests Electron's own screen capture only, not the apps below.
`npm run test:e2e` runs the same test with protection off and on.

## Manual test
1. Note the Windows build (Settings in Sideglass) and the version of the capture app.
2. With protection off, put Sideglass on screen and capture or share it. Look at what the other side or the file shows.
3. Turn protection on (chip reads "Capture: hidden") and repeat without restarting the capture, then once more with a
   freshly started capture.
4. Write down for each: shown, hidden (the content behind it is visible) or black box.
5. Delete the recordings and screenshots afterwards: they may contain private content.

## Matrix
| App | Version | Capture type | Protection off | Protection on | Date | Result |
|---|---|---|---|---|---|---|
| Microsoft Teams | | full screen | | | | |
| Microsoft Teams | | window | | | | |
| Zoom | | full screen | | | | |
| Zoom | | window | | | | |
| Google Meet (Chrome) | | full screen | | | | |
| Google Meet (Chrome) | | window | | | | |
| Google Meet (Edge) | | full screen | | | | |
| Google Meet (Edge) | | window | | | | |
| Discord | | full screen | | | | |
| Discord | | window | | | | |
| OBS | | display capture | | | | |
| OBS | | window capture | | | | |
| Snipping Tool | | image | | | | |
| Snipping Tool | | video (recording) | | | | |
| Xbox Game Bar | | recording | | | | |
| Print Screen | | full screen | | | | |
| Windows Remote Desktop | | full screen | | | | |
| Multi-monitor (Sideglass on the second display) | | full screen | | | | |
| Multi-monitor (window dragged between displays) | | recording | | | | |
| Mixed scaling (for example 100% and 125%) | | full screen | | | | |
