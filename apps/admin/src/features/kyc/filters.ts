// The queue tabs are the statuses api.kyc_queue accepts (migration 0047). The active tab lives in the URL (DESIGN 2.4).
export const KYC_STATUSES = ["kyc_pending", "kyc_info_needed", "approved", "rejected"] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const KYC_PAGE_SIZE = 25;

export type KycSearch = { status?: KycStatus };

export function parseKycSearch(search: Record<string, unknown>): KycSearch {
  const status = KYC_STATUSES.find((s) => s === search.status);
  return status && status !== "kyc_pending" ? { status } : {};
}

export const activeStatus = (search: KycSearch): KycStatus => search.status ?? "kyc_pending";
