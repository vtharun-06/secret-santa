// Curated gift ideas. Prices are rough ₹ estimates. "tone" picks the tile colour.
export interface GiftIdea { name: string; emoji: string; price: number; tag: string; tone: number }

export const GIFT_IDEAS: GiftIdea[] = [
  ["Scented candle", "🕯️", 299, "Home"], ["Ceramic coffee mug", "☕", 349, "Kitchen"], ["Festive socks", "🧦", 249, "Clothing"],
  ["Mini succulent plant", "🪴", 199, "Home"], ["Hot chocolate kit", "🍫", 399, "Food"], ["Pocket notebook set", "📓", 249, "Stationery"],
  ["Gel pen set", "🖊️", 299, "Stationery"], ["Gingerbread cookie box", "🍪", 449, "Food"], ["Fairy lights", "✨", 399, "Home"],
  ["Jigsaw puzzle", "🧩", 499, "Games"], ["Playing cards", "🃏", 199, "Games"], ["Fuzzy winter beanie", "🧢", 499, "Clothing"],
  ["Premium tea sampler", "🍵", 599, "Food"], ["Photo frame", "🖼️", 499, "Home"], ["Phone stand", "📱", 399, "Tech"],
  ["Scarf", "🧣", 799, "Clothing"], ["Board game", "🎲", 899, "Games"], ["Insulated bottle", "🧴", 799, "Kitchen"],
  ["Dry fruit gift box", "🥜", 899, "Food"], ["Aroma diffuser", "🌸", 999, "Home"], ["Desk organiser", "🗂️", 699, "Stationery"],
  ["Book (bestseller)", "📚", 599, "Books"], ["Cosy throw blanket", "🛋️", 1199, "Home"], ["Wireless earbuds", "🎧", 1499, "Tech"],
  ["Bluetooth speaker", "🔊", 1799, "Tech"], ["Leather wallet", "👛", 1299, "Fashion"], ["Chocolate hamper", "🎁", 1499, "Food"],
  ["Fitness band", "⌚", 1999, "Tech"], ["Sunglasses", "🕶️", 1499, "Fashion"], ["Handbag / tote", "👜", 1899, "Fashion"],
  ["Coffee maker (French press)", "🫖", 1699, "Kitchen"], ["Perfume gift set", "🧴", 2499, "Beauty"], ["Backpack", "🎒", 2299, "Fashion"],
  ["Wrist watch", "⌚", 2799, "Fashion"], ["Yoga mat", "🧘", 899, "Fitness"], ["Water bottle (steel)", "🥤", 599, "Fitness"], ["Sketchbook & pencils", "🎨", 699, "Hobby"],
  ["Acoustic guitar (starter)", "🎸", 4999, "Hobby"], ["Camera tripod", "📷", 1299, "Tech"], ["Power bank", "🔋", 1199, "Tech"], ["Laptop sleeve", "💼", 899, "Tech"],
  ["Table lamp", "💡", 1299, "Home"], ["Cushion cover set", "🛏️", 599, "Home"], ["Wall clock", "🕰️", 899, "Home"], ["Lego-style building set", "🧱", 1999, "Games"],
  ["Teddy bear", "🧸", 499, "Kids"], ["Kids story books", "📖", 399, "Kids"], ["Chess set", "♟️", 799, "Games"], ["Cookbook", "🍳", 699, "Books"],
  ["Cake / cupcake box", "🧁", 799, "Food"], ["Wine glasses set", "🍷", 1299, "Kitchen"], ["Cutting board", "🔪", 699, "Kitchen"], ["Hair dryer", "💇", 1599, "Beauty"],
  ["Lipstick set", "💄", 899, "Beauty"], ["Bath bombs", "🛁", 499, "Beauty"], ["Umbrella", "☂️", 449, "Fashion"], ["Gloves", "🧤", 399, "Clothing"],
  ["Hoodie", "👕", 1799, "Clothing"], ["Running shoes", "👟", 3499, "Fashion"], ["Headphones (over-ear)", "🎧", 2999, "Tech"], ["Mechanical keyboard", "⌨️", 3999, "Tech"],
  ["Telescope (beginner)", "🔭", 4499, "Hobby"], ["Plant pot set", "🪴", 599, "Home"], ["Christmas ornaments", "🎄", 349, "Festive"], ["Santa hat & decor", "🎅", 299, "Festive"],
  ["Smart watch", "⌚", 3999, "Tech"], ["Air fryer", "🍟", 4499, "Kitchen"], ["Skincare gift set", "🧖", 2999, "Beauty"],
].map(([name, emoji, price, tag], i) => ({ name, emoji, price, tag, tone: i % 6 }) as GiftIdea);

/** Real photo from Wikimedia Commons (free-licensed), looked up in the browser and cached. */
export async function giftPhoto(name: string): Promise<string | null> {
  const key = "ss-gift-photo:" + name;
  try {
    const hit = sessionStorage.getItem(key);
    if (hit !== null) return hit || null;
  } catch {}
  const q = name.replace(/\(.*?\)/g, "").replace(/&/g, " ").replace(/\//g, " ").trim();
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=6" +
    "&gsrsearch=" + encodeURIComponent(`${q} filetype:bitmap`) + "&prop=imageinfo&iiprop=url|mime&iiurlwidth=420";
  let found = "";
  try {
    const r = await fetch(url);
    const j = await r.json();
    const pages = Object.values(j?.query?.pages ?? {}) as { index: number; imageinfo?: { thumburl?: string; mime?: string }[] }[];
    pages.sort((a, b) => a.index - b.index);
    found = pages.find((p) => p.imageinfo?.[0]?.mime === "image/jpeg" && p.imageinfo[0].thumburl)?.imageinfo?.[0]?.thumburl ?? "";
  } catch {}
  try { sessionStorage.setItem(key, found); } catch {}
  return found || null;
}

/** Ideas near the budget: from ~35% up to 100% of it (all of them when there is no budget). */
export function giftsFor(budget: number | null): GiftIdea[] {
  const max = budget ?? Infinity;
  const min = budget ? budget * 0.35 : 0;
  const hits = GIFT_IDEAS.filter((g) => g.price <= max && g.price >= min);
  return (hits.length ? hits : GIFT_IDEAS.filter((g) => g.price <= max).slice(-6)).sort((a, b) => b.price - a.price);
}
