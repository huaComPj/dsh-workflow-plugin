import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const log = (probe, fields) => console.log(JSON.stringify({ probe, ...fields }))
const deadline = setTimeout(() => {
  // 不能把悬挂或环境故障记为已证实的宿主缺口。
  console.error('INCONCLUSIVE: probe or teardown exceeded 30 seconds')
  process.exit(2)
}, 30_000)

async function probe(root) {
  process.env.DSH_HOME = join(root, 'home')
  const workspace = join(root, 'workspace')
  await mkdir(workspace)

  const { dependencies } = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8'))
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
  log('versions', { node: process.version, packages: dependencies })

  const { Context } = modules['@deepseek-ai/cordis']
  const { mountAgentLoopTestDependencies } = modules['@deepseek-ai/dsh-agent-loop-testkit']
  const { LlmAdapter, ReasoningEffortId } = modules['@deepseek-ai/dsh-llm']
  const { SessionId } = modules['@deepseek-ai/dsh-session']
  const hostModule = name => modules[`@deepseek-ai/dsh-${name}`]
  const fresh = 'probe-fresh'
  const sibling = 'probe-sibling'
  const ctx = new Context()
  const starts = new Map()
  const ends = new Map()
  const requests = new Map()
  const started = Object.fromEntries([fresh, sibling].map(id => [id, Promise.withResolvers()]))
  const release = Object.fromEntries([fresh, sibling].map(id => [id, Promise.withResolvers()]))
  const firstRoute = { provider: 'probe', model: 'fresh', reasoningEffort: ReasoningEffortId('high') }
  class ScriptedAdapter extends LlmAdapter {
    async resolveModel(provider, model) {
      return { provider, id: model, name: model, context: { contextWindow: 100_000 },
        reasoning: { efforts: [{ id: ReasoningEffortId('high'), name: 'high' }] } }
    }

    async *stream({ sessionId, provider, model, reasoningEffort, tools, messages, signal }) {
      const request = { provider, model, reasoningEffort, tools: tools?.map(tool => tool.name) ?? [], messages }
      requests.set(sessionId, [...(requests.get(sessionId) ?? []), request])
      started[sessionId]?.resolve()
      if (signal?.aborted) return
      if (release[sessionId]) {
        const unblocked = release[sessionId].promise
        await (signal ? Promise.race([unblocked, once(signal, 'abort')]) : unblocked)
      }
      if (signal?.aborted) return
      const block = { type: 'text', text: 'probe reply' }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: block.text }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }

  try {
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    await ctx.plugin(modules['@deepseek-ai/cordis-plugin-loader'].default)
    ctx.loader.builtins.include = modules['@deepseek-ai/cordis-plugin-include'].default
    await ctx.plugin(hostModule('agent-preset-registry').default, { default: 'manager' })
    for (const [id, tool] of [['manager', 'manager_only'], ['role', 'role_only']]) {
      await ctx.agentPresets.register({ id, plugins: [{ name: new URL('preset-tool.mjs', import.meta.url).href, config: { tool } }] })
    }
    await ctx.plugin(hostModule('session-persistence-jsonl'), { root: join(root, 'sessions') })
    await ctx.plugin(hostModule('session-query-sqlite').default, { path: ':memory:', openAt: 'never' })
    await ctx.plugin(hostModule('agent-loop').default, { agents: [] })
    await ctx.plugin(hostModule('jobs-local').default, {})
    await ctx.plugin(hostModule('subagent').default)
    await ctx.plugin(hostModule('subagent-spawn-in-process'), { providerName: 'spawn' })
    ctx.llm.registerAdapter(['probe'], new ScriptedAdapter())
    ctx.on('subagent/start', info => { starts.set(info.id, info); log('activation-start', info) })
    ctx.on('subagent/end', info => { ends.set(info.id, info); log('activation-end', info) })

    const { agent: parent } = await ctx.agents.create({
      sessionId: SessionId('probe-manager'), meta: { agentPreset: 'manager', cwd: workspace },
      agentOptions: { provider: 'probe', model: 'manager' },
      setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, 'manager') },
    })
    const start = (id, agentOptions) => ctx.subagents.startActivation({
      provider: 'spawn', label: id, childId: SessionId(id), agentPreset: 'role',
      parent, prompt: [{ type: 'text', text: id }], agentOptions,
      delivery: 'caller', signal: AbortSignal.timeout(10_000),
    })
    const neighbor = await start(sibling, { provider: 'probe', model: 'sibling' })
    const role = await start(fresh, firstRoute)
    await Promise.all([started[fresh].promise, started[sibling].promise])
    const initial = ctx.agents.get(role.childId)
    const siblingAgent = ctx.agents.get(neighbor.childId)
    assert.equal(ctx.subagents.rootOf(initial), parent)
    assert.equal(ctx.subagents.rootOf(siblingAgent), parent)
    assert.equal(initial.session.header.agentPreset, 'role')
    const [request] = requests.get(fresh)
    const hasDispatch = message => message.content.some(block => block.type === 'text' && block.text === fresh)
    const dispatchEvents = agent => agent.session.snapshotEvents().filter(e => e.type === 'user/message' && hasDispatch(e.data))
    const [receipt, ...duplicates] = dispatchEvents(initial)
    assert.ok(receipt)
    assert.equal(duplicates.length, 0)
    assert.equal(receipt.data.id, role.messageId)
    const turns = initial.session.snapshotEvents().filter(e => e.type === 'turn/start')
    assert.equal(turns.length, 1)
    assert.ok(turns[0].seq < receipt.seq)
    assert.equal(request.messages.filter(message => message.role === 'user' && hasDispatch(message)).length, 1)
    const { tools, messages: _, ...route } = request
    assert.deepEqual(route, firstRoute)
    assert.ok(tools.includes('role_only') && !tools.includes('manager_only'))
    const freshEpoch = starts.get(fresh)
    assert.equal(freshEpoch.parentSessionId, parent.id)
    assert.equal(initial.status, 'running')
    assert.equal(siblingAgent.status, 'running')
    log('fresh', { sessionId: role.childId, messageId: role.messageId, source: receipt.data.source,
      turn: turns[0].data.turn, route, tools, siblingStatus: siblingAgent.status })

    // 两条模型流仍被门闩拦住：主动释放 Role，不等自然结算。
    await role.dispose()
    assert.equal((await role.result).stopReason, 'aborted')
    assert.equal(ctx.agents.get(fresh), undefined)
    assert.equal(ends.get(fresh).runId, freshEpoch.runId)
    assert.equal(ends.get(fresh).stopReason, 'aborted')
    assert.equal(ctx.agents.get(sibling), siblingAgent)
    assert.equal(ctx.subagents.rootOf(siblingAgent), parent)
    assert.equal(ends.has(sibling), false)
    assert.equal(siblingAgent.status, 'running')

    // 反例：公开 Agent Registry 可冷读同一 Session，但不获得 native activation。
    // 不向这个裸 Agent 投递；这不是候选的生产续投途径。
    const bare = await ctx.agents.resume({
      resumeSessionId: role.childId,
      setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, 'role') },
    })
    const resumed = bare.agent
    assert.equal(resumed.id, role.childId)
    assert.notEqual(resumed, initial)
    assert.equal(resumed.session.header.parentSession, parent.id)
    const messages = dispatchEvents(resumed)
    assert.deepEqual(messages.map(e => e.data.id), [role.messageId])
    const catalog = await ctx.subagents.listDescendants(parent.id)
    assert.ok(catalog.some(entry => entry.id === role.childId && entry.parentId === parent.id))
    const reject = { code: 'UNAUTHORIZED', message: 'agent has no active runtime owner' }
    assert.throws(() => ctx.subagents.rootOf(resumed), reject)
    await role.dispose() // 首代 handle 不得作用于后来物化的同 Session 对象。
    assert.equal(ctx.agents.get(role.childId), resumed)
    assert.equal(ctx.agents.get(sibling), siblingAgent)
    assert.equal(ends.has(sibling), false)
    assert.equal(siblingAgent.status, 'running')
    assert.equal(starts.get(fresh), freshEpoch)
    assert.equal(requests.get(fresh).length, 1)
    log('cold-counterexample', { sessionId: resumed.id, persistedMessageId: messages[0].data.id,
      registered: true, durableCatalogMember: true, nativeTreeOwnership: reject, nativeColdActivation: false,
      delivered: false, modelRequestCount: requests.get(fresh).length, siblingStatus: siblingAgent.status })
    await bare.dispose()
    // 拒绝的是 package export 解析；不导入、不执行任何私有 Host 模块。
    assert.throws(() => import.meta.resolve('@deepseek-ai/dsh-subagent/internal'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
  } finally {
    for (const gate of Object.values(release)) gate.resolve()
    await ctx.fiber.dispose()
  }
}

try {
  const root = await mkdtemp(join(tmpdir(), 'dsh-022-rc3-probe-'))
  try {
    await probe(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  log('gate', { result: 'FAIL', reason: 'no public trusted native FIFO continuation with an exact cold activation disposer; registry resume is not native ownership' })
  process.exitCode = 1
} catch (error) {
  console.error('INCONCLUSIVE:', error)
  process.exitCode = 2
} finally {
  clearTimeout(deadline)
}
