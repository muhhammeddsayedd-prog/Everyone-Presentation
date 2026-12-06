#!/usr/bin/env node
/**
 * Checks the Claude skills in claude-skills/ against the live contracts (no dependencies).
 *
 *   node tools/check-claude-skills.mjs
 *
 * - every skill folder has SKILL.md with valid frontmatter (name = folder, lowercase-hyphen, <=64; description 1..1024, no angle brackets);
 * - every operation or tool a skill names exists in contracts/mcp-tool-catalog.json (or is a meta tool);
 * - "read_operation X" names a read-only operation and "run_operation X" one that changes data;
 * - relative links resolve inside the same skill folder (each skill is uploaded on its own);
 * - the generated operation reference lists every atomic operation.
 * Exit 1 on any error.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = join(root, 'claude-skills');
const catalog = JSON.parse(readFileSync(join(root, 'contracts/mcp-tool-catalog.json'), 'utf8'));
const tools = new Map(catalog.tools.map(tool => [tool.name, tool]));
const META = new Set(['find_operations', 'read_operation', 'run_operation']);
const VERBS = /^(list|get|create|update|set|archive|remove|resolve|confirm|revoke|rotate|hold|invite|resend|undo|cancel|retry|start|request|download|reorder|ungroup|link|unlink|reject|answer|find|view|cast|add|adjust|share|reply|check|bring|wait|organise|suggest|extract|complete|play|prepare|apply|review|accept|search|submit|resize|generate)_[a-z_]+$/u;
// Field names and action values that look like operation names but are not.
const NOT_OPERATIONS = /_(id|ids|url|token|seconds|to|filters|version|key|days|expires|questions|headcount)$/u;
const errors = []; const warnings = [];
const err = (file, message) => errors.push(`${relative(root, file)}: ${message}`);

function walk(dir) { return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; }); }

const folders = readdirSync(skillsDir).filter(name => statSync(join(skillsDir, name)).isDirectory() && name !== 'dist');
if (!folders.length) errors.push('claude-skills/ has no skill folders');
const named = new Set();
for (const folder of folders) {
  const dir = join(skillsDir, folder); const skill = join(dir, 'SKILL.md');
  if (!existsSync(skill)) { err(dir, 'missing SKILL.md'); continue; }
  const text = readFileSync(skill, 'utf8');
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(text);
  if (!front) { err(skill, 'missing YAML frontmatter'); continue; }
  const field = key => { const match = new RegExp(`^${key}:\\s*(.+)$`, 'mu').exec(front[1]); return match ? match[1].trim().replace(/^["']|["']$/gu, '') : undefined; };
  const name = field('name'); const description = field('description');
  if (name !== folder) err(skill, `name "${name}" must equal the folder name "${folder}"`);
  if (!name || !/^[a-z0-9-]{1,64}$/u.test(name) || /anthropic|claude/u.test(name)) err(skill, 'name must be 1-64 lowercase letters, digits or hyphens and must not contain "anthropic" or "claude"');
  if (!description || description.length > 1024) err(skill, `description must be 1-1024 characters (has ${description?.length ?? 0})`);
  if (description && /[<>]/u.test(description)) err(skill, 'description must not contain angle brackets');
  if (text.split('\n').length > 500) warnings.push(`${relative(root, skill)}: over 500 lines; move detail to references/`);
  named.add(name);
  for (const file of walk(dir).filter(path => path.endsWith('.md'))) {
    const body = readFileSync(file, 'utf8');
    // Links stay inside this skill folder.
    for (const match of body.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/gu)) {
      const target = match[1];
      if (/^[a-z]+:/u.test(target)) continue;
      const full = resolve(dirname(file), target);
      if (!full.startsWith(dir + sep)) err(file, `link "${target}" leaves the skill folder (each skill is installed on its own)`);
      else if (!existsSync(full)) err(file, `link "${target}" does not exist`);
    }
    // read_operation / run_operation pairs.
    for (const match of body.matchAll(/\b(read_operation|run_operation)\b[`\s{:"]*(?:name[=:"\s]*)?`?([a-z][a-z0-9_]+)`?/gu)) {
      const [, via, op] = match;
      if (!op.includes('_')) continue; // prose after the tool name ("run_operation derives…"), not an operation
      const tool = tools.get(op);
      if (!tool) { err(file, `${via} names unknown operation "${op}"`); continue; }
      const readOnly = tool.annotations?.readOnlyHint === true;
      if (via === 'read_operation' && !readOnly) err(file, `"${op}" changes data: use run_operation, not read_operation`);
      if (via === 'run_operation' && readOnly) err(file, `"${op}" is read-only: use read_operation, not run_operation`);
    }
    // Any backticked operation-like name must exist.
    for (const match of body.matchAll(/`([a-z][a-z0-9_]+)`/gu)) {
      const token = match[1];
      if (!VERBS.test(token) || NOT_OPERATIONS.test(token) || tools.has(token) || META.has(token)) continue;
      err(file, `names "${token}", which is not a Studio tool or operation`);
    }
  }
}
// The generated catalog is complete.
const reference = join(skillsDir, 'everyone-studio-operations/references/operations.md');
if (existsSync(reference)) {
  const text = readFileSync(reference, 'utf8');
  const missing = catalog.tools.filter(tool => tool.toolset !== 'journey' && !text.includes(`| \`${tool.name}\` |`)).map(tool => tool.name);
  if (missing.length) errors.push(`operations.md is stale; missing ${missing.join(', ')} (run tools/build_claude_skills_reference.py)`);
} else errors.push('claude-skills/everyone-studio-operations/references/operations.md is missing');
if (!named.has('everyone-studio')) errors.push('the core skill everyone-studio is missing');

for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length) { for (const error of errors) console.error(`error: ${error}`); console.error(`${errors.length} error(s)`); process.exit(1); }
console.log(JSON.stringify({ ok: true, skills: [...named].sort(), catalog_tools: catalog.tools.length }));
