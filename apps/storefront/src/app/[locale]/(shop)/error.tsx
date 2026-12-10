"use client";

import { CatalogErrorView } from "../../../features/catalog/status-views";

export default function ShopError({ reset }: { error: Error; reset: () => void }) {
  return <CatalogErrorView reset={reset} />;
}
