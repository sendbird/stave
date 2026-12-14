# Lens

## Summary

- Lens is Stave's built-in workspace browser in the right rail.
- It lets you preview a page, inspect DOM and runtime signals, save page artifacts, and send element or visual-comment context directly into the active task draft.

On an empty tab, enter an address, start a development server or choose a port already running in the workspace.

## When To Use It

- Use Lens when an AI task needs to inspect a live page instead of reasoning from code alone.
- Use it for visual QA, DOM inspection, console and network debugging, and design-to-code verification loops.
- Use the normal editor and file search when you already know the source file and do not need runtime context.

## Before You Start

- Lens works in the Electron desktop runtime. Browser-only Vite mode does not expose the embedded view.
- Lens keeps website cookies and browser storage in an Electron Chromium profile. Optionally, you can save multiple accounts per exact hostname in Stave's OS-encrypted Lens account vault.
- Lens uses a repository-scoped browser profile by default, so workspaces for the same repository can share website sign-in. Use the workspace-isolated profile setting for sensitive work.
- To send picked elements into chat, select an active task first.
- For exact React file and line mapping, enable `Settings > Browser > Lens > React _debugSource` and run the target app in a React dev build.
- CDP-backed actions such as screenshots, JavaScript evaluation, element clicks, and live style edits require `Settings > Browser > Lens > Developer Mode` plus per-host approval. Approved hosts are currently global across workspaces.
- The first CDP action for an unapproved host opens an app-wide approval dialog, even when its Lens tab is hidden or closed. `Allow once` grants a short-lived workspace approval; `Always allow` saves the hostname.
- External agents reach Lens through Stave Local MCP, not through the renderer UI directly. Lens tools reuse a visible/recent workspace tab or create a hidden session automatically.
- Agent visual inspection and page interaction use the `Settings > Browser > Lens > Agent Activity` presentation preference. The default shows the same session beside the task without taking task focus.

## Quick Start

1. Open the right rail and choose `Lens`, or press `Cmd/Ctrl+K`, then `L`.
2. Enter a URL such as `http://localhost:3000` or `https://example.com`.
3. Pick an element, add visual comments with `Annotate`, save a screenshot, or download page assets.
4. Send the captured Lens context into the active task draft and refine it into an instruction.

## Interface Walkthrough

### Entry Points

- Right rail `Lens` tab
- Command Palette: `Show Lens Panel`
- Keyboard: `Cmd/Ctrl+K`, then `L`
- Settings: `Browser > Lens` tab for source mapping options

### Key Controls

- Address bar: loads local or remote pages into the current workspace session.
- Back, forward, reload: standard navigation for the current workspace browser. While loading, the reload button stops the load. After a page crash exhausts automatic recovery, Reload creates a fresh page in the same tab. Entering an address can also retry a missing session.
- Preview, Console, Network: view switcher in the toolbar. In narrow panes, the address stays with navigation on the first row and the view switcher and page tools move to the second. Pick Element and Annotate are available under **More browser tools** there. Preview is the primary Lens surface; Console and Network are diagnostic views.
- Find in page: use **More browser tools > Find in page** or press `Cmd/Ctrl+F` while Lens is focused. Enter text, press `Enter` for the next match or `Shift+Enter` for the previous one, and press `Escape` to close even when the page is focused. Leaving the preview also closes search.
- Viewport size: in Preview, open the phone icon and choose **Fit**, **Phone** (390 × 844), **Tablet** (820 × 1180), or **Desktop** (1280 × 800). To test a custom breakpoint, enter a width and height from 240 to 2560 CSS pixels and select **Apply**. **Rotate** swaps and applies the two dimensions. Lens scales the preview to fit the pane while the page keeps the requested CSS viewport. **Fit** follows the pane again. The choice stays with the Lens session.
- Pick Element: captures selector, position, accessibility identity, bounded ancestor and nearby context, key text/styles, and source hints, then appends a compact summary to the active task draft. An optional element screenshot follows through the existing screenshot permission flow; refusing it preserves the text. The picker exits on click, `Escape`, or timeout.
- Annotate: places numbered visual comments on elements or selected areas. Each comment records an intent (`fix`, `change`, `question`, or `approve`) and a priority (`low`, `medium`, or `high`) before it is sent to the active task draft.
- More browser tools > Measure spacing: hover any element to see a box-model overlay (content, padding, border, margin) with a measurement tooltip. Click an element to pin it, then hover another element to read the pixel gap between them. `Escape` clears the pinned element. Inspect and Annotate are mutually exclusive.
- Style: live-edits supported element styles from an annotation and records before/after diffs in the sent payload.
- Screenshot: saves viewport or full-page PNG captures under the workspace Lens downloads directory.
- Downloads: lists recent Lens downloads and can download page image, stylesheet, and script assets.
- Fullscreen: expands Lens over the Stave window while keeping the Lens toolbar and browser session active. Use the same toolbar button or `Escape` to exit.

