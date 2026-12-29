# Copilot Companion: agent guide

This repository is usually the user's own copy of Copilot Companion. When they ask to change the canvas
("add a panel", "rename the assistant", "show my agenda"), change **this code**, then rebuild and
reinstall it. Don't open a native app panel, a My work tab or a separate canvas instead. If you are
in a session without this repository and the user has no copy yet, follow the [setup-copilot-companion skill](.github/skills/setup-copilot-companion/SKILL.md).

## Testing: live browser first

The most important test is looking at the real thing. Every UI or behavior change is verified in a
live browser (`npx vp dev`, or the installed canvas, with the agent-browser skill): load it, use the
feature, measure bounding boxes, computed styles, focus and network requests, at phone (~390px) and
desktop (~1280px) widths. A change is not done until you have seen it work there.

Keep automated tests small and cheap. Write a lightweight unit test only for business logic (parsing,
validation, caches, state machines, contract checks). Do not write component, snapshot or
style-assertion tests, do not add a test per CSS tweak, and do not spend cycles growing the suite.
Run `npx vp check` and the tests for the logic you touched, not exhaustive suites. Speed matters:
fewer, faster checks plus a live look beats a large test pass.

To run the tests isolated on Linux (after `npm install`), with no network, no inherited variables and a
throwaway home folder:

```sh
env -i PATH="$PATH" HOME="$(mktemp -d)" CI=1 unshare -rn sh -c 'ip link set lo up && exec npx vp test'
```

This only changes `HOME`: code that uses an absolute path can still read your real home folder.

Never use these for testing, because they act for real:

- `npm run notify` sends a notification to every subscribed phone.
- `npm run devtunnel` signs in, opens a real tunnel and starts the gateway.
- `npm run gateway` uses your real runtime folder and, with a tunnel origin set, the real push sender.

## Where things live

| To change                        | Edit                                                               |
| -------------------------------- | ------------------------------------------------------------------ |
| A view in the left sidebar       | a component in `ui/src/views/`, listed in `views` in `registry.ts` |
| A panel in the right-hand aside  | a component in `ui/src/views/panels/`, listed in `asidePanels`     |
| Assistant name, first view       | `template.config.json` (`assistantName`, `defaultView`)            |
| Colors and spacing               | `ui/src/styles.css` (`--cc-*` tokens) and `ui/src/theme.ts`        |
| Phone app name and icon          | `ui/public/assets/manifest.webmanifest` and the icons beside it    |
| Data from outside the canvas     | a read-only endpoint in `src/host/` (below)                        |
| Shared wire types and validators | `src/shared/contract.mts` and `src/shared/contract/`               |
| Node configuration and runtime   | `src/shared/node/` (never imported by the renderer)                |

Views and panels take `ViewProps` (`connection`: transcript, status, settings, config). Build them
from native Mantine components (next section) and the existing `--cc-*` tokens.

`template.config.json` ships with the extension, so keep secrets out of it. `ASSISTANT_NAME`,
`EXTENSION_NAME`, `CANVAS_ID` (keep it stable), `GATEWAY_PORT` and `GATEWAY_ALLOWED_ORIGIN`
environment variables override its values.

## Native first, less code

Prefer what the Copilot CLI and the GitHub Copilot app already do over code of our own: it is faster
and there is less to maintain. Before you build or extend anything:

1. Check the native route first: the session RPC and SDK types the extension imports
   (`src/host/`), the app's own tools (`session.rpc.tools.execute`, as the sessions list and
   switching sessions already do), the app's icons, strings, shortcuts and behavior, and the CLI.
2. Use it when it exists, and keep our code a thin adapter around it. Keep a fallback only when the
   native route can be missing on an older Copilot.
3. Build our own only when nothing native fits, and say why in the pull request or commit.
4. Delete code that a native feature has made redundant, and don't add layers, options or helpers
   for a case that doesn't exist yet. Fewer lines beat more flexibility.

Native use never loosens the safety rules below: permission requests stay answered only by the user.

## UI: native Mantine first

The renderer is Mantine 9. Compose its components; don't rebuild one from `div`s, raw elements and CSS.
Before writing any UI, look up the component in the Mantine docs (<https://mantine.dev/llms.txt> lists
every page) and in `ui/src`, and use what exists.

| Need                    | Use                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| App frame               | `AppShell` (`Header`, `Navbar`, `Aside`, `Footer`, `Main`)                                                          |
| Layout                  | `Group`, `Stack`, `Flex`, `Grid`, `SimpleGrid`, `ScrollArea`, `Divider`                                             |
| Actions                 | `Button`, `ActionIcon`, `CloseButton`, `CopyButton`, `FileButton`                                                   |
| Menus and overlays      | `Menu`, `Popover`, `Modal`, `Drawer`, `Tooltip`, `HoverCard`                                                        |
| Forms                   | `TextInput`, `Textarea`, `Select`, `Checkbox`, `Switch`, `SegmentedControl`                                         |
| Content and status      | `Card`, `Paper`, `Badge`, `Table`, `Progress`, `RingProgress`, `Skeleton`, `Loader`, `Indicator`, `Avatar`, `Image` |
| Navigation and feedback | `NavLink`, `Tabs`, `Anchor`, `Alert`, `Notification`                                                                |
| Behavior                | `@mantine/hooks`: `useDisclosure`, `useMediaQuery`, `useClipboard`, `useReducedMotion`                              |

