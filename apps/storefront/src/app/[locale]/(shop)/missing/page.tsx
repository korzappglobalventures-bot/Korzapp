import { notFound } from "next/navigation";

// Target of the proxy's rewrite for an unknown /c/{slug}, /shop/{slug} or /p/{slug} (src/proxy.ts,
// DBSCHEMA C-220, C-221). It calls
// notFound() while prerendering, so it is a static page served with a real 404 status, inside the
// shop layout and its not-found view, in the visitor's language. A streamed page cannot do this:
// once its shell is sent, the status is fixed at 200.
export default function MissingPage(): never {
  notFound();
}