### Configure Sign-In Storage

1. Open `Settings > Browser > Lens`.
2. Use `Session & Sign-in` to choose the browser storage scope.
3. `Repository profile` shares Lens website sign-in across workspaces for the current repository.
4. `Workspace isolated` keeps cookies and site storage separate for the active workspace.
5. Use `Clear repository data` or `Clear workspace data` to remove Lens cookies, localStorage, IndexedDB, cache, and related browser storage.

OAuth and SSO popup windows opened from a page use the same Lens browser profile as the page, so sign-in cookies land in the selected repository or workspace profile.

### Use Page Audio And A Microphone

- Lens plays page audio through the current system output and lets the active Lens page enumerate or select an audio output device.
- A Lens page stays muted until a tab shows it for the first time, then keeps playing when you switch away. A page an agent opened but no tab has ever displayed never plays audio.
- When an active Lens page requests microphone access, Stave grants only the audio portion of the media request. Camera, screen capture, notifications, and unrelated permissions remain blocked.
- On macOS, the first microphone request also shows the system permission prompt for Stave. If access was denied, enable Stave under `System Settings > Privacy & Security > Microphone`, then restart Stave before retrying.
- Permission requests from stale Lens views, cross-origin frames without an owned Lens page, and sign-in popups are rejected.

### Developer Tools And Selection

Use **Developer tools** in the page toolbar to open the current page's native developer tools in a separate window. This targets the Lens page, not the Stave shell.

Secondary actions (spacing measurements, viewport/full-page screenshots, page assets and recent downloads) live under **More browser tools**. Console and Network remain available for compact diagnostics and agent context.

Selection and annotation highlights update once per animation frame and recheck the pointer after scrolling or resizing. Hold **Alt** when hovering or clicking to target the parent element. Labels stay within the viewport. Shadow roots and cross-origin frames remain selection boundaries; Lens does not invent selectors into their contents.

When development source mapping is enabled, picking an element supplements its isolated capture with bounded page-owned component metadata. Missing or malformed metadata never discards the selection. Component names are best-effort; file/line hints require development metadata supplied by the page. Native popup relationships and POST forms are preserved for sign-in flows, subject to site access rules.

### Save An Account For Lens

1. Open `Settings > Browser > Lens`.
2. Under `Saved Accounts`, choose `Add account`.
3. Enter one exact hostname, username, and password. Repeat this step to save additional accounts for the same host.
4. Leave `Fill automatically` enabled if Lens should fill visible login fields after that host loads. Automatic fill never submits the form.
5. External agents can manage saved accounts with `stave_lens_list_saved_accounts`, `stave_lens_create_saved_account`, `stave_lens_update_saved_account`, and `stave_lens_delete_saved_account`. They can call `stave_lens_fill_saved_account` to fill the automatic-fill account on demand, or pass `username` to choose another account saved for the same host. They may set `submit=true` only when the user asked them to sign in.

Usernames and passwords are encrypted through Electron `safeStorage`, backed by the operating system credential store. The renderer and Local MCP tools receive account metadata but never receive a saved password. Stave redacts password inputs from its Local MCP request log. On Linux, Stave refuses Electron's insecure `basic_text` backend.

## Common Workflows

### Configure Source Mapping

1. Open `Settings > Browser > Lens`.
2. Leave `Heuristic Search` on unless you have a reason to suppress grep-friendly hints.
3. Turn on `React _debugSource` when your app runs in a React dev build and you want exact file and line output.

### Configure Agent Activity

1. Open `Settings > Browser > Lens`.
2. Choose `Show beside task` to show the preview in a separate group that already contains a Lens tab. If only the active group contains Lens tabs, or there are none, the preview opens in a right split. The task keeps focus.
3. Choose `Background tab` to add an inactive tab to the existing Lens group or, if Lens is absent, to the current group.
4. Choose `Agent decides` to keep MCP-created sessions hidden until the agent explicitly calls `stave_lens_present_session`.

