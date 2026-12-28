// Documented /usage output only. Claude Code owns the authenticated request.
// https://code.claude.com/docs/en/agent-sdk/typescript#sdkusagereport
export function normalizePlanUsage(report) {
  const rows = report?.rate_limits?.limits;
  if (!Array.isArray(rows)) return { status: 'unavailable', limits: [] };
  const limits = [];
  for (const row of rows) {
    if (!row || typeof row.kind !== 'string' || typeof row.percent !== 'number'
      || !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100) continue;
    const scope = [row.scope?.model?.display_name, row.scope?.surface?.display_name]
      .filter(value => typeof value === 'string' && value.trim()).map(value => value.slice(0, 160));
    const name = row.kind === 'session' ? 'Current session'
      : row.kind === 'weekly_all' ? 'Weekly limit'
      : row.kind === 'weekly_scoped' ? 'Weekly limit'
      : row.kind.replace(/_/g, ' ').slice(0, 160);
    const reset = typeof row.resets_at === 'string' ? Date.parse(row.resets_at) : NaN;
    limits.push({ label: [name, ...scope].join(' · '), usedPercent: row.percent,
      windowDurationMins: null, resetsAt: Number.isFinite(reset) ? reset / 1000 : null });
  }
  // Unknown/malformed rows are not evidence of zero usage.
  return { status: limits.length !== rows.length ? 'partial' : 'available', limits };
}

export async function readPlanUsage(startup, options) {
  const abortController = new AbortController();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const timer = setTimeout(() => { release(false); abortController.abort(); }, 35000);
  let metadata;
  let warm;
  try {
    warm = await startup({ options: {
      ...options, abortController, persistSession: false, maxTurns: 1,
      settingSources: [], tools: [], plugins: [], mcpServers: {}, strictMcpConfig: true,
      promptSuggestions: false, settings: { disableAllHooks: true },
      canUseTool: async () => ({ behavior: 'deny', message: 'Usage checks do not run tools.' }),
    }, initializeTimeoutMs: 20000 });
    metadata = warm.query((async function* () {
      if (await gate) yield { type: 'user', session_id: '', parent_tool_use_id: null,
        message: { role: 'user', content: '/usage' } };
    })());
    const commands = await metadata.supportedCommands();
    // Never send an unknown command as a model prompt, or execute a user skill named usage.
    if (!commands.some(command => command.name === 'usage' && command.builtin === true)) {
      return { status: 'unsupported', limits: [], checkedAt: Date.now() };
    }
    release(true);
    for await (const message of metadata) {
      if (message.type === 'assistant' && message.usage_report) {
        return { ...normalizePlanUsage(message.usage_report), checkedAt: Date.now() };
      }
      if (message.type === 'result') break;
    }
    return { status: 'unavailable', limits: [], checkedAt: Date.now() };
  } finally {
    clearTimeout(timer);
    release(false);
    if (metadata) metadata.close(); else warm?.close();
  }
}
