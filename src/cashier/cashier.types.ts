import type { PosPaymentMethod } from '../pos/dto/create-pos-sale.dto.js';

/** One currency's collected total. Currencies are never added together. */
export interface CashierCurrencyTotals {
  currency: string;
  totalAmount: string;
  transactionCount: number;
  itemCount: number;
}

/** One method/currency pair. `method` is the persisted POS method value. */
export interface CashierMethodTotals {
  currency: string;
  method: PosPaymentMethod;
  count: number;
  amount: string;
}

/** One calendar day in the business timezone, split by transaction currency. */
export interface CashierDailySale {
  date: string;
  currency: string;
  totalAmount: string;
  transactionCount: number;
}

/** The tabular shape shared by the recent list and the sales history. */
export interface CashierSaleRow {
  orderId: string;
  orderNumber: string;
  /** The payment's transaction id — the transaction id shown to the cashier. */
  transactionId: string;
  dateTime: string;
  paymentMethod: string;
  currency: string;
  totalAmount: string;
  itemCount: number;
  status: string;
}

export interface CashierDashboardResponse {
  timezone: string;
  from: string;
  to: string;
  today: {
    date: string;
    currencies: CashierCurrencyTotals[];
    methods: CashierMethodTotals[];
  };
  dailySales: CashierDailySale[];
  paymentMethods: CashierMethodTotals[];
  recentTransactions: CashierSaleRow[];
}

export interface CashierSaleDetail extends CashierSaleRow {
  subtotal: string;
  discountAmount: string;
  shippingFee: string;
  provider: string;
  /** The ABA Merchant reference, when the cashier recorded one. */
  providerReference: string | null;
  paidAt: string | null;
  items: Array<{
    productName: string;
    sku: string;
    options: Array<{ optionName: string; optionValue: string }>;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
}

export interface CashierPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CashierSalesResponse {
  items: CashierSaleRow[];
  pagination: CashierPagination;
}