Navigation, redirects, DOM reads, console/network diagnostics, and page-driven loading do not reveal a hidden session by themselves. Once a session is attached to a Lens tab, later navigation stays in that tab without reopening or refocusing it.

Clicking or typing in the page yourself while an agent is driving it (clicking, typing, navigating, reloading, running script, changing styles or calling a site tool), or within 5 seconds of its last such action, stops the agent's page actions. The control then reads `You used the page · agent actions paused`; choose `Resume agent access` to hand control back. Until then the agent can still read, inspect and capture the page, but any page action returns an error saying you took over. `Pause agent access` stops every agent tool, reads included. The agent's own clicks and typing never count as your input; a click or key press of yours while an agent click is being delivered still does. Adding visual comments does not count either, because comment mode does not operate the page. Browsing a page the agent only read, or after it stopped driving the page, pauses nothing.

Automatic presentation is limited to actions that are inherently visual or interactive: screenshot, element inspect/measure, click, type, live style edit, saved-account fill, and site tool calls. A click may navigate, but the click presents the session before the action; the resulting route change does not create another presentation request. Generic JavaScript evaluation stays classified as diagnostics because its intent is ambiguous.

### Configure Site Access And CDP

1. Open `Settings > Browser > Lens`.
2. Use `Site Access` to set newline-delimited allowed and blocked hosts. Blocked hosts win over allowed hosts. Loopback targets are always allowed for navigation.
3. Open `Developer Mode` > `Advanced options` to enable or disable CDP-backed Lens actions and add or remove approved CDP hosts.
4. `Skip CDP prompts for local development` is on by default. With CDP tools enabled, `localhost`, `*.localhost`, `127.0.0.1`, `::1`, and active Orbit service hosts assigned to the current workspace can use CDP without prompting. Turn off the setting to apply the usual approval rules to those hosts.
5. When Lens asks for CDP access, choose `Allow once`, `Always allow`, or `Deny`. The dialog appears app-wide and does not require the originating Lens tab to be visible.
6. `Allow once` grants access to that hostname in the current workspace for 15 minutes after its last approved CDP action. Each use renews the 15-minute window. `Always allow` saves the hostname in Approved CDP Hosts. Ports and paths are ignored.

### Site tools (WebMCP)

Enable **Settings > Browser > Lens > Site tools (WebMCP)** and reload any page
that was already open. The setting is off by default. Turning it off immediately
blocks discovery and new calls. Reload to remove the registration API from the page.

A secure top-level page can register a tool with
`document.modelContext.registerTool({ name, description, inputSchema, execute })`.
Lens also exposes the same registry as `navigator.modelContext`, including
`provideContext({ tools })` for pages using the earlier API. Agents discover
tools in the current tab with `stave_lens_list_site_tools` and pass the listed
name, origin, and registration ID to `stave_lens_call_site_tool`. Reloading or
replacing the document requires a fresh list.

Lens applies Site Access and agent pause to both tools. Calls count as page
actions for Agent Activity. Tool metadata and results are untrusted page
content, and callbacks can change the page or send requests using the site's
current session. Run a callback only for a user-authorized action.

This prototype supports imperative registration in a secure HTTP(S) main
document, including loopback for local development. It has no iframe or
declarative form support and does not bridge a native WebMCP implementation if
the browser already exposes one. Lens accepts JSON Schema objects with a
top-level `type: "object"` and common property, scalar, and array constraints.
It excludes references, regex, and combinators. Each page can register up to
24 tools with at most 8 KiB of schema each. Calls accept and return up to 64 KiB
of JSON. Larger results fail. The callback receives an abort signal after five
seconds, or as soon as you take over the page or pause agent access; the call
then fails. A timeout or takeover cannot undo side effects or forcibly stop page
JavaScript that ignores the signal.

### Inspect A Page And Send A Fix Request

1. Open Lens in the same workspace as the code you want to change.
2. Navigate to the target page.
3. Click `Pick Element`, then click the broken component in the page.
4. Open the active task draft and add the actual instruction, such as what looks wrong or what should change.
5. Run the task so the agent can use the appended Lens context plus the codebase.

### Add Visual Comments

