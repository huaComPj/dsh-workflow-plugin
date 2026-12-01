import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { loadExactHost, log, mountHost } from './host.mjs'

// 与生产 WORKFLOW_DISPATCH_SOURCE 同形；夹具可独立复制运行。
const source = { kind: 'workflow-dispatch', plugin: 'dsh-agent-team-workflow' }
const roleId = 'owned-role'
const gate = () => Promise.withResolvers()
const textOf = message => message.content.find(block => block.type === 'text')?.text
const workflowEvents = agent => agent.session.snapshotEvents().filter(e =>
  e.type === 'user/message' && e.data.source.kind === source.kind && e.data.source.plugin === source.plugin)
const isBusinessMessage = message => message.role === 'assistant' || message.role === 'tool'
  || (message.role === 'user' && message.source.kind !== 'runtime-context')
const businessHistory = agent => agent.session.deriveMessages().filter(isBusinessMessage)
const businessEvents = agent => agent.session.snapshotEvents().filter(e =>
  e.type === 'assistant/message' || e.type === 'tool/result'
  || (e.type === 'user/message' && e.data.source.kind !== 'runtime-context'))
const inboxInsertions = events => events.flatMap(event => event.type === 'agent/inbox/spliced'
  ? event.data.inserted.map(item => ({ event, item })) : [])
const route = (provider, model, reasoningEffort) => ({ provider, model, reasoningEffort })
const firstRoute = route('probe-a', 'first', 'high')
const warmRoute = route('probe-b', 'warm', 'low')
const coldRoute = route('probe-a', 'cold', 'high')
let hostReady = false

