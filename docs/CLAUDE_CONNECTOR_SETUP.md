# Connect Claude (claude.ai, Desktop, mobile) to Everyone Presentation Studio

For: the Claude organization owner (once), then every Everyone employee (one click each).

In the Studio, the same steps are in the app: on a new project choose **Build it with Claude**, then **Claude is not connected yet** (`/projects/:id/start?step=claude&claude=setup`). The page shows the production server URL and the client ID, each with a copy button.

## 0. Individual Claude account (Pro or Max) — add the connector yourself

This is how the Studio is tested now (owner, 2026-12-06).

1. In Claude, open **Settings → Connectors** and choose **Add custom connector**.
2. Fill in the same fields as in the table in section 1: Name, Remote MCP server URL (always `https://everyone-presentation-pilot.vercel.app/mcp`, also when you opened the guide on staging or slides), and **Advanced settings → OAuth Client ID**. Leave the secret empty.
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
