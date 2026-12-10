
const DECIMAL_INPUT_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;

export function normalizeMoney(value: string | number): string;
export function normalizeMoney(value: unknown): unknown;
export function normalizeMoney(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value.toFixed(2) : value;
  }

  if (typeof value !== 'string') {
    return value;
  }

  const match = DECIMAL_INPUT_PATTERN.exec(value.trim());

  if (match === null) {
    return value;
  }

  return `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
}