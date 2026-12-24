import { describe, expect, it } from "vitest";
import { parseAttachmentIds } from "./attachment-ids";

const A = "5a229000-0000-7000-8000-0000000000a1";
const B = "5a229000-0000-7000-8000-0000000000a2";
const C = "5a229000-0000-7000-8000-0000000000a3";
const D = "5a229000-0000-7000-8000-0000000000a4";

describe("parseAttachmentIds", () => {
  it("empty means none", () => expect(parseAttachmentIds("")).toEqual([]));
  it("keeps one to three uuids in order", () => {
    expect(parseAttachmentIds(A)).toEqual([A]);
    expect(parseAttachmentIds(`${A},${B},${C}`)).toEqual([A, B, C]);
  });
  it("refuses a fourth, a repeat and anything that is not a uuid", () => {
    expect(parseAttachmentIds(`${A},${B},${C},${D}`)).toBeNull();
    expect(parseAttachmentIds(`${A},${A}`)).toBeNull();
    expect(parseAttachmentIds(`${A},../x`)).toBeNull();
    expect(parseAttachmentIds(`${A},`)).toBeNull();
  });
});
