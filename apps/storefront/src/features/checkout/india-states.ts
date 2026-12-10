// GST state / union territory codes a delivery address can use. Mirrors the allow-list in
// supabase/migrations/0037_rpc_addresses.sql (api.save_address): 01-24, 26, 27, 29-38.
// Left out on purpose: 25 (Daman and Diu, merged into 26), 28 (Andhra Pradesh before the split,
// replaced by 37), 97 (other territory) and 99 (centre jurisdiction). Keep both lists in step.
import type { Locale } from "@korza/i18n";

export type IndiaState = { code: string; name: string; nameHi: string };

export const INDIA_STATES: readonly IndiaState[] = [
  { code: "01", name: "Jammu and Kashmir", nameHi: "जम्मू और कश्मीर" },
  { code: "02", name: "Himachal Pradesh", nameHi: "हिमाचल प्रदेश" },
  { code: "03", name: "Punjab", nameHi: "पंजाब" },
  { code: "04", name: "Chandigarh", nameHi: "चंडीगढ़" },
  { code: "05", name: "Uttarakhand", nameHi: "उत्तराखंड" },
  { code: "06", name: "Haryana", nameHi: "हरियाणा" },
  { code: "07", name: "Delhi", nameHi: "दिल्ली" },
  { code: "08", name: "Rajasthan", nameHi: "राजस्थान" },
  { code: "09", name: "Uttar Pradesh", nameHi: "उत्तर प्रदेश" },
  { code: "10", name: "Bihar", nameHi: "बिहार" },
  { code: "11", name: "Sikkim", nameHi: "सिक्किम" },
  { code: "12", name: "Arunachal Pradesh", nameHi: "अरुणाचल प्रदेश" },
  { code: "13", name: "Nagaland", nameHi: "नागालैंड" },
  { code: "14", name: "Manipur", nameHi: "मणिपुर" },
  { code: "15", name: "Mizoram", nameHi: "मिज़ोरम" },
  { code: "16", name: "Tripura", nameHi: "त्रिपुरा" },
  { code: "17", name: "Meghalaya", nameHi: "मेघालय" },
  { code: "18", name: "Assam", nameHi: "असम" },
  { code: "19", name: "West Bengal", nameHi: "पश्चिम बंगाल" },
  { code: "20", name: "Jharkhand", nameHi: "झारखंड" },
  { code: "21", name: "Odisha", nameHi: "ओडिशा" },
  { code: "22", name: "Chhattisgarh", nameHi: "छत्तीसगढ़" },
  { code: "23", name: "Madhya Pradesh", nameHi: "मध्य प्रदेश" },
  { code: "24", name: "Gujarat", nameHi: "गुजरात" },
  {
    code: "26",
    name: "Dadra and Nagar Haveli and Daman and Diu",
    nameHi: "दादरा और नगर हवेली और दमन और दीव",
  },
  { code: "27", name: "Maharashtra", nameHi: "महाराष्ट्र" },
  { code: "29", name: "Karnataka", nameHi: "कर्नाटक" },
  { code: "30", name: "Goa", nameHi: "गोवा" },
  { code: "31", name: "Lakshadweep", nameHi: "लक्षद्वीप" },
  { code: "32", name: "Kerala", nameHi: "केरल" },
  { code: "33", name: "Tamil Nadu", nameHi: "तमिलनाडु" },
  { code: "34", name: "Puducherry", nameHi: "पुदुचेरी" },
  { code: "35", name: "Andaman and Nicobar Islands", nameHi: "अंडमान और निकोबार द्वीप समूह" },
  { code: "36", name: "Telangana", nameHi: "तेलंगाना" },
  { code: "37", name: "Andhra Pradesh", nameHi: "आंध्र प्रदेश" },
  { code: "38", name: "Ladakh", nameHi: "लद्दाख" },
];

const BY_CODE = new Map(INDIA_STATES.map((s) => [s.code, s] as const));

export const isStateCode = (code: string): boolean => BY_CODE.has(code);

/** Display name in the page language; falls back to the raw code for an unknown value. */
export function stateName(code: string, locale: Locale): string {
  const s = BY_CODE.get(code);
  if (!s) return code;
  return locale === "hi" ? s.nameHi : s.name;
}

/** The list sorted by display name in the page language (for a select). */
export function sortedStates(locale: Locale): IndiaState[] {
  const name = (s: IndiaState) => (locale === "hi" ? s.nameHi : s.name);
  return [...INDIA_STATES].sort((a, b) => name(a).localeCompare(name(b), locale));
}
