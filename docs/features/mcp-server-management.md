# MCP Server Management

Stave manages native MCP server configuration from `Settings > MCP` for Claude,
Codex, Cursor, and Kiro. Cursor/Grok and Kiro tasks run through ACP and retain
their own user or workspace MCP files.

Cursor and Kiro appear here (their status columns, `Add to` buttons and
installation targets) only once that provider is set up: its CLI is installed
and signed in. The native manager reads their MCP files after setup. Claude and Codex
always appear. If the CLI is installed where Stave does not look, set its path in
the **Not installed** row of `Settings > Accounts`.

OpenCode reads its own `mcp` configuration (`opencode mcp`) and receives
servers from the Stave shared list and Stave Local MCP. It does not receive
the automatic Claude and Codex file-backed projection used for Cursor and
Kiro. Use the OpenCode CLI to sign in to OpenCode-native OAuth servers.

## Shared With All Providers

Open **Settings > MCP > Shared with all providers**. Add a stdio command or
a Streamable HTTP URL with optional static headers. For stdio, supply arguments
as a JSON array and environment variables as a JSON object. Static headers
also use a JSON object. Stave encrypts the connection configuration with the
OS keychain. The saved list shows names, transport, and session status.

Use **Import from…** to read Claude, Codex, Cursor, or VS Code configuration,
then select the servers to copy. Stave reads user and available workspace
configuration, including VS Code's `.vscode/mcp.json`. Codex import uses the
App Server's effective configuration for the active workspace. Common
environment references in import files are resolved from Stave's environment
or login shell when a session opens. Editor-specific inputs and OAuth
configuration appear as unsupported candidates. Install and sign in to OAuth
servers through their provider controls. A remote URL alone cannot tell Stave
whether its server requires OAuth.

Enable, disable, or remove servers in the shared list. The next session
configuration reflects the change in Claude, Codex, Cursor, Kiro, and OpenCode.
The provider's own definition takes priority when its name matches, including
a disabled native entry. If Stave cannot read the native configuration or resolve
a shared server's credentials, it skips the affected shared entries. Use
**Refresh session status** to see what was included or skipped in each
provider's last session. Inclusion describes the session configuration.
Connection and authentication results belong to the provider.

The shared list applies to Stave's primary agent sessions. Source files,
standalone terminals and isolated analysis retain their own configuration.
The dedicated Stave Local MCP controls manage the Stave tools. Disabling a
shared copy leaves the source server and existing provider-specific loading
rules in place.

## Provider Targets And Sharing

A single add or share action can write provider-native copies of the same
server.

- `Add server` offers Claude, Codex, Cursor, and Kiro as installation targets.
- `Add to Claude`, `Add to Codex`, `Add to Cursor`, and `Add to Kiro` copy a safe,
  renderer-visible description into a missing provider.
- Claude supports `user`, `project`, and `local repository` scopes.
- Codex currently supports `user` scope only.
- Cursor supports `user` and `project` scopes, stored in
  `~/.cursor/mcp.json` and `<workspace>/.cursor/mcp.json` respectively.
- Kiro supports `user` and `project` scopes, stored in
  `~/.kiro/settings/mcp.json` and `<workspace>/.kiro/settings/mcp.json`.
- A Claude local-repository entry becomes a Cursor or Kiro project entry, or a
  Codex user entry, when copied.
- Codex does not accept SSE entries. Cursor and Kiro can store stdio, HTTP, and
  SSE entries natively.

Cursor- and Kiro-native entries are intentionally not reduced to Stave's ACP
projection. Their ACP runtimes load native files directly, which preserves
provider-owned OAuth metadata and authentication state and avoids registering
the same server twice. Compatible
file-backed Claude and Codex stdio/HTTP entries can still be forwarded to a
primary Cursor or Kiro session only when that target has no native entry with
the same name or connector identity. SSE entries are not forwarded through that
shared projection.

If a target-native MCP file is unreadable or contains invalid JSON, Stave fails
closed and injects only its dedicated Local MCP server for that session. It does
not guess that the native routes are absent and silently reactivate a shared
copy.

Provider-hosted account connectors and plugin runtimes expose neither a reusable
MCP URL nor their provider-owned OAuth session. They remain provider-only.
OAuth authentication is never copied between providers; each provider signs in
independently.

Stave's `stave-local-mcp` and `stave-local` entries remain owned by the
dedicated Local MCP controls and cannot be edited or deleted through the
general manager.

## Supported Operations

