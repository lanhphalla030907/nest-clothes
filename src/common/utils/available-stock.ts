
export interface StockCounters {
  quantity: number;
  reservedQuantity: number;
}

export function availableStock(counters: StockCounters): number {
  return counters.quantity - counters.reservedQuantity;
}

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

export const LOW_STOCK_THRESHOLD = 10;
export function stockStatusFor(available: number): StockStatus {
  if (available <= 0) return 'OUT_OF_STOCK';
  if (available <= LOW_STOCK_THRESHOLD) return 'LOW_STOCK';
  return 'IN_STOCK';
}
