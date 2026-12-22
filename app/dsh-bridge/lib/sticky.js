


export const HISTORY_GROW = 1.5


export function stickyHistory(read, state, budget) {
  let h = state.from ? read({ budget: budget * HISTORY_GROW, from: state.from }) : null
  if (!h || h.cut || !h.messages.length || h.start !== state.from) h = read({ budget })
  state.from = h.start
  return h
}