- Style with props first (`variant`, `color`, `size`, `radius`), then app-wide defaults in
  `ui/src/theme.ts`. Add a colocated `.module.css` only for what props and the theme can't express,
  using `--cc-*` tokens and the Styles API (`classNames`, `vars`), never Mantine's internal class names.
- `UnstyledButton` is for a clickable with a genuinely custom look; `Box component="header"` only for
  a semantic wrapper no layout component fits. `<svg>`, `<video>` and Markdown output stay raw.
- Lint enforces this: `react/forbid-elements` in `vite.config.ts` rejects raw `button`, `input`,
  `select`, `textarea`, `dialog`, `progress`, `table`, `img`, `a` and the landmark elements in
  `ui/**/*.tsx`. Markdown output (`ui/src/MarkdownView.tsx`) is exempt, and files that predate the
  rule are listed in `mantineDebt`. Migrate a debt file to Mantine and remove it from the list;
  never add a file to either list or disable the rule.

**Data.** The page can only call its own provider. For outside data (pull requests, calendar), add a
`GET` endpoint: the path in `API` and its response shape in `src/shared/contract.mts`, the
route in `src/host/http/routes.mts`, and the read in the host (for example `gh` through
`execFile` with a timeout, never a shell string). Keep tokens in the host. Add it to the gateway's
`ROUTES` (`gateway/server/request-policy.mts`) only if it should work on the phone, and only for reads, then restart `npm run devtunnel`.

Keep browser-safe shared modules independent of host, gateway and Node code. The renderer imports
them only through `ui/src/shared.ts`. The gateway may use `src/shared/node/`, but never `src/host/`.
`vite.config.ts` enforces these import boundaries and runtime-cycle checks on top of Vite+ defaults.

## The loop

A background builder does steps 1 and 2 and reports. The conversation the user talks to does the
rest and keeps guiding them meanwhile (see `customization-workflow`).

1. Preview without Copilot: `npx vp dev` (`?state=empty|waiting|busy|nocontrols|offline` for other
   states). `DEV_PUBLIC_URL=https://...` changes the preview's Open on phone origin;
   `DEV_PUBLIC_URL=off` hides it.
2. Check in a live browser first (see "Testing: live browser first"), then `npx vp check` and the
   tests for logic you touched. Add a small unit test only for business logic. `npx vp build` builds the
   canvas into `extension/` on its own, if you need that without a full install.
3. Install: `npm run install-ext [name] [--force] [--dir <extensions-root>]` (builds, then installs
   from this copy). It replaces only an earlier install of this canvas (its own or a link install
   with the same canvas id) unless you pass `--force`, and records where it was installed from so
   the canvas's suggestions point Copilot at this copy.
4. The open canvas reloads itself onto the new build a few seconds after `install-ext` (it watches
   its install marker). Open the canvas again and confirm the change is visible; don't ask the user
   to tap **Reload extensions** unless the canvas runs a build from before self-reload. Reloading
   never restarts the phone gateway: after changing `gateway/` or the shared contract it imports,
   restart `npm run devtunnel` too, or the phone keeps rejecting new routes with 404.
5. Commit, including the rebuilt `extension/` folder. Pushing is the user's choice; ask first. Their
   copy should be their own private repository made from the template (`setup-copilot-companion` step 3). If
   `origin` still points at `ms-jb/copilot-companion` and they don't own it, don't push there: offer
   `git remote remove origin` and `gh repo create --private --source . --push` instead.
6. Suggest one or two next tweaks that build on what they just asked for.
   During setup, go back to the `setup-copilot-companion` `references/rest-of-copilot.md` stage where the user stopped.

Requires Node.js 22.18+. Code is erasable TypeScript (no enums or namespaces).

Commit `package-lock.json` with dependency updates and use `npm ci` to reproduce the locked install,
as CI does. Generate dependency updates with `npm install --registry=https://registry.npmjs.org`
and keep all lockfile package downloads on the public npm registry.

**Structure.** Read [ARCHITECTURE.md](ARCHITECTURE.md) before you add a folder or move code: it has
the layering rules (enforced by lint), where shared code goes and how to keep modules small and
testable.

**Skills.** Follow `.github/skills/customization-workflow` for every change, plus
`add-view-or-panel` for UI, `add-data-endpoint` for outside data and `theme-and-identity` for names,
colors and the phone app's branding.

## Phone tunnel

