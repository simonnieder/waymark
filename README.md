# Waymark

A self-hosted, single-user planner built around long-term goals. Quests are the goals. Tasks are todos you schedule on days, and some of them repeat. You track time with a stopwatch or log it afterwards, then review each day and week. There is no login: it listens on localhost and keeps everything in one JSON file.

## Server

```sh
cd apps/waymark
pnpm start          # API + MCP on http://127.0.0.1:5180, serves dist/ when it has been built
pnpm dev            # API (tsx watch) + Vite on :5181, which proxies /api and /mcp to :5180
pnpm build          # build the client into dist/
pnpm test           # node:test via tsx
pnpm check          # tsc --noEmit
```

On first start the server writes a small demo workspace with three quests, a week of tasks, some logged time and a weekday "Plan tomorrow" routine.

| Variable | Default | |
|---|---|---|
| `WAYMARK_DATA` | `~/.local/share/waymark/workspace.json` | Workspace file. Written atomically (temp file + rename), mode 0600. |
| `WAYMARK_PORT` | `5180` | HTTP port for the API, SSE, MCP and the built client. |
| `WAYMARK_HOST` | `127.0.0.1` | Bind address. There is no auth, so keep it on loopback or behind Tailscale. |
| `WAYMARK_URL` | `http://$WAYMARK_HOST:$WAYMARK_PORT/mcp` | Upstream used by the stdio MCP bridge only. |

## Client

React + TypeScript in `src/client/`, built with Vite. Every change goes through `send()` in `api.ts` as a `Command`. The SSE snapshot is the source of truth, and pending commands are shown optimistically until a snapshot catches up.

```sh
pnpm dev     # open http://localhost:5181 (proxies /api and /mcp to :5180)
pnpm build   # writes dist/, which `pnpm start` serves on :5180
```

