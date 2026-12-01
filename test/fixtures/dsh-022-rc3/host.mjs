import assert from 'node:assert/strict'
import { mkdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const log = (probe, fields) => console.log(JSON.stringify({ probe, ...fields }))

export async function loadExactHost(root, { withDelegateTool = false } = {}) {
  process.env.DSH_HOME = join(root, 'home')
  const workspace = join(root, 'workspace')
  await mkdir(workspace, { recursive: true })
  const { dependencies } = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8'))
  if (!withDelegateTool) delete dependencies['@deepseek-ai/dsh-tool-subagent']
  const packagesDir = join(await realpath(fileURLToPath(new URL('.', import.meta.url))), 'node_modules')
  const modules = Object.fromEntries(await Promise.all(Object.entries(dependencies).map(async ([id, expected]) => {
    const pkg = new URL(`node_modules/${id}/`, import.meta.url)
    const packageDir = await realpath(pkg)
    assert.equal(packageDir, join(packagesDir, id), `${id} must not be linked outside the fixture`)
    const { version } = JSON.parse(await readFile(new URL('package.json', pkg), 'utf8'))
    assert.equal(version, expected, id)
    const entry = await realpath(fileURLToPath(import.meta.resolve(id)))
    const inside = relative(packageDir, entry)
    assert.ok(inside && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside), id)
    return [id, await import(id)]
  })))
  log('versions', { node: process.version, pid: process.pid, packages: dependencies })
  return { modules, workspace }
}

export async function mountHost(ctx, root, modules, presets) {
  const host = name => modules[`@deepseek-ai/dsh-${name}`]
  await host('agent-loop-testkit').mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(modules['@deepseek-ai/cordis-plugin-loader'].default)
  ctx.loader.builtins.include = modules['@deepseek-ai/cordis-plugin-include'].default
  await ctx.plugin(host('agent-preset-registry').default, { default: 'manager' })
  await ctx.plugin(host('session-persistence-jsonl'), { root: join(root, 'sessions') })
  await ctx.plugin(host('session-query-sqlite').default, { path: ':memory:', openAt: 'never' })
  await ctx.plugin(host('agent-loop').default, { agents: [] })
  await ctx.plugin(host('jobs-local').default, {})
  await ctx.plugin(host('subagent').default)
  await ctx.plugin(host('subagent-spawn-in-process'), { providerName: 'spawn' })
  for (const [id, tool, ...otherPlugins] of presets) {
    await ctx.agentPresets.register({ id, plugins: [
      { name: new URL('preset-tool.mjs', import.meta.url).href, config: { tool } }, ...otherPlugins,
    ] })
  }
}
