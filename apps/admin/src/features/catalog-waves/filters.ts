// Filter state lives in the URL (docs/DESIGN.md section 2.4), same convention as
// ../sellers/filters and ../returns/filters.

export const PAGE_SIZE = 5;

const WAVE_VALUES = ["1", "2", "3", "all_india"] as const;
export type WaveFilter = (typeof WAVE_VALUES)[number];

export type CategoryWavesSearch = {
  wave?: WaveFilter;
  page?: number;
};

export function parseCategoryWavesSearch(search: Record<string, unknown>): CategoryWavesSearch {
  const wave = WAVE_VALUES.find((w) => w === search.wave);
  const page = Number(search.page);
  return {
    ...(wave ? { wave } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

export const offsetForPage = (page: number | undefined) => ((page ?? 1) - 1) * PAGE_SIZE;
