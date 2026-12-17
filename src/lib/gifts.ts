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
  ["Smart watch", "⌚", 3999, "Tech"], ["Air fryer", "🍟", 4499, "Kitchen"], ["Skincare gift set", "🧖", 2999, "Beauty"],
].map(([name, emoji, price, tag], i) => ({ name, emoji, price, tag, tone: i % 6 }) as GiftIdea);

/** Ideas near the budget: from ~35% up to 100% of it (all of them when there is no budget). */
export function giftsFor(budget: number | null): GiftIdea[] {
  const max = budget ?? Infinity;
  const min = budget ? budget * 0.35 : 0;
  const hits = GIFT_IDEAS.filter((g) => g.price <= max && g.price >= min);
  return (hits.length ? hits : GIFT_IDEAS.filter((g) => g.price <= max).slice(-6)).sort((a, b) => b.price - a.price);
}
