// ICU message catalogues, en and hi (docs/05-system-design.md section 8.6). One catalogue shared by
// next-intl (storefront) and use-intl (seller, admin). Messages are whole sentences with ICU
// placeholders: NEVER build a sentence by concatenating fragments (docs/RULES.md section 8).
import enAccount from "../locales/en/account.json";
import enAdminFinance from "../locales/en/adminFinance.json";
import enAdminDashboard from "../locales/en/adminDashboard.json";
import enAdminDeliveryExceptions from "../locales/en/adminDeliveryExceptions.json";
import enAdminReturns from "../locales/en/adminReturns.json";
import enAdminFees from "../locales/en/adminFees.json";
import enAdminSellers from "../locales/en/adminSellers.json";
import enAdminCatalogGovernance from "../locales/en/adminCatalogGovernance.json";
import enAdminCatalogWaves from "../locales/en/adminCatalogWaves.json";
import enAdminGrievances from "../locales/en/adminGrievances.json";
import enAdminTrust from "../locales/en/adminTrust.json";
import enAdminCompliance from "../locales/en/adminCompliance.json";
import enAdminCoupons from "../locales/en/adminCoupons.json";
import enAdminCancellationFees from "../locales/en/adminCancellationFees.json";
import enAdminSubscriptions from "../locales/en/adminSubscriptions.json";
import enAdminFlags from "../locales/en/adminFlags.json";
import enAdminBrands from "../locales/en/adminBrands.json";
import enWave3AdminCatalog from "../locales/en/wave3AdminCatalog.json";
import enAdminSearchSynonyms from "../locales/en/adminSearchSynonyms.json";
import enAdminAdminUsers from "../locales/en/adminAdminUsers.json";
import enAdminCustomers from "../locales/en/adminCustomers.json";
import enAdminAudit from "../locales/en/adminAudit.json";
import enAdminReports from "../locales/en/adminReports.json";
import enAdminContent from "../locales/en/adminContent.json";
import enAdminToasts from "../locales/en/adminToasts.json";
import enSellerToasts from "../locales/en/sellerToasts.json";
import enCatalog from "../locales/en/catalog.json";
import enCheckout from "../locales/en/checkout.json";
import enDashboard from "../locales/en/dashboard.json";
import enPrivacy from "../locales/en/privacy.json";
import enNotifyPrefs from "../locales/en/notifyPrefs.json";
import enAdminNotifications from "../locales/en/adminNotifications.json";
import enAdminWave3Ops from "../locales/en/adminWave3Ops.json";
import enPwa from "../locales/en/pwa.json";
import enMfa from "../locales/en/mfa.json";
import enOrders from "../locales/en/orders.json";
import enSearch from "../locales/en/search.json";
import enStore from "../locales/en/store.json";
import enOnboarding from "../locales/en/onboarding.json";
import enProducts from "../locales/en/products.json";
import enModeration from "../locales/en/moderation.json";
import enDelivery from "../locales/en/delivery.json";
import enFulfilment from "../locales/en/fulfilment.json";
import enEarnings from "../locales/en/earnings.json";
import enFinance from "../locales/en/finance.json";
import enNotifications from "../locales/en/notifications.json";
import enLegal from "../locales/en/legal.json";
import enWishlist from "../locales/en/wishlist.json";
import enSupport from "../locales/en/support.json";
import enReturns from "../locales/en/returns.json";
import enReviews from "../locales/en/reviews.json";
import enAdminSupport from "../locales/en/adminSupport.json";
import enAdminReviews from "../locales/en/adminReviews.json";
import enAdminCms from "../locales/en/adminCms.json";
import enAdminMaker from "../locales/en/adminMaker.json";
import enSellerReviews from "../locales/en/sellerReviews.json";
import enSellerReturns from "../locales/en/sellerReturns.json";
import enSellerSupport from "../locales/en/sellerSupport.json";
import enSellerMaker from "../locales/en/sellerMaker.json";
import enSellerCommission from "../locales/en/sellerCommission.json";
import enWave3Seller from "../locales/en/wave3Seller.json";
import enSellerCoupons from "../locales/en/sellerCoupons.json";
import enSellerSubscription from "../locales/en/sellerSubscription.json";
import enWave3Storefront from "../locales/en/wave3Storefront.json";
import enAuth from "../locales/en/auth.json";
import enCommon from "../locales/en/common.json";
import hiAccount from "../locales/hi/account.json";
import hiAdminFinance from "../locales/hi/adminFinance.json";
import hiAdminDashboard from "../locales/hi/adminDashboard.json";
import hiAdminDeliveryExceptions from "../locales/hi/adminDeliveryExceptions.json";
import hiAdminReturns from "../locales/hi/adminReturns.json";
import hiAdminFees from "../locales/hi/adminFees.json";
import hiAdminSellers from "../locales/hi/adminSellers.json";
import hiAdminCatalogGovernance from "../locales/hi/adminCatalogGovernance.json";
import hiAdminCatalogWaves from "../locales/hi/adminCatalogWaves.json";
import hiAdminGrievances from "../locales/hi/adminGrievances.json";
import hiAdminTrust from "../locales/hi/adminTrust.json";
import hiAdminCompliance from "../locales/hi/adminCompliance.json";
import hiAdminCoupons from "../locales/hi/adminCoupons.json";
import hiAdminCancellationFees from "../locales/hi/adminCancellationFees.json";
import hiAdminSubscriptions from "../locales/hi/adminSubscriptions.json";
import hiAdminFlags from "../locales/hi/adminFlags.json";
import hiAdminBrands from "../locales/hi/adminBrands.json";
import hiWave3AdminCatalog from "../locales/hi/wave3AdminCatalog.json";
import hiAdminSearchSynonyms from "../locales/hi/adminSearchSynonyms.json";
import hiAdminAdminUsers from "../locales/hi/adminAdminUsers.json";
import hiAdminCustomers from "../locales/hi/adminCustomers.json";
import hiAdminAudit from "../locales/hi/adminAudit.json";
import hiAdminReports from "../locales/hi/adminReports.json";
import hiAdminContent from "../locales/hi/adminContent.json";
import hiAdminToasts from "../locales/hi/adminToasts.json";
import hiSellerToasts from "../locales/hi/sellerToasts.json";
import hiCatalog from "../locales/hi/catalog.json";
import hiCheckout from "../locales/hi/checkout.json";
import hiDashboard from "../locales/hi/dashboard.json";
import hiPrivacy from "../locales/hi/privacy.json";
import hiNotifyPrefs from "../locales/hi/notifyPrefs.json";
import hiAdminNotifications from "../locales/hi/adminNotifications.json";
import hiAdminWave3Ops from "../locales/hi/adminWave3Ops.json";
import hiPwa from "../locales/hi/pwa.json";
import hiMfa from "../locales/hi/mfa.json";
import hiOrders from "../locales/hi/orders.json";
import hiSearch from "../locales/hi/search.json";
import hiStore from "../locales/hi/store.json";
import hiOnboarding from "../locales/hi/onboarding.json";
import hiProducts from "../locales/hi/products.json";
import hiModeration from "../locales/hi/moderation.json";
import hiDelivery from "../locales/hi/delivery.json";
import hiFulfilment from "../locales/hi/fulfilment.json";
import hiEarnings from "../locales/hi/earnings.json";
import hiFinance from "../locales/hi/finance.json";
import hiNotifications from "../locales/hi/notifications.json";
import hiLegal from "../locales/hi/legal.json";
import hiWishlist from "../locales/hi/wishlist.json";
import hiSupport from "../locales/hi/support.json";
import hiReturns from "../locales/hi/returns.json";
import hiReviews from "../locales/hi/reviews.json";
import hiAdminSupport from "../locales/hi/adminSupport.json";
import hiAdminReviews from "../locales/hi/adminReviews.json";
import hiAdminCms from "../locales/hi/adminCms.json";
import hiAdminMaker from "../locales/hi/adminMaker.json";
import hiSellerReviews from "../locales/hi/sellerReviews.json";
import hiSellerReturns from "../locales/hi/sellerReturns.json";
import hiSellerSupport from "../locales/hi/sellerSupport.json";
import hiSellerMaker from "../locales/hi/sellerMaker.json";
import hiSellerCommission from "../locales/hi/sellerCommission.json";
import hiWave3Seller from "../locales/hi/wave3Seller.json";
import hiSellerCoupons from "../locales/hi/sellerCoupons.json";
import hiSellerSubscription from "../locales/hi/sellerSubscription.json";
import hiWave3Storefront from "../locales/hi/wave3Storefront.json";
import hiAuth from "../locales/hi/auth.json";
import hiCommon from "../locales/hi/common.json";

