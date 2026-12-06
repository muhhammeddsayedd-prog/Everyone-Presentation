import assert from 'node:assert/strict';
import test from 'node:test';
import { connectorUrl } from '../../apps/web/components/claude-prompts/connector';

// The claude.ai client may have exactly one enabled resource, so the guide must never show the page's own host
// (slides/staging) — that connector fails at sign-in with "Couldn't register with ... sign-in service".
test('connector guide always shows the bound production MCP endpoint', () => {
  const saved = process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL;
  try {
    delete process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL;
    assert.equal(connectorUrl(), 'https://everyone-presentation-pilot.vercel.app/mcp');
    process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL = 'https://studio.example.com/mcp';
    assert.equal(connectorUrl(), 'https://studio.example.com/mcp');
    for (const bad of ['http://studio.example.com/mcp', 'https://studio.example.com/', 'https://studio.example.com/mcp?x=1', 'nonsense']) {
      process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL = bad;
      assert.equal(connectorUrl(), 'https://everyone-presentation-pilot.vercel.app/mcp');
    }
  } finally {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL; else process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL = saved;
  }
});
