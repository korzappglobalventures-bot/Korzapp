import {
  BookOpen,
  Cookie,
  Flower2,
  Gem,
  Gift,
  Lamp,
  Leaf,
  Package,
  Palette,
  Shirt,
  ShoppingBag,
  Sofa,
  UtensilsCrossed,
} from "@korza/ui";
import type { ComponentType, SVGProps } from "react";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

// Categories come from the database and have no picture, so a tile gets an icon from words in its slug or name.
// Display only: a category that matches nothing gets the shopping-bag icon. Order matters: the first match wins.
const RULES: ReadonlyArray<readonly [RegExp, Icon]> = [
  [/sweet|mithai|namkeen|snack|bakery|cake|मिठाई|नमकीन/i, Cookie],
  [/food|pickle|spice|masala|grocery|kitchen|pantry|खाद्य|अचार|मसाला/i, UtensilsCrossed],
  [/sari|saree|doria|textile|cloth|apparel|fashion|kurta|dupatta|wear|साड़ी|कपड़/i, Shirt],
  [/jewel|jewellery|jewelry|gem|bangle|आभूषण|गहन/i, Gem],
  [/decor|lamp|light|diya|décor|सजावट/i, Lamp],
  [/furniture|home|living|सामान|घर/i, Sofa],
  [/craft|art|paint|handicraft|pottery|stone|कला|शिल्प/i, Palette],
  [/gift|festive|wedding|उपहार|तोहफ/i, Gift],
  [/book|stationery|school|student|किताब|स्टेशनरी/i, BookOpen],
  [/flower|puja|pooja|plant|garden|फूल|पूजा/i, Flower2],
  [/organic|natural|herbal|ayurved|जैविक/i, Leaf],
  [/pack|box|essentials|daily/i, Package],
];

export function categoryIcon(slug: string, name: string): Icon {
  const text = `${slug} ${name}`;
  for (const [re, icon] of RULES) if (re.test(text)) return icon;
  return ShoppingBag;
}
