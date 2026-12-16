# Claude skills for Everyone Presentation Studio

These skills teach Claude to use the Studio's connector well: the right order of calls, the safety rules, and how to recover from errors. They are written for Claude, not for people. The behaviour they describe comes from `docs/MCP_API_AUDIT.md`.

| Skill | Use |
|---|---|
| `everyone-studio` | **Core, always install.** Rules (never invent facts, ask before outward-facing changes), vocabulary, lanes, IDs, idempotency keys, jobs and errors. References: every default tool, errors, glossary. |
| `everyone-studio-start` | New presentation, reading the breakdown, confirming and changing roles. |
| `everyone-studio-casting` | Finding, comparing, adding and placing cast; lanes (Selection → Shortlist → Final); Main/Backup in Final; duplicates; Reviewed. |
| `everyone-studio-slides` | Pictures and frames, hide/show/order, copies, slide wording, readiness check. |
| `everyone-studio-export` | PDF / PowerPoint / Keynote export and checking what the client will see. |
| `everyone-studio-sharing` | Live client links, feedback digest, replies, project invitations. |
| `everyone-studio-files` | Breakdowns, tapes, logos and files from links; the upload page. |
| `everyone-studio-operations` | The 154 atomic operations through find/read/run_operation, the risky-operations list, and a generated catalog. |

The skills need the **Everyone Presentation Studio** connector. Setup is in `docs/CLAUDE_CONNECTOR_SETUP.md`.

**Working instructions:** [PROJECT_INSTRUCTIONS.md](PROJECT_INSTRUCTIONS.md) covers how Claude works with the person: kickoff questions, plans, confirmation checkpoints, progress reports and recommended next steps. The skills cover how to call the tools. Paste the instructions into the custom instructions of the claude.ai project the team uses (or the organisation's instructions).

## Install

**claude.ai, Claude Desktop and mobile:** upload each skill as a zip.
1. Download the zips from `claude-skills/dist/`. Each one holds a single skill folder with `SKILL.md` at its top.
2. In Claude, open **Settings → Capabilities**, make sure Skills are on, and choose **Upload skill**. Do this for each zip, starting with `everyone-studio`. On Team and Enterprise plans an owner can add them once for the whole organisation.
3. Start a chat with the connector on and ask, for example, "Where does the Juice ad presentation stand?"

**Claude Code:**
- **For yourself:** copy the folders to `~/.claude/skills/`.
- **For one repository:** copy them to `.claude/skills/`.

Claude Code can also send `X-EPS-Toolset: full` to see all 173 tools directly (`docs/HOSTED_MCP_CONNECTION.md`). The skills work with both toolsets.

**Agent label (optional).** A team of agents can name itself per connection with the header `X-EPS-Agent: matcher` (or the call's `_meta` `{"eps/agent": "matcher"}`). The label is lower-cased and kept only if it is 1 to 32 of `a-z 0-9 _ -`; anything else is dropped. Without a label, calls are told apart by their MCP session. Every MCP call is timed (tool, duration, result code, project; never arguments or names, kept 30 days) and `read_operation tool_call_report { workspace_id, from?, to? }` returns calls, failures by code and p50/p95 per tool and per agent.

## Keep them in sync with the app

The tool and operation names in the skills are checked against the contracts.

```bash
# after any contract change (needs PyYAML: the main checkout's .venv-skills)
python tools/build_claude_skills_reference.py   # regenerates operations.md and tool-table.generated.md
node tools/check-claude-skills.mjs              # frontmatter, names, read/run pairing, links, completeness
```

Rebuild the zips after editing:

```bash
python tools/package_claude_skills.py   # one zip per skill in claude-skills/dist/, portable paths
```

Each skill is installed on its own, so links in a skill must stay inside its own folder; the check enforces this. When a skill needs another skill, it names it, for example "see `everyone-studio-casting`".