async function exercise(root, phase, control) {
  const { modules, workspace } = await loadExactHost(root, { withDelegateTool: true })
  const { Context } = modules['@deepseek-ai/cordis']
  const { createUserMessage, LlmAdapter } = modules['@deepseek-ai/dsh-llm']
  const { SessionId } = modules['@deepseek-ai/dsh-session']
  const ctx = new Context()
  const first = gate(), releaseFirst = gate(), neighbor = gate(), releaseNeighbor = gate()
  const helper = gate(), releaseHelper = gate(), cold = gate(), releaseCold = gate()
  const cancelling = gate(), releaseCancelling = gate(), laterStarted = gate(), releaseLater = gate()
  const warm = gate(), releaseWarm = gate()
  const helperStarted = gate()
  const requests = []
  const generations = []
  const holds = new Map([['owned:first', [first, releaseFirst]], ['owned:warm-anchor', [warm, releaseWarm]],
    ['owned:neighbor', [neighbor, releaseNeighbor]], ['helper work', [helper, releaseHelper]], ['owned:cold', [cold, releaseCold]],
    ['owned:cancel', [cancelling, releaseCancelling]], ['owned:later-generation', [laterStarted, releaseLater]]])
  class ScriptedAdapter extends LlmAdapter {
    async resolveModel(provider, model) {
      return { provider, id: model, name: model, context: { contextWindow: 100_000 },
        reasoning: { efforts: ['high', 'low'].map(id => ({ id, name: id })) } }
    }

    async *stream({ sessionId, provider, model, reasoningEffort, tools, messages, signal }) {
      const prompt = messages.filter(m => m.role === 'user').map(textOf).findLast(t =>
        t?.startsWith('owned:') || t === 'helper work')
      const sessionEvents = ctx.agents.get(sessionId).session.snapshotEvents()
      const step = sessionEvents.findLast(e => e.type === 'step/start').data
      const header = sessionEvents.findLast(e => e.type === 'request/header')
      const request = { sessionId, ...step, headerSeq: header.seq, prompt, route: route(provider, model, reasoningEffort),
        tools: tools?.map(t => t.name) ?? [], ids: messages.map(m => m.id), business: messages.filter(isBusinessMessage) }
      requests.push(request)
      if (holds.has(prompt)) {
        const [started, release] = holds.get(prompt)
        started.resolve(request)
        if (!signal?.aborted) await (signal ? Promise.race([release.promise, once(signal, 'abort')]) : release.promise)
      }
      if (signal?.aborted) return
      if (sessionId === roleId && step.step === 1 && ['owned:first', 'owned:warm-two'].includes(prompt)) {
        const block = prompt === 'owned:first'
          ? { type: 'tool-call', id: 'owned-first-call', name: 'role_only', arguments: '{}' }
          : { type: 'tool-call', id: 'owned-helper-call', name: 'subagent',
              arguments: JSON.stringify({ name: 'owned-helper', description: 'Fixture helper', prompt: 'helper work' }) }
        const args = block.arguments
        yield { type: 'block-start', index: 0, blockType: block.type }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: args }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const block = { type: 'text', text: 'fixture reply' }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: block.text }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }

  const makeMessage = text => createUserMessage({ source, content: [{ type: 'text', text }] })
  const isCurrent = ({ agent }) => ctx.agents.get(agent.id) === agent
  const generationOf = ({ agent }) => {
    const generation = generations.indexOf(agent) + 1
    assert.ok(generation > 0)
    return generation
  }
  const setup = preset => async agentCtx => { await ctx.agentPresets.mount(agentCtx, preset) }
  const create = (id, preset, agentOptions) => ctx.agents.create({ sessionId: SessionId(id),
    meta: { agentPreset: preset, cwd: workspace }, agentOptions, setup: setup(preset) })
  const resume = opts => ctx.agents.resume({ resumeSessionId: SessionId(roleId), setup: setup('role'), ...opts })
  const cancel = handle => {
    if (!isCurrent(handle)) return false
    handle.agent.cancel({ kind: 'hook', reason: 'fixture cancellation' })
    return true
  }
  // 回执来自宿主实际追加的事件，不使用预生成 ID 或 followup 返回值当回执。
  function dispatch(handle, text, signal, observe = readReceipt) {
    return submit(handle, makeMessage(text), signal, observe)
  }

  function submit(handle, message, signal, observe = readReceipt) {
    signal?.throwIfAborted()
    assert.ok(isCurrent(handle))
    handle.agent.followup(message)
    return observe(handle, message.id)
  }

  function receipt(events, id) {
    const matches = inboxInsertions(events).filter(({ item }) => item.id === id)
    assert.equal(matches.length, 1, `Host must enqueue ${id} exactly once`)
    const [{ event, item }] = matches
    assert.equal(event.data.target, 'next-turn')
    assert.deepEqual(item.source, source)
    return { event, item }
  }

  function readReceipt({ agent }, id) {
    return receipt(agent.session.snapshotEvents(), id).item.id
  }

  async function resumeAndSubmit(message, options, prepare) {
    const handle = await resume(options)
    options?.signal?.throwIfAborted()
    prepare?.(handle.agent)
    return { handle, id: submit(handle, message, options?.signal) }
  }

  function assertNotDelivered(message, ...handles) {
    const matches = item => item.id === message.id || textOf(item) === textOf(message)
    for (const { agent } of handles) {
      const events = agent.session.snapshotEvents()
      assert.ok(!inboxInsertions(events).some(({ item }) => matches(item)), 'unexpected receipt')
      assert.ok(!events.some(e => e.type === 'user/message' && matches(e.data)), 'unexpected consumption')
    }
    assert.ok(!requests.some(r => r.ids.includes(message.id) || r.business.some(matches)), 'unexpected model input')
  }

  function verify(handle, messageId, prompt, expectedRoute, outcome = { kind: 'completed' }) {
    const { agent } = handle
    const events = agent.session.snapshotEvents()
    const { event: enqueued } = receipt(events, messageId)
    const consumed = events.filter(e => e.type === 'user/message' && e.data.id === messageId)
    assert.equal(consumed.length, 1, prompt)
    const [message] = consumed
    assert.deepEqual(message.data.source, source)
    assert.equal(textOf(message.data), prompt)
    const turnStart = events.findLast(e => e.type === 'turn/start' && e.seq < message.seq)
    assert.ok(enqueued.seq < turnStart.seq)
    const { turn } = turnStart.data
    const steps = requests.filter(r => r.sessionId === agent.id && r.turn === turn)
    assert.deepEqual(steps.map(r => r.step), ['owned:first', 'owned:warm-two'].includes(prompt) ? [1, 2] : [1])
    const [model] = steps
    for (const request of steps) {
      assert.equal(request.prompt, prompt)
      assert.equal(request.ids.filter(id => id === messageId).length, 1)
      assert.deepEqual(request.route, expectedRoute)
      const { provider, model: name, reasoningEffort } = events.find(e =>
        e.seq === request.headerSeq && e.type === 'request/header').data.header.config
      assert.deepEqual(route(provider, name, reasoningEffort), expectedRoute)
      assert.ok(request.tools.includes('role_only') && request.tools.includes('subagent') && !request.tools.includes('manager_only'))
    }
    const end = events.find(e => e.type === 'turn/end' && e.data.turn === turn)
    assert.deepEqual(end?.data.reason, outcome, prompt)
    log('dispatch', { phase, pid: process.pid, sessionId: agent.id, generation: generationOf(handle),
      messageId, source: message.data.source,
      enqueueSeq: enqueued.seq, messageSeq: message.seq, turn,
      steps: steps.map(({ step, headerSeq, route }) => ({ step, headerSeq, route })), outcome: end.data.reason, tools: model.tools })
    return turn
  }

  try {
    const delegate = { name: '@deepseek-ai/dsh-tool-subagent', config: { provider: 'spawn' } }
    await mountHost(ctx, root, modules, [['manager', 'manager_only'], ['role', 'role_only', delegate]])
    ctx.llm.registerAdapter(['probe-a', 'probe-b'], new ScriptedAdapter())
    ctx.on('agent/created', ({ agent }) => { generations.push(agent) })
    ctx.on('subagent/start', info => {
      log('native-start', info)
      helperStarted.resolve(info)
    })
    const manager = await create(`owned-manager-${phase}`, 'manager', firstRoute)
    const siblingId = `owned-neighbor-${phase}`
    const sibling = await create(siblingId, 'role', firstRoute)
    hostReady = true
    if (control === 'host-assertion') assert.fail('fixture classification control after real Agent creation')
    assert.equal(ctx.subagents.rootOf(sibling.agent), sibling.agent)
    const siblingMessage = dispatch(sibling, 'owned:neighbor')
    await neighbor.promise

    if (phase === 'before') {
      const current = await create(roleId, 'role', firstRoute)
      assert.equal(ctx.subagents.rootOf(current.agent), current.agent)
      assert.equal(current.agent.session.header.agentPreset, 'role')
      assert.equal(current.agent.session.header.parentSession, undefined)
      const id1 = dispatch(current, 'owned:first')
      await first.promise
      const nextRoute = warmRoute
      // 在途仅记录下一派发路由；Host 每个步骤都会读 model.current()，不能在此时 select。
      assert.deepEqual(current.agent.model.current(), firstRoute)
      releaseFirst.resolve()
      await current.agent.whenIdle()
      const firstTurn = verify(current, id1, 'owned:first', firstRoute)
      current.agent.model.select(nextRoute)
      const anchorId = dispatch(current, 'owned:warm-anchor')
      await warm.promise
      const id2 = dispatch(current, 'owned:warm-one')
      const id3 = dispatch(current, 'owned:warm-two')
      assert.deepEqual(current.agent.inbox.nextTurn.map(m => m.id), [id2, id3])
      assert.equal(requests.filter(r => r.sessionId === roleId).length, 3)
      releaseWarm.resolve()

      const [native] = await Promise.all([helperStarted.promise, helper.promise])
      const child = ctx.agents.get(native.id)
      assert.equal(native.parentSessionId, roleId)
      assert.equal(ctx.subagents.rootOf(child), current.agent)
      assert.equal(child.status, 'running')
      assert.ok((await ctx.subagents.listDescendants(roleId)).some(item => item.id === child.id && item.parentId === roleId))
      assert.deepEqual(await ctx.subagents.listDescendants(manager.agent.id), [])
      await current.agent.whenIdle()
      let treeSettled = false
      const joinTree = ctx.subagents.waitForTreeWork(current.agent).then(result => { treeSettled = true; return result })
      // 清理另一个在途 Role，不碰本 Role 仍在运行的原生助手。
      await sibling.dispose()
      verify(sibling, siblingMessage, 'owned:neighbor', firstRoute, { kind: 'aborted', reason: { kind: 'disposed' } })
      assert.equal(ctx.agents.get(siblingId), undefined)
      assert.equal(ctx.agents.get(native.id), child)
      assert.equal(child.status, 'running')
      assert.equal(treeSettled, false)
      log('helper-in-flight', { native, root: roleId, managerRoot: manager.agent.id, helperStatus: child.status,
        roleStatus: current.agent.status, parallelDisposed: siblingId, treeSettled })
      releaseHelper.resolve()
      assert.equal(await joinTree, true)
      await current.agent.whenIdle()
      assert.equal(ctx.agents.get(native.id), undefined)
      assert.ok(isCurrent(current))
      const turns = [firstTurn, verify(current, anchorId, 'owned:warm-anchor', warmRoute),
        verify(current, id2, 'owned:warm-one', warmRoute), verify(current, id3, 'owned:warm-two', warmRoute)]
      assert.deepEqual(turns, [1, 2, 3, 4])
      const originalIds = [id1, anchorId, id2, id3]
      assert.deepEqual(workflowEvents(current.agent).map(e => e.data.id), originalIds)
      const initialHistory = businessEvents(current.agent)
      const initialEligible = businessHistory(current.agent)
      await current.dispose()
      assert.equal(ctx.agents.get(roleId), undefined)
      const later = await resume()
      assert.notEqual(later.agent, current.agent)
      assert.deepEqual(businessEvents(later.agent), initialHistory)
      assert.deepEqual(businessHistory(later.agent), initialEligible)
      const laterId = dispatch(later, 'owned:later-generation')
      await laterStarted.promise
      await current.dispose()
      assert.equal(cancel(current), false)
      assert.ok(isCurrent(later) && later.agent.status === 'running')
      assert.ok(isCurrent(manager))
      releaseLater.resolve()
      await later.agent.whenIdle()
      const laterTurn = verify(later, laterId, 'owned:later-generation', warmRoute)
      const ids = [...originalIds, laterId]
      assert.deepEqual(workflowEvents(later.agent).map(e => e.data.id), ids)
      // 以退驻前的有序 Session 日志和入模投影为基准，排除宿主注入的运行上下文。
      const journalEvents = businessEvents(later.agent)
      const modelMessages = businessHistory(later.agent)
      assert.deepEqual(modelMessages.map(m => m.id), journalEvents.map(e =>
        e.type === 'user/message' ? e.data.id : e.data.message.id))
      for (const turn of [...turns, laterTurn]) {
        assert.ok(journalEvents.some(e => e.type === 'assistant/message' && e.data.turn === turn
          && e.data.message.content.some(b => b.type === 'text')), `Turn ${turn} must preserve its assistant reply`)
      }
      for (const callId of ['owned-first-call', 'owned-helper-call']) {
        assert.ok(modelMessages.some(m => m.role === 'assistant' && m.content.some(b => b.type === 'tool-call' && b.id === callId)))
        assert.ok(modelMessages.some(m => m.role === 'tool' && m.toolCallId === callId))
      }
      await later.dispose()
      assert.equal(ctx.agents.get(roleId), undefined)
      await writeFile(join(root, 'before.json'), JSON.stringify({ pid: process.pid, ids, journalEvents, modelMessages, turn: laterTurn }))
      log('retired', { sessionId: roleId, oldGeneration: generationOf(current), recoveredGeneration: generationOf(later),
        laterId, laterTurn, staleDisposeAndCancelIsolated: true })
      return
    }

    const before = JSON.parse(await readFile(join(root, 'before.json'), 'utf8'))
    assert.notEqual(process.pid, before.pid)
    assert.equal(ctx.agents.get(roleId), undefined)

    // 同一个冷续投操作携带待发消息；让真实 setup 跨过超时并迟到返回。
    const entered = gate(), releaseSetup = gate(), setupDone = gate()
    const timeout = new AbortController()
    const expiredMessage = makeMessage('owned:expired-cold')
    let expiredCommit = false
    const pending = resumeAndSubmit(expiredMessage, { signal: timeout.signal, setup: async agentCtx => {
      await setup('role')(agentCtx)
      entered.resolve()
      await releaseSetup.promise
      setupDone.resolve()
      return { commit: () => { expiredCommit = true } }
    } })
    // 先观察拒绝，避免断言抛错前出现未处理 Promise。
    void pending.catch(() => {})
    let current, coldId
    try {
      await Promise.race([entered.promise, pending])
      assert.equal(ctx.agents.get(roleId), undefined)
      await assert.rejects(resume(), { name: 'SessionAlreadyOwnedError' })
      const deadline = setTimeout(() => timeout.abort(new DOMException('fixture deadline', 'TimeoutError')), 10)
      try {
        await assert.rejects(pending, { name: 'TimeoutError' })
      } finally {
        clearTimeout(deadline)
      }
      assert.equal(ctx.agents.get(roleId), undefined)
      assert.deepEqual(generations.filter(agent => agent.id === roleId), [])
      assert.ok(isCurrent(sibling) && sibling.agent.status === 'running')

      // 宿主回滚并释放写租约后即可恢复，不等旧的 setup 回调返回。
      const recovered = await resumeAndSubmit(makeMessage('owned:cold'), undefined, agent => {
        assert.equal(agent.id, roleId)
        assert.equal(ctx.subagents.rootOf(agent), agent)
        assert.deepEqual(workflowEvents(agent).map(e => e.data.id), before.ids)
        assert.deepEqual(businessEvents(agent), before.journalEvents)
        assert.deepEqual(businessHistory(agent), before.modelMessages)
        agent.model.select(coldRoute)
      })
      current = recovered.handle
      coldId = recovered.id
      const coldRequest = await cold.promise
      assert.equal(coldRequest.business.at(-1)?.id, coldId)
      assert.deepEqual(coldRequest.business.slice(0, -1), before.modelMessages)
    } finally {
      releaseSetup.resolve()
    }
    await setupDone.promise
    assert.equal(expiredCommit, false)
    assert.ok(isCurrent(current) && current.agent.status === 'running')
    assert.ok(isCurrent(sibling) && sibling.agent.status === 'running')

    // 只在观察端注入回执未知；真实收件、日志仍照常。未知不允许重投。
    const unknown = 'owned:unknown-receipt'
    const receive = dispatch(current, unknown, undefined, async () => {
      await delay(10)
      return { kind: 'unknown' }
    })
    assert.deepEqual(await receive, { kind: 'unknown' })
    assert.equal(current.agent.inbox.nextTurn.length, 1)
    releaseCold.resolve()
    await current.agent.whenIdle()
    const coldTurn = verify(current, coldId, 'owned:cold', coldRoute)
    assert.ok(coldTurn > before.turn)
    assert.equal(requests.find(r => r.sessionId === roleId).turn, coldTurn)
    const unknownIds = workflowEvents(current.agent).filter(e => textOf(e.data) === unknown).map(e => e.data.id)
    assert.equal(unknownIds.length, 1)
    const [unknownId] = unknownIds
    assert.equal(verify(current, unknownId, unknown, coldRoute), coldTurn + 1)
    log('receipt-unknown', { sessionId: roleId, messageId: unknownId, disposition: 'no retry; journal reconciled' })

    const cancelled = AbortSignal.abort(new DOMException('fixture cancelled', 'AbortError'))
    const cancelledMessage = makeMessage('owned:must-not-land')
    assert.throws(() => submit(current, cancelledMessage, cancelled), { name: 'AbortError' })
    const cancelId = dispatch(current, 'owned:cancel')
    await cancelling.promise
    assert.equal(cancel(current), true)
    await current.agent.whenIdle()
    const cancelTurn = verify(current, cancelId, 'owned:cancel', coldRoute,
      { kind: 'aborted', reason: { kind: 'hook', reason: 'fixture cancellation' } })
    assert.ok(isCurrent(current))
    assert.ok(isCurrent(sibling) && sibling.agent.status === 'running')
    assert.deepEqual(workflowEvents(current.agent).map(e => e.data.id), [...before.ids, coldId, unknownId, cancelId])
    assert.deepEqual(generations.filter(agent => agent.id === roleId), [current.agent])
    log('cancel', { sessionId: roleId, turn: cancelTurn, siblingSessionId: siblingId, siblingStatus: sibling.agent.status })
    await current.dispose()
    assert.equal(ctx.agents.get(roleId), undefined)
    assert.ok(isCurrent(sibling) && sibling.agent.status === 'running')
    releaseNeighbor.resolve()
    await sibling.agent.whenIdle()
    verify(sibling, siblingMessage, 'owned:neighbor', firstRoute)
    assertNotDelivered(expiredMessage, current, sibling, manager)
    assertNotDelivered(cancelledMessage, current, sibling, manager)
    assert.deepEqual(generations.filter(agent => agent.id === roleId), [current.agent])
    assert.equal(expiredCommit, false)
    log('cold-after-restart', { previousPid: before.pid, pid: process.pid, sessionId: roleId, generation: generationOf(current),
      preservedBusiness: before.modelMessages.map(({ id, role }) => ({ id, role })), businessEventCount: before.journalEvents.length,
      expiredMessageId: expiredMessage.id, overlap: 'SessionAlreadyOwnedError',
      timedOutSetup: 'no late commit, publication, receipt, consumption or model input', siblingOutcome: 'completed' })
    await sibling.dispose()
  } finally {
    for (const [, release] of holds.values()) release.resolve()
    await ctx.fiber.dispose()
  }
}