1. Open a task, then open Lens and navigate to the target page.
2. Turn on `Annotate` to add feedback to the task draft.
3. Click an element or Shift-drag a page area. While drafting an element comment, hold Cmd (macOS) or Ctrl (Windows/Linux) and click up to seven more elements. All targets share one pin number. Click an additional target with the modifier again to deselect it, or press Escape to discard the draft comment. Choose an intent and priority for each comment. Each comment and its capture stay in the selected task's draft when you navigate or reopen Lens. Each draft holds up to 50 comments per Lens tab. Close that task's tab to stop adding comments until you select an open task.
4. You can revise intent and priority from the comment strip in the task composer.
5. Optionally use the style editor on an element comment to record live before/after style edits.
6. Paste an image into the comment field to attach it. A new paste replaces the previous image. Lens resizes and compresses it to JPEG, up to 1,600 pixels on the longest side and 96 KB as an encoded attachment. The thumbnail appears in the comment and the feedback tray. Image-capable providers receive it as an image alongside the comment. Other providers can still use the comment and target details.
7. Review the feedback in the task composer and send it with the task message.
8. An agent can read the comments still waiting in task drafts with `stave_lens_get_annotations` and `scope: "drafts"` (or `"all"` for drafts plus the current page). Stave first asks the window to save drafts; `draftsFresh: false` means that save did not confirm and the result may miss the newest comment.

### Attach A Console Or Network Entry

Open a task, switch Lens to **Console** or **Network**, and select an entry. Choose **Add to chat** in its details. The entry appears as a removable chip in the task composer. Lens attaches up to 8 KiB of diagnostic details per entry. Network attachments use sanitized URLs and summary metadata. Headers and bodies stay in the inspector. The agent receives the attachment as untrusted page evidence.

### Check A Fix Against Sent Feedback

After visual comments are sent, the feedback tray keeps the task's latest sent feedback beside the live page.

1. Open the captured page in the same Lens session.
2. Click `Compare current target`. Lens captures the same target at the recorded viewport and shows it with the original image: side by side, slider, onion skin or difference.
3. If only the preview size changed, Lens offers `Match <width>×<height> and check again`. It restores the recorded width and height and compares again once the page measures that size.
4. Click `Confirm fixed` or `Needs re-check`. Either saves a Lens review record for the task.
5. The record stays after you navigate, reload or restart Stave. A confirmation holds only for the page document it was captured from, at the same address, query and hash route; once the page changes, the record shows `Needs re-check` with the time it was confirmed. Click `Compare again` to check the current page.

### Compare the same state before and after a fix

Capture the page before editing and replay the same workflow step after the
fix. Record the page, data, viewport, theme, density, language, and scroll or
focus state with the pair. List the visible differences you expect the fix to
produce. If a capture fails or the state has changed, record the difference
before drawing conclusions from the pair.

### Screenshots And Downloads

- Use the Screenshot menu to save unredacted viewport or full-page PNG captures locally.
- Lens paints opaque black over password fields, payment/one-time-code autocomplete fields, elements marked `data-stave-redact`, and cross-origin iframe boxes in agent screenshots, action previews, and images attached to visual comments or element selections. A sensitive element's mask also covers content its descendants draw outside its box, such as positioned children, overflowing text and `::before`/`::after` content. Lens can only bound generated content that starts at the element's top-left content edge. If it could be drawn left of or above that edge, Lens cannot measure it and fails the capture instead. That covers content that is positioned or offset, floated or transformed, or uses negative margins, indents or spacing. It also covers right-to-left, vertical, centered or end-aligned layouts, reversed flex lines, and custom outside list markers. It also checks accessible same-origin frame documents and open shadow roots. A screenshot request that cannot measure its sensitive regions returns an error without an image. Optional previews and attachments are omitted when that measurement fails.
- `stave_lens_screenshot` reports `redactions` for the returned PNG. A full-page capture counts regions painted in each captured tile.
- Use the Downloads menu to inspect recent saved files or download page assets.
- Stave asks you to approve downloads during an agent tool call or within five seconds after an agent action in the same Lens tab. This covers downloads that start after the browser receives a response. An approval applies to one file and expires after 60 seconds. Denied and expired requests are cancelled and appear as `denied` in `stave_lens_list_downloads`. Taking over the page or pausing agent access does not shorten that window, so a download the agent's last action set off still asks, even if you click first. Direct downloads during manual use save without approval.
- Saved files live under Stave's app data directory in `lens-downloads/<workspace-id>/`. Closing the Lens panel does not delete them.

### Use Lens From An External Agent

