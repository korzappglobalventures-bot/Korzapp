const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "a,b,c" of file uuids; empty is none. Null when anything is not a uuid, repeats, or there are more than three. */
export function parseAttachmentIds(raw: string): string[] | null {
  if (raw === "") return [];
  const ids = raw.split(",");
  if (ids.length > 3 || ids.some((i) => !UUID.test(i)) || new Set(ids).size !== ids.length)
    return null;
  return ids;
}
