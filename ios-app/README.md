# Waymark for iOS

The Expo app uses the same workspace, task order, quick-add syntax and weekly targets as the web UI.

- **Today** has quick add (`#aim`, `@day`, `~estimate`), completion, a timer and task details. Swipe a row for actions. Touch and hold a task title to move it up or down. The Overdue section appears when the workspace contains overdue tasks. Waymark's server normally rolls unfinished tasks forward automatically.
- **Calendar** shows logged time and the running timer. Swipe to change days or tap the date picker. Tap a block to change its task or times.
- **Week** shows the week's scheduled work, logged time, and progress toward weekly aim targets. Tap a day to open it in Calendar.

## Install on your iPhone

1. Set up [SideStore](https://docs.sidestore.io/) with your Apple ID and pair your phone.
2. In SideStore, add the [Waymark source](https://github.com/simonnieder/waymark/releases/download/ios-latest/source.json) once the first main-branch release has published. For a test build, download the GitHub Actions artifact, unzip it, and import the `.ipa` into SideStore. SideStore signs the app and widget for your device.
3. Connect your iPhone to your tailnet, open Waymark, and enter the server's HTTPS origin in Settings. Pull down to refresh. Waymark retains the last confirmed workspace for offline viewing.
4. To get estimate alerts or a Today summary at 8 AM, enable them in Waymark's Settings and allow iOS notifications. If iOS asks to allow Live Activities, approve them to see the timer on the Lock Screen and on Dynamic Island-capable devices.

A free Apple ID requires regular SideStore refreshes. The app and its timer extension each occupy an App ID. The timer clock advances on its own. **Open to stop** opens Today, where you can stop the timer. Changes made on other devices sync while Waymark is open and when it next refreshes in the foreground or gets background execution from iOS. iOS controls when background refresh runs and a new activity starts when the app is active. Alerts and the morning task count reflect the most recently synced workspace.

## Development

From the repository root:

```sh
pnpm install
pnpm --dir ios-app check
pnpm --dir ios-app lint
pnpm --dir ios-app test
pnpm --dir ios-app exec expo prebuild -p ios --no-install
```

For a local iOS build, prebuild with CocoaPods installed and run `pnpm --dir ios-app exec expo run:ios` on macOS. Set `EXPO_PUBLIC_WAYMARK_URL` locally to prefill the server origin. The release build starts without a configured server.

The [iOS workflow](../.github/workflows/ios.yml) uploads an unsigned IPA on pull requests and publishes versioned IPAs and the stable source URL after a successful build on `main`. The app and widget use the workflow run number as their build number.