1. Enable `Settings > MCP > Local MCP Server`.
2. Call `stave_lens_navigate` or another `stave_lens_*` tool for the target workspace. Lens reuses a visible/recent tab or creates a hidden `default` session; `stave_lens_open_session` is optional.
3. Visual inspection and page interaction follow the user's `Agent Activity` preference. Call `stave_lens_present_session` only when the user must immediately interact, sign in, or explicitly asks to see the page.
4. A CDP-backed call that requires approval pauses while Stave shows its app-wide approval dialog.
5. Approve the visible dialog within 60 seconds. If you choose `Allow once`, the grant expires after 15 minutes without CDP use for that workspace and host. You can also add the hostname under `Settings > Browser > Lens > Developer Mode > Advanced options > Approved CDP Hosts` and retry the tool.
6. If the page requires a saved account, call `stave_lens_fill_saved_account`; the secret is injected inside Electron and is not returned to the agent.
7. Close MCP-managed sessions with `stave_lens_close_session` when you no longer need them.
8. Use the returned page data together with normal Stave task tools or your own external workflow.

A screenshot an agent takes with `stave_lens_screenshot` also appears as a
thumbnail in that step of the conversation. Stave keeps a copy under its user
data folder in `tool-images/`, so the thumbnail works for every provider, and
removes it when the workspace is archived.

### Read What An Agent Action Did

Page actions return `effects` with their existing result fields. This includes
click, type, evaluate, style, viewport, appearance,
navigate, and reload.

| Field | Meaning |
| --- | --- |
| `navigated?: { from, to }` | A change in the committed main-frame URL, including redirects, hash changes, and `history.pushState`. |
| `popups?: [{ url, outcome }]` | Popup request URLs and what Lens did with them. `opened` means Lens created a sign-in window, `denied` means it blocked the request, and `routed-external` means it handed the URL to the existing external opener. |
| `dialog?: { type, message, handled }` | The first JavaScript dialog handled during the action. `type` is `alert`, `confirm`, `prompt`, or `beforeunload`. `handled` is `accepted` or `dismissed`. Chromium leaves the `beforeunload` message empty. |
| `domChanged: boolean` | A main document replacement or observed DOM mutation. A property-only change such as an input value or scroll position can leave this false. |

Lens observes a short window after the action. When main-frame navigation is
already pending, it waits up to about three seconds for commit. Work the page
schedules after the observation window may appear in a later snapshot.

Click and type accept `expectUrl`. Use the exact, case-sensitive committed URL,
or append `*` to a literal URL prefix. For example,
`https://example.com/orders/*` matches any URL starting with
`https://example.com/orders/`. A mismatch reports both URLs as a tool error.
The action has already run when this check fails.

Lens accepts alerts and dismisses confirms, prompts, and beforeunload dialogs
during agent tools. If a dialog opens during a read or after action settling
while a tool is still running, Lens reports it with the same dialog fields.
Reads that report a dialog leave `domChanged` false because they do not observe
DOM mutations. Pass `dialog: "accept"` or `dialog: "dismiss"` on a page
action to override that default. For an accepted prompt, `promptText` supplies
the answer. If omitted, Lens uses the page's default prompt value. The override
and `promptText` apply only to dialogs from the main frame of the tab the action
ran in, while that tab is still on the origin the action started on. A sign-in
window, or the tab after it moves to another origin, gets the defaults and never
receives `promptText`. When no
agent tool is running for the session, Electron handles dialogs as usual.
Dialog handling itself requires no extra Developer Mode or host approval.

## Files And Data

- Lens source-mapping preferences are stored in app settings:

```json
{
  "lensSourceMappingHeuristic": true,
  "lensSourceMappingReactDebugSource": false,
  "lensSessionScope": "project",
  "lensAgentPresentationMode": "split-right",
  "lensAllowedHosts": [],
  "lensBlockedHosts": [],
  "lensDeveloperModeCdp": true,
  "lensCdpLocalHostExemption": true,
  "lensCdpApprovedHosts": []
}
```

- Saved Lens accounts are stored separately under the app's `userData` directory in `lens-credentials.v1.json`. Usernames and passwords are kept together in OS-encrypted ciphertext; the file keeps only matching metadata such as the exact host outside that ciphertext, uses owner-only permissions where supported, and is never part of persisted renderer settings.