`npm run devtunnel` signs in to dev tunnels with GitHub (`devtunnel user login -g -d`) if needed, then creates an
owner-only tunnel once and remembers its id outside the repository; a tunnel that grants anyone
else access is refused, never changed. It adds port 47600 with `--origin-header unchanged`, so the
gateway can check the phone's exact address, then hosts the tunnel and starts the gateway with
`GATEWAY_ALLOWED_ORIGIN` set to the tunnel's address. The tunnel and gateway must run from a bare
clone with no `node_modules` (setup starts them before `npm install` finishes), so the gateway
imports no npm package at load time; `gateway/qr.mts` loads `uqr` lazily and retries until it is
installed. `tests/gateway/bare-clone.test.ts` enforces this.

## Phone notifications and unread

The gateway watches the live provider's event stream (`gateway/server/push-watcher.mts`) and turns
only **Attention Events** into pushes (`gateway/push/attention.mts`): a reply (one notice per turn,
for its last reply, with a short preview, tapping opens the chat), a question or approval waiting
on you, an error, and a reply-less turn that ran over two minutes. Routine status changes stay
silent, and a long turn that ends with a reply is one notice, not two. Nothing is pushed while any
subscribed device has the app open and in front (the page reports presence while the "Also notify
while this app is open" switch is off). Each device can set quiet hours in the bell's panel
(`POST api/push/settings`); only an error ignores them. Reconnecting to the same provider run never
repeats a notice. Pushes carry no content: the service worker asks the gateway for the line.

The page keeps a per-device read marker in `localStorage` (`features/unread/`): replies after it
count as unread while the chat is out of sight (another view, or the page hidden), shown as a count
on the Chat link and the sidebar button and as an "N new" divider above the first unread reply. The
installed phone app's icon shows the same count through `navigator.setAppBadge` (feature-detected);
`gateway/sw.js` raises it for a push that arrives while no window is in front and the page resets it
when it opens. A tapped notice steers an app that is already open instead of opening a second one.

## Push a notice to the phone

`npm run notify -- "<title>" "<body>" [url]` pushes a notice to every subscribed phone, even one
with the canvas open, and prints `{"sent":N,"failed":M}`. It exits 1 when nothing was delivered,
the gateway is down or the token is refused, and 2 on wrong usage. The `url` (opened on tap) is a
path starting with `/` or an `http(s)` URL; limits are title 80, body 300 and url 500 characters,
with no control characters.

It calls the gateway's `POST /api/push/notify` (`gateway/server/notify-route.mts`), which only
accepts loopback connections with no `Origin`, `Referer`, cookies, `Sec-Fetch-*`, `Forwarded`,
`Via`, `X-Forwarded-*` or `X-MS-*` headers, and requires `Authorization: Bearer <token>`. The token
is the real gate, since tunnel traffic also arrives on loopback: 32 random bytes in the owner-only
`notify-token` file in the runtime folder. The gateway creates it at start when notifications are
on, keeps a valid private one across restarts, and replaces one that is malformed or readable by
others. Delete the file and restart the gateway to rotate it. Never print, log or serve the token,
and never add this route to `ROUTES`.

## Get updates

Users bring in template changes with the `update-copilot-companion` skill
(`.github/skills/update-copilot-companion/`), backed by `scripts/upstream-sync.mts`. A copy made from the
template shares no git history with it, so `.template-sync.json` (tracked, written by setup) names the
upstream commit the copy last synced to, and every file upstream changed since is classified:
untouched (taken), changed by the user (three-way merged, conflicts left for a person), personalization
(`template.config.json`, `.template-sync.json`, `ui/public/assets/`: never overwritten) or built
(`extension/`: rebuilt). `check` only reads (exit 10 when there is news, `--notify` tells the phone),
`apply` works on a new `update-from-upstream-*` branch. The skill asks before merging, installing or
restarting, and never force-pushes. Keep those classifications in `scripts/upstream-sync.mts` in step
with new personalization files.

## Keep it safe

- Loopback only: never bind the provider or gateway to anything but `127.0.0.1`.
- Every state-changing request keeps the CSRF, generation and session checks in `server.mts`.
- Nothing is approved on the user's behalf. Permission requests, questions and plans are answered
  only by an explicit user action (a tap, a menu choice or a typed slash command), never by a
  model, by transcript text or automatically. User-chosen approval modes such as assisted or
  allow-all (and autopilot) are allowed when the user selects them in the UI; state-changing native
  commands (`/compact`, `/clear`, `/rewind`, `/rename`, agent select) likewise run only from such an
  action, with a confirmation for destructive ones. The CSRF, generation and session checks stay.
- The phone tunnel stays owner-only. Never add anonymous, tenant or organization access.
- No secrets in `template.config.json`, the repository or `extension/`: it all ships to the canvas.
- No external services or API keys in the template itself: dictation is the browser's own
  `SpeechRecognition` only (no hosted speech-to-text, no audio uploaded to the host). A user's copy
  may add its own.

## Contributing to the template

This applies only when you are changing `ms-jb/copilot-companion` itself, not a user's copy. The
template accepts pull requests, but only its owner pushes to `main`: open a branch and a pull
request, never push to `main` directly. Keep a pull request to one generic change, with no personal
names, accounts, hosts, keys or branding, and pass `npx vp check`, `npx vp test` and
`npm run build` (commit the rebuilt `extension/`) before opening it.
