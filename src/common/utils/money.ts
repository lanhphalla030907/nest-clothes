import { Prisma } from '../../generated/prisma/client.js';
export function toMoneyString(value: unknown): string {
  return value instanceof Prisma.Decimal
    ? value.toFixed(2)
    : new Prisma.Decimal(String(value)).toFixed(2);
}
export function multiplyMoney(amount: string, quantity: number): string {
  return new Prisma.Decimal(amount).mul(quantity).toFixed(2);
}
