// Legacy v1 envelope (dev KEK, additional data = field name). The implementation moved to ../_shared/kyc-envelope.ts with the v2 envelope
// (DBSCHEMA C-173); these names stay so the old tests keep running. New values are written as v2 by handler.ts.
export {
  encryptLegacyV1 as encryptField,
  decryptLegacyV1 as decryptField,
} from "../_shared/kyc-envelope.ts";
