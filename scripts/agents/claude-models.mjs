// supportedModels() describes availability, not inclusion in a subscription.
// Apply documented billing restrictions to the native catalog; never probe a
// model with inference or inspect credentials to discover access.
// Checked 2026-12-19:
// https://support.claude.com/en/articles/15424964-claude-fable-models-on-your-plan
// https://code.claude.com/docs/en/model-config#extended-context
// https://code.claude.com/docs/en/setup#authenticate
const plans = new Set(['pro', 'max', 'ultra', 'team', 'enterprise']);
const planName = value => typeof value === 'string' ? value.trim().toLowerCase().replace(/^claude\s+/, '') : '';

export function subscriptionModels(models, auth, account = {}) {
  if (auth?.loggedIn !== true) return [];
  // Preserve explicitly configured API/cloud accounts; these are not subscriptions.
  if (['api_key', 'api_key_helper', 'third_party'].includes(auth.authMethod)) return models;
  if (auth.authMethod !== 'claude.ai' || (account.apiProvider && account.apiProvider !== 'firstParty')) return [];
  const reported = [auth.subscriptionType, account.subscriptionType].filter(value => value != null).map(planName);
  if (!reported.length || reported.some(plan => !plans.has(plan))) return [];
  // Disagreeing reports must not grant the more permissive plan's access.
  return models.filter(model => reported.every(plan => {
    const resolved = model.resolvedModel || model.value;
    if (typeof resolved !== 'string') return false;
    const family = /^claude-(opus|sonnet|haiku|fable)-\d[\w.-]*(?:\[1m\])?$/.exec(resolved)?.[1];
    // Unresolved aliases/custom models cannot establish subscription inclusion.
    if (!family) return false;
    if (family === 'fable' && !['max', 'ultra'].includes(plan)) return false;
    // The SDK does not expose Team/Enterprise seat tiers. Do not assume premium.
    if (/\[1m\]/.test(resolved) || /\[1m\]/.test(model.value)) {
      if (family !== 'opus' || plan === 'pro') return false;
    }
    return true;
  }));
}

export async function readModelCatalog(metadata, auth) {
  let timer;
  try {
    const [models, account] = await Promise.race([
      Promise.all([metadata.supportedModels(), metadata.accountInfo()]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Claude model access check timed out. Refresh your Claude connection and try again.')), 20000); }),
    ]);
    return subscriptionModels(models, auth, account);
  } finally { clearTimeout(timer); }
}

export function withFastMode(options, fastMode) {
  return { ...options, settings: { ...options.settings, fastMode: fastMode === true } };
}

export async function checkModelAccess(metadata, auth, selected = 'default', fastMode = false) {
  const models = await readModelCatalog(metadata, auth);
  const model = models.find(model => model.value === selected);
  if (!model) {
    throw new Error('This model is not confirmed as included in your Claude plan. Choose an available model or refresh your Claude connection.');
  }
  if (fastMode !== true) return;
  if (!model.supportsFastMode) throw new Error('This Claude model does not support Fast mode. Choose Standard or switch models.');
  const { fast_mode_state: state, fast_mode_disabled_reason: reason } = await metadata.initializationResult();
  if (state === 'on') return;
  if (state === 'cooldown') throw new Error('Claude Fast mode is cooling down. Choose Standard or try again later.');
  if (reason === 'extra_usage_disabled') throw new Error('Claude Fast mode requires paid usage credits. Choose Standard or enable extra usage in Claude.');
  throw new Error('Claude Fast mode is unavailable for this account or model. Choose Standard or try again later.');
}
