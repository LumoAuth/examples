export interface Product {
  sku: string;
  name: string;
  subtitle: string;
  priceCents: number;
  category: string;
  badge: string;
  details: string;
}

export const CATALOG: Product[] = [
  {
    sku: 'kettle-gooseneck',
    name: 'Electric Kettle',
    subtitle: '0.9L matte-black stainless steel gooseneck kettle with variable temperature hold.',
    priceCents: 8900,
    category: 'Brewing',
    badge: 'Bestseller',
    details: 'Precision pour spout, 1°C dial, 60-minute hold.',
  },
  {
    sku: 'mug-stoneware',
    name: 'Stoneware Mug',
    subtitle: 'Wheel-thrown 320ml speckled clay mug with unglazed terracotta foot.',
    priceCents: 2400,
    category: 'Tableware',
    badge: 'Small batch',
    details: 'Kiln-fired satin glaze, dishwasher safe.',
  },
  {
    sku: 'grinder-burr',
    name: 'Burr Grinder',
    subtitle: '40-step hardened steel conical burr grinder for pour-over, immersion, and espresso.',
    priceCents: 14500,
    category: 'Brewing',
    badge: 'Staff pick',
    details: 'Low-retention chute, anti-static grounds catch.',
  },
];

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100);
}
