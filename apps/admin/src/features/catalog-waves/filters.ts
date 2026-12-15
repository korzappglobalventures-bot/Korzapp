// Filter state lives in the URL (docs/DESIGN.md section 2.4). The whole category list is small (capped at 500 by the server), so it is
// filtered here and not paged.

const WAVE_VALUES = ["1", "2", "3"] as const;
export type WaveFilter = (typeof WAVE_VALUES)[number];
const ACTIVE_VALUES = ["active", "inactive"] as const;
export type ActiveFilter = (typeof ACTIVE_VALUES)[number];

export type CategoryWavesSearch = {
  wave?: WaveFilter;
  state?: ActiveFilter;
};

export function parseCategoryWavesSearch(search: Record<string, unknown>): CategoryWavesSearch {
  const wave = WAVE_VALUES.find((w) => w === String(search.wave));
  const state = ACTIVE_VALUES.find((s) => s === search.state);
  return { ...(wave ? { wave } : {}), ...(state ? { state } : {}) };
}