- The UI says "aims". The server, API and MCP keep `quest`. The word lives in one place: `src/client/words.ts`.
- The ribbon is one strip with the selected week, Monday to Sunday. Each day shows its logged hours as a small label and a bar stacked by aim colour, scaled against the busiest day of the week (at least 3h). Future days show how many tasks are open. The selected day has a light fill and today has an accent underline. The arrows and `[` / `]` page a week at a time, and "Back to this week" returns. Drop a task on a day to move it there. While you drag, hovering an arrow pages the week. You can't move a task into the past.
- Below the ribbon sit two columns. On the right is the day list: aim filter, Now card (timer), Up next, quick add and the done list. The filter row has chips for All, each aim with queued tasks that day, and Other (no aim), each with a count. The running task is counted in the daily summary and excluded from the queue counts. Group by aim groups the queue by aim without changing saved task order. Each browser remembers the choice. A chip narrows Up next and dims the other aims in the calendar. `0`–`9` pick a chip (`0` = All), and the choice lasts for the browser session. In quick add, `#aim` sets the aim and `@tomorrow`, `@fri` or `@2026-12-09` set the day. Typing `#` or `@` opens suggestions: `↑`/`↓` move, `Enter`/`Tab` pick, `Esc` closes. Chips at the end of the field show what was parsed. Past days show the time logged that day grouped by aim (sessions, span, and any entry titles that say more than the aim name) and the tasks done; rollover has already carried the rest forward. Under 760px the two columns stack, with the calendar below the list.
- On the left is a vertical calendar of the selected day's logged time, roughly 06:00–24:00. It scrolls near now on today and shows a now-line. Blocks are tinted with the aim's colour. Blocks for done work are faded, and a running timer is a live, growing block. It works the same on past days. Drag empty space to log time (a popover asks for a task or a free title, plus an aim), drag a block to move it, or drag its bottom edge to resize it. All of these snap to 15 minutes and stop at now. Click a block to change its task, aim, start or end, or to delete it. Logged time never overlaps. The server rejects an overlapping `LogTime` or `UpdateEntry` with `InvalidTime`. Dragging snaps to the neighbouring block. A timer stopped over time you logged by hand meanwhile only logs the gaps around it. Every edit is one `LogTime`, `UpdateEntry` or `DeleteEntry` command, so `Z` undoes it. Tasks still never get a time of day: the calendar only holds logged time.
- Clicking a task's title (or `Enter`, or the title on the focus screen) opens its detail panel: a pane on the right on wide screens, a full-screen sheet on a phone. It has the title (with `#aim` / `@day`), aim, day, repeat, markdown notes, the task's logged time with a Log time form, and timer, complete and delete. Notes save as you type and render headings, bold and italic, links, lists and `- [ ]` checklists you can tick. For a repeating task the first edit asks whether it applies to only this one or all repeats. Repeat offers Never, Every day, Weekdays, Every week on chosen days, Every month, Every year or Custom (every N days/weeks/months/years), with an optional end date, a summary and the next three dates. Repeating tasks show a small loop icon in the list.
- Today and past days end with "How did today go?": a short reflection that saves as you type and reads as a note with an Edit link once written. The weekly review lists the week's day notes.
- The agent line shows the last change that didn't come from this tab (MCP, another tab, rollover). It's worked out by diffing SSE snapshots.
- On a phone (700px and narrower) the bottom bar has four labelled tabs: Today, Logged, Week and Review. Search, aims and settings are small icons in the day and calendar headers, and the focus screen is in the command bar. The Today screen hides the aim filter when there's nothing to choose between, shows an idle timer as one row (task and Start), and keeps an empty "How did today go?" as a one-line prompt until tapped.
- The iPhone home-screen app sizes itself in `src/client/ios.ts`, because standalone iOS can report a layout viewport shorter than the screen. Settings → This device → Screen info (or five quick taps on the day's date) shows the viewport and safe-area numbers it saw and what it did with them, with a Copy button. `?safe=59,34` fakes insets in a desktop browser.
- The theme is light, dark or system. System follows the OS setting live. A React error boundary shows a reload screen instead of a blank page.
- `⌘K` / `Ctrl+K` (or the search icon in the day header on a phone) opens the command bar. It searches every task (any day, done or not, later lists; one entry per repeating series) and every aim, runs the app's actions (every screen, new task, new aim, start/stop timer, theme, undo) and jumps to a typed date: the quick-add `@day` words plus `yesterday`, `next week`, `last fri`, `12 dec`, `24.12.`, `+3`. Empty, it shows recent picks and the actions. A task opens on its day, selected; an aim opens in the aims drawer. Ranking and date parsing live in `src/client/lib/commandSearch.ts`.
- In the aims drawer, drag an aim by its grip (mouse or touch) or press `Alt` `↑`/`↓` on a focused aim to reorder (`ReorderQuests`). An open aim has Edit (title, a colour from `QUEST_COLORS` in `src/shared/aims.ts`, and an icon; `◆` keeps the dot glyph), Complete (a short line with its total hours; it moves to the collapsed Completed list, where it can be reopened) and Delete, which asks which aim inherits its tasks and logged time (or Other) and can be undone. Completed aims drop out of filter chips, quick-add and goals, but their time still counts in the review.

| Key | |
|---|---|
| `J` / `K` | Select next / previous task |
| `Space` | Complete or reopen the selected task |
| `S` | Start or stop the timer on the selected task |
| `N` | Quick add |
| `Enter` | Open the selected task's details (`Esc` closes) |
| `E` | Rename the selected task inline (or double-click its title) |
| `M` | Move menu: `1`–`4` today … three days ahead, `L` later, or pick a date |
| `Shift` `→` / `←` | Push the selected task a day later / earlier (never before today) |
| `←` / `→` | Previous / next day |
| `[` / `]` | Previous / next week |
| `0`–`9` | Aim filter (`0` = All) |
| `T` | Toggle light / dark |
| `W` | Week overview |
| `A` | Aims drawer, with each aim's "later" list |
| `F` | Focus screen (`Esc` to go back) |
| `Z` (or `Ctrl/Cmd` `Z`) | Undo |
| `Delete` | Delete the selected task |
| `?` | Shortcuts |
| `⌘K` / `Ctrl` `K` | Command bar: search, actions, jump to a date |
| `Alt` `↑` / `↓` | Move the focused aim in the aims drawer |

## Importing from Solidtime

```sh
pnpm import:solidtime --dry-run   # fetch, print counts and conflicts, send nothing
pnpm import:solidtime             # send everything as one ImportEntries command
```

Solidtime projects become aims, matched by name and keeping their colour. Only projects that have time entries are imported. Time entries become logged time, titled with the Solidtime task name, else the description, else the project name. Each imported entry carries `source: "solidtime"` and `externalId: "<org>/<id>"`, so running it again only adds new entries. Entries that would overlap time already in Waymark are left out and listed. Running entries and future entries are skipped. The whole import is a single undo step.

Credentials are read at runtime and never printed. They come from `SOLIDTIME_URL` and `SOLIDTIME_TOKEN`, or from the files `waybar-api-url` and `waybar-api-token` in `$SOLIDTIME_CONFIG_DIR` (default `~/.config/solidtime`). The Waymark server is reached at `WAYMARK_URL`, or `http://127.0.0.1:$WAYMARK_PORT` by default.

## Server internals

### Layout

- `src/shared/` holds the contract: the Effect Schema domain (`domain.ts`), the `Command` union (`commands.ts`), the aim palette (`aims.ts`), and the date and recurrence helpers.
- `src/server/reducer.ts` applies a `Command` to a draft workspace. It is pure apart from typed errors.
- `src/server/planner.ts` provides the `Planner` Effect service. It keeps state in a `SynchronizedRef` along with an undo stack of the last 50 snapshots. Each successful change bumps `revision`, persists the workspace, and publishes it to a `PubSub` that feeds SSE. Recurring tasks are materialized for today … today+60 on startup, after every command, hourly, and for any range a read asks for. Past occurrences are never created.
- Rollover also lives in the Planner. Undone tasks from past days move to the top of today, keeping their order. It runs on startup, before every `GET /api/workspace`, after every command, hourly and when the date changes. A missed recurring copy is not carried over: its day is added to the series' `skipped` list and the copy is deleted. Rollover bumps `revision` and broadcasts, but it is not an undo step.
- `src/server/store.ts` is the file store, decoded with the Schema on load. A file that doesn't match the schema fails startup and is never overwritten.
- `src/server/http.ts` is a thin `node:http` adapter that runs Effects through the Planner context. It uses plain `node:http` instead of Effect's HttpRouter because the MCP transport and SSE need the raw request and response.
- `src/server/mcp.ts` defines the MCP tools and `src/server/mcp-stdio.ts` is the stdio bridge.

### HTTP API

| Route | |
|---|---|
| `GET /api/health` | `{ ok: true, revision }` |
| `GET /api/workspace?from=YYYY-MM-DD&to=YYYY-MM-DD` | The whole `Workspace`. With a range, recurring copies in it are materialized first (capped at 400 days). |
| `POST /api/commands` | Body is a `Command` JSON (`{"_tag":"AddTask","title":"…","day":"2026-12-07"}`). Returns `{ ok: true, revision, createdId? }`, or `400 { ok: false, error: { _tag, message } }` for decode or domain errors (`DecodeError`, `TaskNotFound`, `QuestNotFound`, `EntryNotFound`, `InvalidTime`, `InvalidCommand`, `NoTimerRunning`, `NothingToUndo`). Storage failures return 500. |
| `GET /api/events` | Server-Sent Events. Sends `event: workspace` with the full workspace right away and after every change, whether it came from the UI or MCP, plus an `event: ping` every 25 s so clients can spot a dead stream. |
| `POST /mcp` | MCP Streamable HTTP, stateless, with JSON responses. |

`createdId` is the new task, quest, entry or series id for `AddTask`, `AddQuest`, `LogTime`, `StopTimer` (only when an entry was logged) and `SetRecurrence`.

```sh
curl -s localhost:5180/api/commands -d '{"_tag":"AddTask","title":"Call the bank","day":"2026-12-07"}'
curl -N localhost:5180/api/events
```

### MCP

The MCP endpoint and the UI share one Planner, so changes an agent makes show up in an open browser straight away. Tools include:

- Reading: `get_overview`, `list_tasks`, `get_day`, `list_entries` (entries plus hours, running timer included), `list_quests`, `get_settings`.
- Tasks: `quick_add`, `add_task`, `update_task`, `complete_task` (`done: false` reopens), `move_task`, `delete_task`, `set_recurrence`.
- Quests: `add_quest`, `update_quest` (`status` completes or reopens), `reorder_quests`, `delete_quest`.
- Time: `start_timer`, `set_timer_start`, `stop_timer`, `log_time`, `update_entry`, `delete_entry`.
- Review: `review_day`, `review_week` (the whole week: tasks, hours, aims and the saved review), `set_week_review`, `set_reflection`.
- Other: `update_settings`, `undo`, `send_feedback`, `list_feedback`.

Days accept `today`, `tomorrow`, `yesterday`, a weekday name or `YYYY-MM-DD`. Times accept `HH:MM`. Quests can be given by id or title. Every mutating tool builds a `Command` and decodes it exactly as the HTTP API does.

`quick_add` accepts text such as `Read chapter #study @next week ~45m`. With a matching aim and no title, it uses the aim's name. Omit the date to add to the backlog.

Claude Code (HTTP, preferred):

```sh
claude mcp add --transport http waymark http://127.0.0.1:5180/mcp
```

For clients that only support stdio, use the bridge. It forwards to the running server so there is still a single writer, and exits with a clear error if the server isn't up:

```sh
claude mcp add waymark -- pnpm --silent --dir ~/waymark mcp
# or: node --import tsx ~/waymark/src/server/mcp-stdio.ts
```

### systemd

`waymark.service` runs the server as a user service, using the Nix-profile Node with tsx loaded via `--import`:

```sh
pnpm --dir apps/waymark build
ln -sf ~/waymark/waymark.service ~/.config/systemd/user/waymark.service
systemctl --user daemon-reload
systemctl --user enable --now waymark
journalctl --user -u waymark -f
```

## Tailnet access

Runs as the `waymark.service` systemd user unit (symlinked into `~/.config/systemd/user/`) on 127.0.0.1:5180, exposed to the tailnet only:

```sh
tailscale serve --bg --https=8450 http://127.0.0.1:5180
```

Open https://your-host.your-tailnet.ts.net:8450 — MCP from other tailnet machines: `claude mcp add --transport http waymark https://your-host.your-tailnet.ts.net:8450/mcp`.
