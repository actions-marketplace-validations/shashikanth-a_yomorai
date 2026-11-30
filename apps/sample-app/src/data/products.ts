export type Category = 'Kitchen' | 'Lighting' | 'Textiles';

export interface Product {
  id: string;
  name: string;
  category: Category;
  /** Price in pence. */
  price: number;
  description: string;
  image: string;
  featured: boolean;
}

export const categories: readonly Category[] = ['Kitchen', 'Lighting', 'Textiles'];

export const products: readonly Product[] = [
  {
    id: 'stoneware-mug',
    name: 'Stoneware Mug',
    category: 'Kitchen',
    price: 1400,
    description: 'A hand-glazed mug with a wide handle that holds a generous 350 ml.',
    image: '/images/products/stoneware-mug.svg',
    featured: true,
  },
  {
    id: 'oak-serving-board',
    name: 'Oak Serving Board',
    category: 'Kitchen',
    price: 3200,
    description: 'Solid oak board, oiled by hand, for bread, cheese and everything between.',
    image: '/images/products/oak-serving-board.svg',
    featured: false,
  },
  {
    id: 'speckled-bowl',
    name: 'Speckled Bowl',
    category: 'Kitchen',
    price: 1800,
    description: 'A deep everyday bowl in speckled clay, safe for the oven and the dishwasher.',
    image: '/images/products/speckled-bowl.svg',
    featured: true,
  },
  {
    id: 'linen-throw',
    name: 'Linen Throw',
    category: 'Textiles',
    price: 6800,
    description: 'Stone-washed linen throw that softens with every wash.',
    image: '/images/products/linen-throw.svg',
    featured: true,
  },
  {
    id: 'wool-cushion',
    name: 'Wool Cushion',
    category: 'Textiles',
    price: 4200,
    description: 'A plump square cushion woven from undyed wool.',
    image: '/images/products/wool-cushion.svg',
    featured: false,
  },
  {
    id: 'brass-table-lamp',
    name: 'Brass Table Lamp',
    category: 'Lighting',
    price: 9600,
    description: 'A compact lamp in brushed brass with a warm, dimmable glow.',
    image: '/images/products/brass-table-lamp.svg',
    featured: true,
  },
  {
    id: 'beeswax-candle',
    name: 'Beeswax Candle',
    category: 'Lighting',
    price: 1200,
    description: 'Pure beeswax pillar candle with a forty hour burn time.',
    image: '/images/products/beeswax-candle.svg',
    featured: false,
  },
  {
    id: 'paper-lantern',
    name: 'Paper Lantern',
    category: 'Lighting',
    price: 2400,
    description: 'A folding paper lantern that packs flat and diffuses light evenly.',
    image: '/images/products/paper-lantern.svg',
    featured: false,
  },
];

export function findProduct(id: string | undefined): Product | undefined {
  return products.find((product) => product.id === id);
}

export function formatPrice(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}
