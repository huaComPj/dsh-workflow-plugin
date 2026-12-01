// 通过真实 preset loader 注册；不替换 AgentLoop、inbox 或 subagent admission。
export const name = 'probe-preset-tool'
export const inject = ['tools']

export function apply(ctx, { tool }) {
  ctx.effect(() => ctx.tools.register({
    name: tool,
    description: `Fixture tool ${tool}`,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    execute: async () => tool,
  }))
}
