/**
 * The maker story. `story` is text the seller typed: it is rendered only as a React text node
 * (escaped, line breaks kept with CSS), never as HTML, and links in it are not made clickable.
 */
export function ShopStory({
  heading,
  note,
  empty,
  story,
}: {
  heading: string;
  note: string;
  empty: string;
  story: string | null;
}) {
  return (
    <section
      aria-labelledby="shop-story"
      className="flex flex-col gap-2 rounded-2xl border border-border p-4 sm:p-6"
    >
      <h2 id="shop-story" className="text-lg font-semibold">
        {heading}
      </h2>
      {story ? (
        <>
          <p className="max-w-prose whitespace-pre-line break-words">{story}</p>
          <p className="text-sm text-muted-foreground">{note}</p>
        </>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
