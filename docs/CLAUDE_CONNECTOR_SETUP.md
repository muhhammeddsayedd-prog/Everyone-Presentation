# Connect Claude (claude.ai, Desktop, mobile) to Everyone Presentation Studio

For: the Claude organization owner (once), then every Everyone employee (one click each).

In the Studio, the same steps are in the app: on a new project choose **Build it with Claude**, then **Claude is not connected yet** (`/projects/:id/start?step=claude&claude=setup`). The page shows the production server URL and the client ID, each with a copy button.

## 0. Individual Claude account (Pro or Max) — add the connector yourself

This is how the Studio is tested now (owner, 2026-12-06).

1. In Claude, open **Settings → Connectors** and choose **Add custom connector**.
2. Fill in Name, Remote MCP server URL and **Advanced settings → OAuth Client ID** for the site you want. Leave the secret empty. Each site has its own client ID; the in-app guide on each site shows its own pair.

   | Site | Remote MCP server URL | OAuth Client ID |
   |---|---|---|
   | Production | `https://everyone-presentation-pilot.vercel.app/mcp` | `b5c75c25-bda1-41a4-a0bd-d4d139e26931` |
   | Staging | `https://everyone-presentation-staging.vercel.app/mcp` | `423a9ddf-46a7-4915-a3c8-6be5d8eaf966` |
   | Slides preview | `https://everyone-presentation-slides.vercel.app/mcp` | `f35e9c7f-1521-49da-b76c-11a04f6ec130` |

   A URL with another site's client ID, or no client ID at all, fails with "Couldn't register with … sign-in service".
3. Choose **Connect**, then follow section 2 from step 2.

## 1. Organization owner — add the connector once

1. In Claude, open **Settings → Organization settings → Connectors** (Team or Enterprise plan).
2. Choose **Add custom connector**.
3. Fill in:

   | Field | Value |
   |---|---|
   | Name | `Everyone Presentation Studio` |
   | Remote MCP server URL | `https://everyone-presentation-pilot.vercel.app/mcp` |
   | Advanced settings → OAuth Client ID | `b5c75c25-bda1-41a4-a0bd-d4d139e26931` |
   | Advanced settings → OAuth Client Secret | leave empty (public client with PKCE) |

4. Save. The connector is now available to everyone in the organization.

## 2. Each employee — connect

1. In Claude (web, Desktop or mobile), open **Settings → Connectors**. Find **Everyone Presentation Studio** and choose **Connect**.
2. Sign in with your **@everyone.film** Google account if asked.
3. The Studio consent page shows your account and two lines:
   - **openid**: identify your account.
   - **offline_access**: stay connected until you disconnect.

   Choose **Approve connection**.
4. Back in Claude, turn the connector on in a chat (the tools menu), then ask, for example: "List my Everyone projects."

Claude acts as you. It can only see and change what your own Studio account can. If the consent page says your account has no Studio access, ask a Studio administrator to add you.

## Good to know

- One connector works for claude.ai on the web, Claude Desktop and the Claude mobile apps. They all use the same callback.
- To disconnect, use **Settings → Connectors → Disconnect** in Claude. Signing out of the Studio also ends the connection.
- Claude Code keeps its own separate connection: see [HOSTED_MCP_CONNECTION.md](HOSTED_MCP_CONNECTION.md).
- Files from chat: custom connectors cannot receive files attached in a chat (a Claude limitation). Share a Google Drive or Dropbox link instead, or ask Claude for the Studio upload page and drop the file there.

## For administrators (technical reference)

- **OAuth server:** the central Supabase Auth OAuth 2.1 server (`https://pyibofyctwnqpvktepse.supabase.co/auth/v1`).
- **Client:** public PKCE client `b5c75c25-bda1-41a4-a0bd-d4d139e26931`, redirect `https://claude.ai/api/mcp/auth_callback`.
- **Where the client is approved:**
  - in the binding table `eps.mcp_oauth_resources`;
  - in the `MCP_AUTH_CLIENT_IDS` environment variable, together with the Claude Code client `f2acafd5-…`.
- **Scope:** Claude asks for `openid offline_access`. Migration m56 lets the consent binding accept exactly that pair as well as `openid`.
- **Turning it off:** set the binding row's `enabled` to false, or remove the ID from `MCP_AUTH_CLIENT_IDS`. Claude Code is unaffected either way.

### Staging and slides (2026-12-06)

- A client may have exactly one enabled binding, so each host has its own public PKCE client: staging `423a9ddf-…` → `https://everyone-presentation-staging.vercel.app/mcp`, slides `f35e9c7f-…` → `https://everyone-presentation-slides.vercel.app/mcp` (created and bound with `create-claude-ai-host-client.mjs` / `bind-claude-ai-host-client.mjs` in the owner tooling).
- Supabase sends every authorization to the production consent page. Production's `MCP_CONSENT_DELEGATES` (Production only, `clientId@https://host/mcp,…`) lets that page try those resources after its own; the database accepts only the client's bound resource. Production's MCP server still accepts only its own clients.
- Every staging and slides deploy needs, besides `APP_BASE_URL`: `--env MCP_RESOURCE_URL=<origin>/mcp --env MCP_AUTH_CLIENT_IDS=<host client>` and `--build-env NEXT_PUBLIC_CLAUDE_CONNECTOR_URL=<origin>/mcp --build-env NEXT_PUBLIC_CLAUDE_CONNECTOR_CLIENT_ID=<host client>`. Without them `/mcp` answers 503 `MCP_AUTH_CONFIGURATION_REQUIRED` (the shared Preview `MCP_RESOURCE_URL` is production's).
