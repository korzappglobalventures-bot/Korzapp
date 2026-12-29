import {
  Armchair,
  Bed,
  BookOpen,
  Cookie,
  Flower2,
  Footprints,
  Gem,
  Gift,
  HeartPulse,
  Lamp,
  Leaf,
  Package,
  Palette,
  PawPrint,
  Puzzle,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  SprayCan,
  Sprout,
  UtensilsCrossed,
} from "@korza/ui";
import type { ComponentType, SVGProps } from "react";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

// Categories come from the database and have no picture, so a tile gets an icon from words in its slug or name.
// Display only: a category that matches nothing gets the shopping-bag icon.
// Order matters: the first match wins, so the specific words come before the broad ones ("bedding and home furnishing"
// must reach the bed before the word "home" can; "cleaning and household" must reach the spray can first).
const RULES: ReadonlyArray<readonly [RegExp, Icon]> = [
  [/bedding|bedsheet|mattress|pillow|blanket|बिस्तर|चादर/i, Bed],
  [/clean|detergent|household|laundry|सफाई|घरेलू/i, SprayCan],
  [/pet\b|pets\b|dog|cat food|पालतू/i, PawPrint],
  [/toy|game|puzzle|खिलौन|खेल/i, Puzzle],
  [/electronic|gadget|mobile|phone|charger|इलेक्ट्रॉनिक/i, Smartphone],
  [/beauty|personal care|cosmetic|skincare|makeup|सौंदर्य/i, Sparkles],
  [/health|wellness|medic|fitness|स्वास्थ्य|सेहत/i, HeartPulse],
  [/plant|garden|nursery|seed|पौधे|बागवानी/i, Sprout],
  [/puja|pooja|festival|flower|फूल|पूजा|त्योहार/i, Flower2],
  [/footwear|shoe|sandal|slipper|chappal|जूत|चप्पल/i, Footprints],
  [
    /sweet|mithai|namkeen|snack|bakery|cake|food|pickle|spice|masala|grocery|pantry|खाद्य|अचार|मसाला|मिठाई|नमकीन/i,
    Cookie,
  ],
  [/kitchen|dining|cookware|utensil|रसोई/i, UtensilsCrossed],
  [/sari|saree|doria|textile|cloth|apparel|fashion|kurta|dupatta|wear|साड़ी|कपड़|फैशन/i, Shirt],
  [/jewel|gem|bangle|आभूषण|गहन/i, Gem],
  [/decor|lamp|light|diya|décor|सजावट/i, Lamp],
  [/furniture|sofa|home|living|फर्नीचर|घर/i, Armchair],
  [/craft|paint|pottery|stone|कला|शिल्प/i, Palette],
  [/gift|hamper|wedding|उपहार|तोहफ/i, Gift],
  [/book|stationery|school|student|किताब|स्टेशनरी/i, BookOpen],
  [/organic|natural|herbal|ayurved|जैविक/i, Leaf],
  [/pack|box|essentials|daily/i, Package],
];

export function categoryIcon(slug: string, name: string): Icon {
  const text = `${slug} ${name}`;
  for (const [re, icon] of RULES) if (re.test(text)) return icon;
  return ShoppingBag;
}
