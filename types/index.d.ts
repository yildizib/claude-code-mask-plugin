export type Rule = { kind: 'term' | 'pattern'; from: string; to: string }

declare module 'claude-code' {
  interface PluginState {
    mask: { rules: Shaped<Rule[]>; nonce: number }
  }
}