- list native Claude, Codex, Cursor, and Kiro configurations
- add, edit, rename, copy, or delete a server after reviewing the destination
- write Cursor or Kiro user/workspace `mcp.json` with revision conflict detection
- preserve unrelated JSON keys and unedited servers
- keep credential values out of the renderer, model text, transcripts, and logs
- start provider-native OAuth; for Cursor this runs
  `agent mcp login <server>` with the configured Cursor Agent executable
- show live Claude/Codex status and configuration-level Cursor/Kiro status

Cursor and Kiro Settings rows report that a server is configured, not that a
remote connection has been live-probed. Use each provider's CLI to inspect
authentication and tools.

## Add A Server

1. Open `Settings > MCP`.
2. Select `Add server`.
3. Select one or more provider targets and a compatible scope.
4. Enter a command and arguments for stdio, or a URL for HTTP/SSE.
5. Enter environment-variable names for inherited variables or headers. Never
   enter a credential value.
6. Select `Review change` and inspect every destination, scope, transport, and
   warning.
7. Select `Apply change`.

The connection list refreshes after the native files are written. Cursor and
Kiro read those files in their own runtimes, so targeted changes also affect the
provider outside Stave.

## Cursor Slack Hosted MCP

Use this flow for Slack's hosted MCP endpoint `https://mcp.slack.com/mcp`. Slack
does not support dynamic client registration on that endpoint.

1. Open `Settings > MCP` and select `Add server`.
2. Enable `Cursor`. Disable the other targets unless they also need their own
   native copy. If Kiro is also selected, enter your Slack app client ID in the
   Kiro field; Cursor does not reuse that value.
3. Choose `User` for all workspaces or `Repository` for only the current workspace.
4. Name the server `slack`, choose `HTTP`, and enter `https://mcp.slack.com/mcp`.
5. Leave bearer-token and header fields empty.
6. Review and apply the change. Stave writes Slack's published Cursor MCP client
   ID into Cursor's native `auth.CLIENT_ID`. That identifier is public, not a
   credential.
7. On the `slack` row, select `Sign in` in the Cursor card. Stave runs the
   configured Cursor Agent as `agent mcp login slack`; Cursor opens and owns the
   browser flow and stores its OAuth state separately.
8. Complete consent in the browser, then start a new Cursor task.

Cursor Agent's documented OAuth callback is:

```text
https://www.cursor.com/agents/mcp/oauth/callback
```

If `agent mcp login` reports a `redirect_uri` mismatch, update the Cursor Agent
binary rather than pasting a different Slack client ID. An older Agent callback
(`http://localhost:8787/callback`) is not accepted by Slack's published Cursor
client. A successful Claude or Codex Slack login does not authenticate Cursor.

## Kiro Slack Hosted MCP

Kiro cannot use Slack's published Cursor client ID. Create a Slack app (or reuse
one you already own), copy its OAuth client ID, and register a loopback redirect
URI for Kiro on that app.

1. Open `Settings > MCP` and select `Add server`.
2. Enable `Kiro`.
3. Name the server `slack`, choose `HTTP`, and enter `https://mcp.slack.com/mcp`.
4. Paste the Slack app OAuth client ID into `Slack app client ID`. Stave writes
   it to Kiro as `oauth.clientId`. Never enter a client secret.
5. Review and apply the change.
6. Authenticate with Kiro's own MCP OAuth flow (`/mcp auth` in the Kiro CLI).
   Stave does not copy Slack tokens into the renderer, logs, or transcripts.

Sharing a Cursor Slack entry to Kiro is refused: add Kiro from `Add server` and
enter the Slack app client ID there.

## Other Cursor OAuth Endpoints

Some non-Slack endpoints still require static client metadata that Stave does
not create. Cursor accepts an `auth` object in its native file. Stave preserves
an existing `auth` object during same-transport edits. Add extra fields directly
to the chosen Cursor file, using an environment reference for a client secret:

```json
{
  "mcpServers": {
    "slack": {
      "url": "<slack-mcp-url>",
      "auth": {
        "CLIENT_ID": "<oauth-client-id>",
        "CLIENT_SECRET": "${env:SLACK_MCP_CLIENT_SECRET}",
        "scopes": ["<required-scope>"]
      }
    }
  }
}
```

Set `SLACK_MCP_CLIENT_SECRET` in the environment that launches Cursor Agent,
then use `Sign in` in Stave or run:

```bash
agent mcp login slack
```

Do not put the literal client secret in `mcp.json`, especially in a repository
file. Stave refuses to rewrite a Cursor project file containing a literal
credential-like value.

### Verify and troubleshoot

From the same workspace and environment used by Stave, run:

```bash
agent mcp list
agent mcp list-tools slack
```