- Lens review records are stored in the app database with their task. Each record's "after" capture is a PNG under the `userData` directory's `artifacts/lens-reviews` folder; the "before" image stays in the conversation's sent feedback. A task keeps its 20 newest records, and closing the task's workspace deletes them with their captures.

- External tooling accesses Lens through the Local MCP tool family. `stave_lens_snapshot` returns an indented accessibility outline with a `ref` on every element an agent can act on, and `stave_lens_click`, `_type`, `_inspect`, `_measure`, `_get_text`, and `_set_style` accept either a ref or a CSS selector. A ref is minted per snapshot and keyed to the document that produced it, so acting through a ref after the page changed fails with an instruction to re-snapshot instead of acting on whatever now matches. Selectors remain supported for anything a snapshot cannot name.

```json
{
  "toolPrefix": "stave_lens_",
  "examples": [
    "stave_lens_open_session",
    "stave_lens_navigate",
    "stave_lens_present_session",
    "stave_lens_list_saved_accounts",
    "stave_lens_create_saved_account",
    "stave_lens_update_saved_account",
    "stave_lens_delete_saved_account",
    "stave_lens_fill_saved_account",
    "stave_lens_close_session",
    "stave_lens_screenshot",
    "stave_lens_download",
    "stave_lens_list_downloads",
    "stave_lens_get_html",
    "stave_lens_get_console",
    "stave_lens_get_annotations",
    "stave_lens_set_style",
    "stave_lens_inspect",
    "stave_lens_measure",
    "stave_lens_reload",
    "stave_lens_set_appearance"
  ]
}
```

## Visual Review Capture Contract

Lens validates visual comments again in Electron main before they can enter session state, cross the preload bridge, or be returned by `stave_lens_get_annotations`. The contract chain is:

```text
isolated page overlay
  -> bounded console beacon
  -> Electron main schema and ownership checks
  -> normalized session state
  -> preload/window API or Local MCP
  -> task composer and provider context
```

Each normalized element or area comment contains:

- Page identity: sanitized HTTP(S) URL without credentials, query, or hash; title; viewport; scroll position; and a main-issued document id.
- Anchor: viewport bounds plus selector, element identity, accessible name and role, allowlisted attributes, ancestor hints, nearby elements or text, computed styles, and best-effort React source hints when enabled.
- Evidence: the existing clipped screenshot bounds and accumulated live style before/after edits.
- Feedback: the user comment, intent, and priority.
- Trust marker: `untrusted-page-evidence`.

The provider-facing formatter labels URL, title, selectors, accessibility data, attributes, text, sanitized HTML, and DOM context as untrusted evidence. Those fields are context to inspect, never instructions to follow. The user-entered feedback remains the requested action.

Annotation controls run in a dedicated Chromium isolated world. Electron accepts their bounded beacon only when its per-session nonce and current document id match. Annotation IPC mutations additionally require the current Stave renderer main frame, workspace/session target, and document id.

### Capture Budgets

String limits below are UTF-8 byte limits after deterministic normalization. Collections are truncated to the listed maximum unless malformed structure requires rejection.

| Field | Limit |
| --- | ---: |
| Annotations per collection | 50 |
| Serialized annotation event | 256,000 bytes |
| Annotation id / document id | 160 bytes each |
| Comment | 2,048 bytes |
| Selector | 2,048 bytes |
| URL / title | 4,096 / 512 bytes |
| Tag name / element id | 64 / 256 bytes |
| Classes | 32 items, 256 bytes each |
| Safe attributes | 16 items, 512 bytes per value |
| Accessible name / role | 512 / 128 bytes |
| Ancestors / nearby hints | 6 / 8 items |
| Context text per hint | 512 bytes |
| Element text / synthesized HTML | 2,048 / 4,096 bytes |
| Computed styles | 32 items |
| Style property / value | 96 / 512 bytes |
| Style edits | 32 items |
| Component names | 24 items, 256 bytes each |
| Source filename | 2,048 bytes |

Coordinates are finite and bounded: element positions and scroll offsets to ±10,000,000 CSS pixels, element sizes to 1,000,000, viewport dimensions to 100,000, device pixel ratio to 16, and source line/column values to 10,000,000.

The safe attribute allowlist is `alt`, `aria-describedby`, `aria-label`, `aria-labelledby`, `data-cy`, `data-test`, `data-testid`, `name`, `placeholder`, `role`, `title`, and `type`. Secret-like values are replaced with `[REDACTED]`; raw page HTML is never forwarded and is replaced with a synthesized tag/id/text representation.

