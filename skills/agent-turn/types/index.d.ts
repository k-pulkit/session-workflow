// State contract of the agent-turn mod. TurnView is plain data built by
// hooks/core.ts; it is declared here again so the contract stays import-free.
export type AgentTurnTodo = { id: string; content: string; status: 'pending' | 'in_progress' | 'completed' }
export type AgentTurnStep = { marker: 'todo' | 'focus' | 'done' | 'dropped'; label: string; isFocus: boolean }
export type AgentTurnLastTest = { label: string; ok?: boolean; summary?: string; at: number }
export type AgentTurnState = {
  session: string
  step?: string
  stage?: string
  plan: { text: string; state: 'done' | 'now' | 'todo' }[]
  wrap?: { recap: string; next: string[]; tests?: string }
  interrupted?: boolean
  at?: string
  previous?: boolean
}
export type AgentTurnView = {
  session?: string
  banner?: string
  phaseTitle?: string
  progress?: string
  steps: AgentTurnStep[]
  status?: string
  design?: string
  stepTitle?: string
  header?: string
  stepper?: string
  workTree?: string
  lastTest?: string
  offFlow?: string
  dashboard?: string
  nextOptions?: string[]
  nextFromReply?: boolean
  checklist?: { kind: 'file' | 'tests'; label: string; path?: string; done: boolean }[]
  next?: string
  todos: AgentTurnTodo[]
  note?: string
  choices?: { name: string; repo?: string; progress: string; age: string; isCurrent: boolean }[]
  focused?: boolean
  codeNote?: string
  lastHole?: string
  // Structured copies for the drawn pane (all optional: an older stored view lacks them).
  mode?: 'pair' | 'batch' | 'loop'
  where?: string
  stages?: { name: 'SPEC' | 'BUILD' | 'REVIEW' | 'CLOSE'; mark: 'done' | 'current' | 'todo' | 'skip' }[]
  outstanding?: string
  stepId?: string
  stepType?: string
  stepName?: string
  tree?: { files: number; add: number; del: number; sha?: string; age?: string }
  test?: { label: string; ok?: boolean; summary?: string; age: string }
  holeDue?: boolean
  turn?: AgentTurnState
  drift?: string
}

declare module 'claude-code' {
  interface PluginState {
    'agent-turn': { view: Shaped<AgentTurnView>; isOff: boolean; pin: string; followed: string; followedRoot: string; picking: boolean; boxes: Shaped<Record<string, string[]>>; lastTest: Shaped<AgentTurnLastTest>; replyNext: string[]; offFlow: string; noPlan: string; noPlanCarry: string; answerShown: string; boxNext: Shaped<Record<string, string[]>>; turn: Shaped<AgentTurnState> }
  }
}
