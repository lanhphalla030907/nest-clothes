
export function sanitizeFilename(orderNumber: string): string {
  const sanitized = orderNumber.replace(/[^A-Za-z0-9._-]/g, '_');

  if (sanitized.length === 0 || /^[._-]+$/.test(sanitized)) {
    return 'receipt';
  }

  return sanitized;
}