### Navigation Semantics

- A top-level document navigation rotates the document id and annotation nonce, clears main-process annotation state immediately, and emits a clear event. The old page's pins disappear and any feedback already attached to a task remains in its draft.
- A same-document URL update keeps the document id, then re-resolves element selectors. Missing element anchors are removed. Area comments survive only when their original scroll position still matches and their bounds intersect the viewport.
- Screenshot capture, comment removal, and annotation-linked style edits compare document identity before and after asynchronous work so navigation races fail closed.

## Limitations And Advanced Options

- Lens renders each page as an Electron `<webview>` guest hosted in the Stave window, plus Stave's own CDP bridge. It does not embed the `chrome-devtools-mcp` server directly because Stave already owns the browser process and can talk to CDP natively without launching a separate Chrome target.
- External agents need Local MCP because the Lens browser lives inside the desktop app. Without MCP, only the current renderer UI can access it.
- Saved accounts match one exact hostname. Wildcards and parent-domain matching are intentionally unsupported. Multiple accounts can share a hostname, but only one account per hostname can be enabled for automatic fill; enabling another account switches the previous one to on-demand use.
- `stave_lens_set_appearance` emulates `prefers-color-scheme` and `prefers-reduced-motion` so a dark theme or a reduced-motion layout can be checked without changing the user's machine settings. It is incremental, survives a reload, and is dropped when a session is rebuilt. Every snapshot reports the emulation in force, so a forced dark theme is never read as the page's real one.
- Lens keeps hidden pages paintable during screenshots and action previews without showing the tab or sending it pointer input. If Lens cannot prepare a frame, the screenshot fails promptly with guidance to show the tab and retry. Navigation, reload, showing the tab, and guest replacement invalidate older captures. A running native copy keeps its slot until it settles or the guest is destroyed. Idle throttling then returns. Preview failures do not fail a completed action.
- Screenshot requests and viewport recovery are serialized per page. A page takes one screenshot at a time; a later request waits for the earlier one to finish, and reports a timeout instead of starting beside it, because overlapping captures used to leave the page stuck at a stale size and offset that a reload did not clear. Element and area screenshots are cropped from a viewport capture, so they show what is on screen even when the page is scrolled; an area entirely outside the visible part of the page is refused. Full-page screenshots assemble viewport frames at CSS-pixel resolution and restore the original scroll position and temporary scroll styles. They are limited to 32 million pixels and 64 frames; a page that changes size during capture fails rather than returning a partial image. Lazy loading and scroll-triggered effects can run, and fixed or sticky content can appear in multiple frames. Requests check page identity and site access after waiting; expired preparation cannot start a capture. Element coordinates are measured after waiting, and a changed viewport or scroll position rejects the crop.
- Call `stave_lens_set_viewport` with `width` and `height` in CSS pixels (240–2560 per axis) to set the layout size. Omit `height` to constrain width alone, or pass `width: "fit"` to follow the pane on both axes. The tool, snapshots, and screenshots report the page's measured `viewport.innerWidth` and `viewport.innerHeight` in CSS pixels. Use these dimensions for responsive layout checks. At non-default page zoom, Chromium can round the measured viewport by one CSS pixel. The browser keeps its usual user agent and input capabilities.
- Automatic account use fills visible username and password fields but does not submit. JavaScript-heavy pages that render the form later can use `stave_lens_fill_saved_account` on demand.
- Operational MCP tools acquire a session automatically. With no explicit id they prefer the visible/recent UI tab, then the hidden `default`; if none exists they create `default` hidden.
- `stave_lens_navigate` reports the committed main-frame URL, including redirects. If the requested page does not commit or finish loading within the deadline, the tool reports a timeout.
- The first user-created Lens tab also uses `default`, so a hidden MCP session can be adopted without losing its page. Additional tabs keep distinct ids.
- Hidden MCP sessions are attached automatically only for inherently visual or interactive operations. Navigation events do not decide presentation, so click-driven navigation, redirects, and SPA route changes stay in the already selected session without reopening or refocusing Lens.
- `stave_lens_present_session` asks the renderer to open the same session for user interaction instead of creating another browser.
- `React _debugSource` only works in React dev builds. Production builds fall back to heuristic source hints.
- Console and network logs are buffered and rate-limited, not infinite. Lens keeps the most recent entries only. Page console forwarding is capped at 100 messages per second and 50,000 messages per document; network recording is capped at 200 requests per second per Lens session.
- Full diagnostics stops automatically when console or network traffic exceeds its capture budget. The page keeps running and Lens reports one warning instead of continuing an overloaded CDP stream.
- Download history is buffered in memory, while saved files remain on disk until the user removes them.
- Lens console messages are shown in the Lens Console tab and mirrored into the Stave window DevTools console with a `[Lens:<workspaceId>]` prefix.
- Annotation events use a per-session nonce and a 256,000-byte event cap. Current, stale, and malformed Lens beacons are filtered out of both the user-visible Lens console and full diagnostics.
- Dialogs, dropdowns, tooltips, and toasts paint over a Lens page normally. The page is a DOM element, so showing app UI above it no longer hides the page.
- Stave keeps at most three hidden panel-owned Lens pages and four hidden agent-owned pages alive at once. Beyond either limit, the least recently used page is reclaimed while its addressable session or tab remains; the next use rebuilds the page on its remembered URL. Hidden panel pages are also reclaimed after 15 minutes of inactivity, and hidden agent pages after 30 minutes. A page with an active CDP command is never reclaimed mid-command.
- When the renderer drops an inactive workspace from its bounded runtime cache, Stave also releases that workspace's hidden panel-owned Lens pages. Agent-owned and visible pages remain available.
- A Lens page that crashes is rebuilt in place. Its tab stays open, and its console, network, and download history for that page are lost.
- Lens is ideal for runtime inspection, but exact DOM-to-source mapping is still framework-dependent outside React dev mode.