Then create a new Stave task, select Cursor and the desired Grok model, and ask
it to list or search Slack through the MCP tools. Existing ACP processes do not
need to be manually edited; each new Cursor task loads the authenticated native
configuration.

If Slack is absent or login fails:

- Confirm the selected scope wrote `~/.cursor/mcp.json` or
  `<workspace>/.cursor/mcp.json`.
- Confirm `Settings > Providers > Cursor` points to the same `agent` executable
  used in the terminal.
- Run `agent mcp list` before retrying `agent mcp login slack`.
- Confirm the endpoint supports Cursor's remote OAuth flow and the callback URL
  above.
- Team-dashboard MCP servers are not available in Cursor ACP mode; use a user or
  workspace native file.
- If Slack exists only as a provider-internal connector and no external MCP URL
  is available, Cursor ACP cannot use it.
- A successful Claude or Codex Slack login does not authenticate Cursor.

## Credential Handling

The editor accepts references rather than values:

- Claude environment and header references use `${ENV_VAR}`.
- Cursor environment and header references use `${env:ENV_VAR}`.
- Kiro environment and header references use `${ENV_VAR}`.
- Codex stdio inheritance uses `env_vars`; remote authentication uses
  `bearer_token_env_var` and `env_http_headers`.

Existing literal environment values, headers, URL query details, command
arguments, and remaining Cursor `auth` / Kiro `oauth` metadata are not returned
to the renderer. Public OAuth client IDs (`auth.CLIENT_ID` and `oauth.clientId`)
are an exception because they are identifiers, not credentials. The UI reports
how many opaque values are hidden. Same-transport edits preserve opaque values
where possible. Renderer-facing diagnostics are
bounded and redact credential-like URL details, bearer values, and token-shaped
assignments.

Claude sessions receive their MCP connection values (remote URLs, headers,
stdio arguments and environment values) in a config file readable only by the
current user, not on the Claude command line or in the Claude process
environment. They therefore do not appear in the system process list, and one
server's credentials are not passed to the other stdio servers or to commands
the session runs. Claude reads the file at startup, and Stave deletes it as soon
as the session reports its first message, when the session ends, or when Stave
exits. A file whose Stave process crashed or was killed is removed the next
time a Claude session starts; files of another running Stave process are kept. Codex, Cursor, Kiro, and OpenCode
receive MCP configuration through their protocol connection to Stave rather
than command-line arguments.

One-click sharing refuses a remote URL with hidden user information, query
details, a fragment, or invalid syntax. Add that destination manually so an
opaque URL cannot cross provider boundaries without review.

Repository-scope Claude, Cursor, and Kiro writes are refused when the destination
contains a literal credential-like value. Replace it with the provider's
environment-reference syntax before editing the file in Stave.

### Variables From Your Shell Profile

A desktop app does not inherit the variables exported in a shell profile such
as `~/.zshrc`. When a configured MCP server references a variable that Stave's
own environment lacks, Stave reads it from your login shell and passes it to the
provider process. For Claude this covers servers in Claude's settings and state
files, the project `.mcp.json`, and the MCP servers of every Claude plugin that
loads for the workspace: the plugin's `.mcp.json` and the servers its
`plugin.json` declares inline or in the JSON files it names. Like Claude, Stave
skips a file that resolves outside the plugin's folder, including through a
symbolic link, unless the link stays inside the marketplace folder the plugin
loads from in place. Claude fills in `${CLAUDE_PLUGIN_ROOT}`,
`${CLAUDE_PLUGIN_DATA}`, and `${CLAUDE_PROJECT_DIR}` itself, so Stave leaves
them alone.

Stave keeps the values it read for the rest of the session. After you add or
change one in your shell profile, select **Refresh** in `Settings > MCP`. Stave
reads the referenced variables again; the Claude status check and every Claude
turn after it use the new value, and a shared Codex App Server started with an
older value restarts once its running turns finish, whichever account's refresh
read the new one. An MCP configuration change,
such as installing, updating, or enabling a plugin, also rereads them before the
next turn. Restarting Stave is not required.

## Safe Writes And Conflicts

Every create, update, and delete is a two-step operation:

1. Stave reads the current native provider configuration and returns a
   sanitized preview with a revision.
2. Apply re-reads the destination and rejects the write if the revision changed.

Claude, Cursor, and Kiro JSON files use atomic same-directory replacement while
preserving the destination's mode. Codex uses its App Server atomic batch-write
operation and then reloads MCP configuration. Unrelated top-level JSON keys and
unrelated server entries are preserved.

If another process changes a provider config after preview, review the change
again rather than overwriting the newer configuration.

For provider sandbox and approval controls, see
[Provider Sandbox And Approval Guide](./provider-sandbox-and-approval.md).
