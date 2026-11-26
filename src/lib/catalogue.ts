// Explicit synthetic catalogue. Candidate stock is advisory and never fulfills an order.
export const catalogue = [
  {
    sku: "MUG-SAGE",
    name: "鼠尾草绿陶瓷杯",
    category: "杯具",
    material: "陶瓷",
    capacityMl: 350,
    priceCents: 9900,
    stock: 12,
  },
  {
    sku: "MUG-CREAM",
    name: "奶油白陶瓷杯",
    category: "杯具",
    material: "陶瓷",
    capacityMl: 350,
    priceCents: 8900,
    stock: 8,
  },
  {
    sku: "MUG-STEEL",
    name: "双层不锈钢杯",
    category: "杯具",
    material: "不锈钢",
    capacityMl: 400,
    priceCents: 12900,
    stock: 6,
  },
  {
    sku: "MUG-GLASS",
    name: "耐热玻璃杯",
    category: "杯具",
    material: "玻璃",
    capacityMl: 350,
    priceCents: 7900,
    stock: 0,
  },
] as const;
