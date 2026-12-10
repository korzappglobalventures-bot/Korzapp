import { supabaseEnv } from "../../lib/env";

/**
 * The demo seed stores images as '/demo/<slug>.jpg' (served from /public). Those files do not
 * exist yet, so while this is false such paths resolve to null and the UI shows its placeholder
 * instead of a broken-image icon. Flip it to true when real files are added under /public/demo.
 */
export const DEMO_IMAGES_AVAILABLE = false;

/** Turn a stored media path into a URL, or null when there is nothing safe to show. */
export function imageUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith("/")) {
    if (path.startsWith("/demo/") && !DEMO_IMAGES_AVAILABLE) return null;
    return path;
  }
  const { url } = supabaseEnv();
  return `${url}/storage/v1/object/public/${path.replace(/^\/+/, "")}`;
}
