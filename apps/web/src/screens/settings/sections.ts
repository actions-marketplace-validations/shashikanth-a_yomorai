export const SETTINGS_SECTIONS = [
  { id: 'general', title: 'General and triggers', keys: ['triggers', 'report'] },
  { id: 'trust', title: 'Trust and approval', keys: ['trust'] },
  { id: 'precapture', title: 'Production pre-capture', keys: [] },
  { id: 'environments', title: 'Environments and allowlists', keys: ['environments'] },
  { id: 'routes', title: 'Routes and scenarios', keys: ['routes', 'scenarios', 'viewports', 'defaultViewports'] },
  { id: 'auth', title: 'Authentication profiles', keys: ['authProfiles'] },
  { id: 'analysis', title: 'Analysis thresholds and masks', keys: ['analysis'] },
  { id: 'models', title: 'Models', keys: ['models'] },
  { id: 'retention', title: 'Retention', keys: ['retention'] },
  { id: 'budgets', title: 'Budgets and limits', keys: ['budgets'] },
  { id: 'tokens', title: 'API tokens', keys: [] },
] as const;
export type SectionId = (typeof SETTINGS_SECTIONS)[number]['id'];