export const locales = ["en", "hi"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

export const catalogues = {
  en: {
    common: enCommon,
    auth: enAuth,
    account: enAccount,
    privacy: enPrivacy,
    notifyPrefs: enNotifyPrefs,
    adminNotifications: enAdminNotifications,
    adminWave3Ops: enAdminWave3Ops,
    mfa: enMfa,
    pwa: enPwa,
    catalog: enCatalog,
    checkout: enCheckout,
    orders: enOrders,
    search: enSearch,
    store: enStore,
    onboarding: enOnboarding,
    products: enProducts,
    moderation: enModeration,
    delivery: enDelivery,
    fulfilment: enFulfilment,
    earnings: enEarnings,
    finance: enFinance,
    notifications: enNotifications,
    dashboard: enDashboard,
    adminDashboard: enAdminDashboard,
    adminFinance: enAdminFinance,
    adminDeliveryExceptions: enAdminDeliveryExceptions,
    adminReturns: enAdminReturns,
    adminFees: enAdminFees,
    adminSellers: enAdminSellers,
    adminCatalogGovernance: enAdminCatalogGovernance,
    adminCatalogWaves: enAdminCatalogWaves,
    adminGrievances: enAdminGrievances,
    adminTrust: enAdminTrust,
    adminCompliance: enAdminCompliance,
    adminCoupons: enAdminCoupons,
    adminCancellationFees: enAdminCancellationFees,
    adminSubscriptions: enAdminSubscriptions,
    adminFlags: enAdminFlags,
    adminSearchSynonyms: enAdminSearchSynonyms,
    adminBrands: enAdminBrands,
    wave3AdminCatalog: enWave3AdminCatalog,
    adminAdminUsers: enAdminAdminUsers,
    adminCustomers: enAdminCustomers,
    adminAudit: enAdminAudit,
    adminReports: enAdminReports,
    adminContent: enAdminContent,
    adminToasts: enAdminToasts,
    sellerToasts: enSellerToasts,
    legal: enLegal,
    wishlist: enWishlist,
    support: enSupport,
    returns: enReturns,
    reviews: enReviews,
    adminSupport: enAdminSupport,
    adminReviews: enAdminReviews,
    adminCms: enAdminCms,
    adminMaker: enAdminMaker,
    sellerReviews: enSellerReviews,
    sellerReturns: enSellerReturns,
    sellerSupport: enSellerSupport,
    sellerMaker: enSellerMaker,
    sellerCommission: enSellerCommission,
    wave3Seller: enWave3Seller,
    sellerCoupons: enSellerCoupons,
    sellerSubscription: enSellerSubscription,
    wave3Storefront: enWave3Storefront,
  },
  hi: {
    common: hiCommon,
    auth: hiAuth,
    account: hiAccount,
    privacy: hiPrivacy,
    notifyPrefs: hiNotifyPrefs,
    adminNotifications: hiAdminNotifications,
    adminWave3Ops: hiAdminWave3Ops,
    mfa: hiMfa,
    pwa: hiPwa,
    catalog: hiCatalog,
    checkout: hiCheckout,
    orders: hiOrders,
    search: hiSearch,
    store: hiStore,
    onboarding: hiOnboarding,
    products: hiProducts,
    moderation: hiModeration,
    delivery: hiDelivery,
    fulfilment: hiFulfilment,
    earnings: hiEarnings,
    finance: hiFinance,
    notifications: hiNotifications,
    dashboard: hiDashboard,
    adminDashboard: hiAdminDashboard,
    adminFinance: hiAdminFinance,
    adminDeliveryExceptions: hiAdminDeliveryExceptions,
    adminReturns: hiAdminReturns,
    adminFees: hiAdminFees,
    adminSellers: hiAdminSellers,
    adminCatalogGovernance: hiAdminCatalogGovernance,
    adminCatalogWaves: hiAdminCatalogWaves,
    adminGrievances: hiAdminGrievances,
    adminTrust: hiAdminTrust,
    adminCompliance: hiAdminCompliance,
    adminCoupons: hiAdminCoupons,
    adminCancellationFees: hiAdminCancellationFees,
    adminSubscriptions: hiAdminSubscriptions,
    adminFlags: hiAdminFlags,
    adminSearchSynonyms: hiAdminSearchSynonyms,
    adminBrands: hiAdminBrands,
    wave3AdminCatalog: hiWave3AdminCatalog,
    adminAdminUsers: hiAdminAdminUsers,
    adminCustomers: hiAdminCustomers,
    adminAudit: hiAdminAudit,
    adminReports: hiAdminReports,
    adminContent: hiAdminContent,
    adminToasts: hiAdminToasts,
    sellerToasts: hiSellerToasts,
    legal: hiLegal,
    wishlist: hiWishlist,
    support: hiSupport,
    returns: hiReturns,
    reviews: hiReviews,
    adminSupport: hiAdminSupport,
    adminReviews: hiAdminReviews,
    adminCms: hiAdminCms,
    adminMaker: hiAdminMaker,
    sellerReviews: hiSellerReviews,
    sellerReturns: hiSellerReturns,
    sellerSupport: hiSellerSupport,
    sellerMaker: hiSellerMaker,
    sellerCommission: hiSellerCommission,
    wave3Seller: hiWave3Seller,
    sellerCoupons: hiSellerCoupons,
    sellerSubscription: hiSellerSubscription,
    wave3Storefront: hiWave3Storefront,
  },
} as const;

export type Namespace = keyof (typeof catalogues)["en"];

/**
 * The messages for one locale, limited to the namespaces a page needs so the client bundle only
 * carries what that route renders.
 */
export function getMessages<N extends Namespace>(
  locale: Locale,
  namespaces: readonly N[],
): { [K in N]: (typeof catalogues)["en"][K] } {
  const out = {} as { [K in N]: (typeof catalogues)["en"][K] };
  for (const ns of namespaces) out[ns] = catalogues[locale][ns];
  return out;
}
