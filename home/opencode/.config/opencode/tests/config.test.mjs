import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { assertChildReads } from './permissions.mjs';
const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const config = JSON.parse((await read('opencode.jsonc')).replace(/^\s*\/\/.*$/gm, ''));
test('OpenCode uses native compaction/models and only the shared ~/.agents skill source', async () => {
  assert.equal(config.compaction.auto, true);
  assert.equal(config.model, 'subs-claude/claude-opus-5-6');
  assert.equal(config.agents.build.model, `${config.model}#high`);
  assert.equal(config.agents.plan.model, `${config.model}#high`);
  assert.equal(config.agents.build.system, undefined);
  // Skills live only in ~/.agents/skills, which OpenCode and Pi discover natively.
  assert.equal(config.skills, undefined);
  await assert.rejects(access(new URL('skills', root)));
  assert.ok(!JSON.stringify(config).includes('/Users/'));
});
test('OpenCode agents are generated from the shared ~/.agents/agents definitions', async () => {
  const { plan, SOURCE } = await import(new URL('scripts/sync-agents.mjs', root).href);
  const { writes, removals } = await plan();
  assert.deepEqual([...writes.map((w) => w.entry), ...removals], [], 'run `npm run sync:agents`');
  const shared = (await readdir(SOURCE)).filter((entry) => entry.endsWith('.md')).sort();
  assert.deepEqual(shared, ['aha.md', 'explore.md', 'general.md', 'pr-reviewer.md', 'tech-lead.md', 'ui-design.md', 'web-researcher.md']);
});
test('PR reviewers default to Astra and Opus with identical read-only permissions and prompts', async () => {
  const astra = await read('agents/pr-reviewer.md');
  const opus = await read('agents/pr-reviewer-opus.md');
  assert.match(astra, /^model: "subs-codex\/gpt-6\.3-astra#high"$/m);
  assert.match(opus, /^model: "subs-claude\/claude-opus-5-6#high"$/m);
  assert.equal(opus.replace(/^model: .+$/m, ''), astra.replace(/^model: .+$/m, ''));
});
test('server and TUI integration entrypoints exist; pinned V2 Herdr assets', async () => {
  const { name } = JSON.parse(await read('../../../scripts/.local/share/worktree/global/package.json'));
  const worktree = '{env:HOME}/.local/share/worktree';
  assert.equal(name, '@magoz/worktree');
  for (const entry of ['server', 'tui']) {
    const plugin = await import(new URL(`../../../scripts/.local/share/worktree/${entry}.js`, root));
    assert.equal(typeof plugin.default[entry === 'server' ? 'effect' : 'setup'], 'function');
  }
  assert.ok(config.plugins.includes(worktree));
  for (const target of config.plugins) {
    if (target === worktree) continue;
    // Effect plugins are TypeScript; OpenCode loads `server.ts` directly.
    await access(new URL(`${target}/server.js`, root)).catch(() => access(new URL(`${target}/server.ts`, root)));
  }
  const cli = JSON.parse(await read('cli.json'));
  // String entries starting with "-" disable an auto-discovered plugin by id.
  for (const entry of cli.plugins) {
    if (typeof entry === 'string' && entry.startsWith('-')) continue;
    await access(new URL(`${entry.package}/tui.js`, root));
  }
  assert.ok(cli.plugins.includes('-ocv-plugin'));
  // Vltra replaces the session sidebar's content; 'auto' shows it when the terminal is wide enough.
  assert.equal(cli.session.sidebar, 'auto');
  // Vltra is auto-discovered from plugins/vltra; its entry imports only host-provided modules.
  const vltra = await read('plugins/vltra/tui.js');
  assert.deepEqual([...vltra.matchAll(/from '([^']+)'/g)].map((m) => m[1]), ['@opentui/solid', 'solid-js', './view.js']);
  assert.match(await read('plugins/herdr-opencode/tui.js'), /HERDR_INTEGRATION_VERSION=12/);
  assert.match(await read('plugins/herdr-opencode/server.js'), /setup\(\) \{\}/);
});
test('subs-claude fails closed: sentinel baseURL, gateway plugin configured, no key', async () => {
  const { SENTINEL_ORIGIN, SENTINEL_PREFIX } = await import(
    new URL('plugins/subs-claude-gateway/shaping.ts', root).href
  );
  const provider = config.providers['subs-claude'];
  assert.equal(provider.package, '@opencode/ai/providers/anthropic');
  assert.deepEqual(provider.settings, { baseURL: `${SENTINEL_ORIGIN}${SENTINEL_PREFIX}/v1` });
  assert.deepEqual(Object.keys(provider.models), ['claude-opus-5-6', 'claude-fable-5-2']);
  assert.ok(config.plugins.includes('./plugins/subs-claude-gateway'));
});
test('child agents deny by default, never delegate, and only writers may edit or run shell', async () => {
  const writers = new Set(['general', 'aha']);
  for (const role of ['aha', 'explore', 'general', 'pr-reviewer', 'tech-lead', 'ui-design', 'web-researcher']) {
    const text = await read(`agents/${role}.md`);
    const permissions = JSON.parse(text.match(/^permissions: (.+)$/m)[1]);
    assert.equal(permissions[0].action, '*'); assert.equal(permissions[0].effect, 'deny');
    if (role !== 'web-researcher') assertChildReads(assert, [...config.permissions, ...permissions]);
    assert.ok(!permissions.some((p) => p.action === 'subagent' && p.effect === 'allow'), role);
    if (!writers.has(role)) assert.ok(!permissions.some((p) => ['shell', 'edit', 'create_worktree'].includes(p.action) && p.effect === 'allow'), role);
  }
});
test('read-only children and general may reach local repos and managed references; other writers may not', async () => {
  const { evaluate } = await import('./permissions.mjs');
  const references = ['~/dev/repos/yolk-sdk/packages/agent/src/*', '~/.local/share/opencode/repos/github.com/vercel/next.js@v16.2.6/*'];
  for (const role of ['aha', 'explore', 'general', 'pr-reviewer', 'tech-lead', 'ui-design', 'web-researcher']) {
    const permissions = JSON.parse((await read(`agents/${role}.md`)).match(/^permissions: (.+)$/m)[1]);
    const expected = ['explore', 'general', 'pr-reviewer', 'tech-lead', 'ui-design'].includes(role) ? 'allow' : 'deny';
    for (const resource of references) {
      assert.equal(evaluate('external_directory', resource, [...config.permissions, ...permissions]), expected, `${role} ${resource}`);
    }
    if (expected === 'allow') assert.equal(evaluate('read', '~/dev/repos/yolk-sdk/.env', [...config.permissions, ...permissions]), 'deny', role);
  }
});
test('only general loads skills, never figma-* leaves, and reaches the shared skills', async () => {
  const { evaluate } = await import('./permissions.mjs');
  for (const role of ['aha', 'explore', 'general', 'pr-reviewer', 'tech-lead', 'ui-design', 'web-researcher']) {
    const rules = [...config.permissions, ...JSON.parse((await read(`agents/${role}.md`)).match(/^permissions: (.+)$/m)[1])];
    const expected = role === 'general' ? 'allow' : 'deny';
    assert.equal(evaluate('skill', '10x-upstream', rules), expected, role);
    assert.equal(evaluate('skill', 'figma-use', rules), 'deny', role);
    for (const dir of ['~/.agents/skills/pr/SKILL.md', '~/.dotfiles/home/agents/.agents/skills/pr/SKILL.md']) {
      assert.equal(evaluate('external_directory', dir, rules), expected, `${role} ${dir}`);
    }
  }
});
test('Effect plugins share one dependency set, pinned to the Effect version OpenCode is built on', async () => {
  const shared = JSON.parse(await read('plugins/package.json'));
  const host = JSON.parse(await read('plugins/node_modules/@opencode/plugin/package.json'));
  assert.equal(shared.dependencies.effect, host.dependencies.effect, 'bump effect with @opencode/plugin');
  assert.equal(shared.devDependencies['@opencode/plugin'], shared.dependencies['@opencode/schema']);
  // Every TypeScript server entry is type-checked by plugins/tsconfig.json.
  const checked = JSON.parse(await read('plugins/tsconfig.json')).include;
  for (const target of config.plugins) {
    const ts = await access(new URL(`${target}/server.ts`, root)).then(() => true, () => false);
    if (ts) assert.ok(checked.includes(`${target.replace('./plugins/', '')}/*.ts`), target);
  }
});
