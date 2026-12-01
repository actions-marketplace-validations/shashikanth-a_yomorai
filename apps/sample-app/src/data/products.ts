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
  /** Average review score out of 5. */
  rating: number;
  reviews: number;
  badge?: string;
  /** Short label and value pairs shown on the product page. */
  facts: readonly (readonly [label: string, value: string])[];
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
    rating: 4.9,
    reviews: 214,
    badge: 'Bestseller',
    facts: [
      ['Material', 'Glazed stoneware'],
      ['Capacity', '350 ml'],
      ['Care', 'Dishwasher safe'],
    ],
  },
  {
    id: 'oak-serving-board',
    name: 'Oak Serving Board',
    category: 'Kitchen',
    price: 3200,
    description: 'Solid oak board, oiled by hand, for bread, cheese and everything between.',
    image: '/images/products/oak-serving-board.svg',
    featured: false,
    rating: 4.7,
    reviews: 88,
    facts: [
      ['Material', 'Solid European oak'],
      ['Size', '48 × 22 cm'],
      ['Care', 'Hand wash, oil monthly'],
    ],
  },
  {
    id: 'speckled-bowl',
    name: 'Speckled Bowl',
    category: 'Kitchen',
    price: 1800,
    description: 'A deep everyday bowl in speckled clay, safe for the oven and the dishwasher.',
    image: '/images/products/speckled-bowl.svg',
    featured: true,
    rating: 4.8,
    reviews: 131,
    facts: [
      ['Material', 'Speckled stoneware'],
      ['Diameter', '16 cm'],
      ['Care', 'Oven and dishwasher safe'],
    ],
  },
  {
    id: 'linen-throw',
    name: 'Linen Throw',
    category: 'Textiles',
    price: 6800,
    description: 'Stone-washed linen throw that softens with every wash.',
    image: '/images/products/linen-throw.svg',
    featured: true,
    rating: 4.9,
    reviews: 97,
    badge: 'New in',
    facts: [
      ['Material', '100% European linen'],
      ['Size', '130 × 170 cm'],
      ['Care', 'Machine wash at 40°C'],
    ],
  },
  {
    id: 'wool-cushion',
    name: 'Wool Cushion',
    category: 'Textiles',
    price: 4200,
    description: 'A plump square cushion woven from undyed wool.',
    image: '/images/products/wool-cushion.svg',
    featured: false,
    rating: 4.6,
    reviews: 54,
    facts: [
      ['Material', 'Undyed British wool'],
      ['Size', '45 × 45 cm'],
      ['Filling', 'Feather and down'],
    ],
  },
  {
    id: 'brass-table-lamp',
    name: 'Brass Table Lamp',
    category: 'Lighting',
    price: 9600,
    description: 'A compact lamp in brushed brass with a warm, dimmable glow.',
    image: '/images/products/brass-table-lamp.svg',
    featured: true,
    rating: 4.8,
    reviews: 63,
    badge: 'Limited run',
    facts: [
      ['Material', 'Brushed brass, linen'],
      ['Height', '42 cm'],
      ['Bulb', 'E14, dimmable'],
    ],
  },
  {
    id: 'beeswax-candle',
    name: 'Beeswax Candle',
    category: 'Lighting',
    price: 1200,
    description: 'Pure beeswax pillar candle with a forty hour burn time.',
    image: '/images/products/beeswax-candle.svg',
    featured: false,
    rating: 4.7,
    reviews: 176,
    facts: [
      ['Material', 'Pure beeswax'],
      ['Burn time', '40 hours'],
      ['Size', '7 × 10 cm'],
    ],
  },
  {
    id: 'paper-lantern',
    name: 'Paper Lantern',
    category: 'Lighting',
    price: 2400,
    description: 'A folding paper lantern that packs flat and diffuses light evenly.',
    image: '/images/products/paper-lantern.svg',
    featured: false,
    rating: 4.5,
    reviews: 42,
    facts: [
      ['Material', 'Mulberry paper'],
      ['Diameter', '45 cm'],
      ['Fitting', 'Ceiling pendant'],
    ],
  },
];

export function findProduct(id: string | undefined): Product | undefined {
  return products.find((product) => product.id === id);
}

export function formatPrice(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}