async function runPhase(root, phase, control) {
  const child = fork(fileURLToPath(import.meta.url), [phase, root, ...(control ? [control] : [])], { execArgv: [] })
  const markers = []
  child.on('message', marker => markers.push(marker))
  let timedOut = false
  const deadline = setTimeout(() => { timedOut = true; child.kill() }, control === 'timeout' ? 200 : 30_000)
  try {
    const [code, signal] = await once(child, 'close')
    const [marker] = markers
    const proven = !timedOut && !signal && markers.length === 1
    const result = proven && code === 0 && marker === 'phase-completed' ? 'PASS'
      : proven && code === 1 && marker === 'host-assertion-failed' ? 'FAIL' : 'INCONCLUSIVE'
    return { result, phase, code, signal, timedOut, markers }
  } finally {
    clearTimeout(deadline)
  }
}

// 启动崩溃在分类器之外，模拟未捕获的入口异常（Node 通用 exit 1）。
if (process.send && process.argv[4] === 'startup-crash') throw new Error('fixture unhandled startup control')

async function main() {
  if (process.send) {
    const [, , phase, root, control] = process.argv
    if (control === 'timeout') return delay(30_000)
    if (control === 'no-evidence') return
    await exercise(root, phase, control)
    process.send('phase-completed')
    return
  }
  const control = process.argv[2]
  assert.ok(process.argv.length === (control ? 3 : 2) && (!control ||
    ['host-assertion', 'startup-crash', 'no-evidence', 'timeout'].includes(control)), 'unknown probe control')
  const root = await mkdtemp(join(tmpdir(), 'dsh-022-rc3-owned-'))
  let verdict
  try {
    for (const phase of control ? ['before'] : ['before', 'after']) {
      verdict = await runPhase(root, phase, control)
      if (verdict.result !== 'PASS') break
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  log('gate', { ...verdict, path: 'plugin-owned-role', host: '0.2.2-rc.3', control })
  process.exitCode = { PASS: 0, FAIL: 1, INCONCLUSIVE: 2 }[verdict.result]
}

try {
  await main()
} catch (error) {
  const failedCheck = process.send && hostReady && error instanceof assert.AssertionError
  if (failedCheck) process.send('host-assertion-failed')
  console.error(failedCheck ? 'FAIL:' : 'INCONCLUSIVE:', error)
  process.exitCode = failedCheck ? 1 : 2
}