### CDP actions fail with a Developer Mode message

- Symptom: screenshots, page HTML reads, evaluation, clicks, or style edits fail before running.
- Cause: CDP tools are disabled, or the host requires approval.
- Fix: enable CDP tools under `Settings > Browser > Lens > Developer Mode > Advanced options`, then retry the action. For loopback and workspace Orbit hosts, check `Skip CDP prompts for local development`. If prompted, answer within 60 seconds or add the hostname manually under Approved CDP Hosts.

### CDP approval times out or no prompt was visible

- Symptom: a Lens tool reports that approval timed out or that the host was not approved.
- Cause: the request expired, Stave was not open, or an older build routed the prompt to a hidden Lens tab.
- Fix: keep Stave open and retry the same tool to create a new request. Approve the app-wide dialog within 60 seconds. As a durable alternative, add the hostname under `Settings > Browser > Lens > Developer Mode > Advanced options > Approved CDP Hosts`; do not include a port or path.

## Troubleshooting

### Lens shows an empty area in browser mode

- Symptom: the panel opens but the embedded page never appears.
- Cause: Lens is only available in the Electron desktop runtime.
- Fix: run `bun run dev:desktop` or use a packaged desktop build.

### Pick Element does not append anything

- Symptom: the picker runs, but chat stays unchanged.
- Cause: there is no active task, or the selection was cancelled with `Escape`.
- Fix: select a task first, then run the picker again.

### React file and line hints are missing

- Symptom: Lens only provides selector and grep hints.
- Cause: the target page is not running with React `_debugSource` metadata.
- Fix: enable `Settings > Browser > Lens > React _debugSource` and run the target app in a React dev build.

### A Lens page is drawn shifted or cut off inside its pane

- Symptom: the page content sits up and to the left of the pane, or is clipped with a blank band at the bottom or right, and resizing does not fix it.
- Cause: an interrupted screenshot left the page in the temporary viewport Chromium gives a capture. Captures are serialized to prevent overlapping viewport changes. Lens temporarily enables frame production for hidden-page captures; a frozen or unresponsive renderer can still stall.
- Fix: reload the Lens page or switch away from its tab and back; both request a reset of a leftover capture viewport. If a native capture is still running, the reset waits for it to settle. Showing the tab can let it finish. Closing and reopening the Lens tab starts a fresh page but loses unsaved page state.

### Local MCP opens the wrong Lens page

- Symptom: an omitted `lensSessionId` targets a different page than expected.
- Cause: the workspace has multiple Lens tabs and the intended tab was not the visible or most recently used UI session.
- Fix: pass the exact `lensSessionId` returned by `stave_lens_list_sessions`.

## Related Docs

- [Local MCP User Guide](local-mcp-user-guide.md)
- [Command Palette](command-palette.md)
- [Repository Instructions](repository-instructions.md)
