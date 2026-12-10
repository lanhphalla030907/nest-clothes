import { NEW_CUSTOMER_WINDOW_DAYS } from '../customers.constants.js';
import type { CustomerStatsCounts } from '../customers.repository.js';
export class AdminCustomerStatsResponseDto {
  totalCustomers: number;
  activeCustomers: number;
  newCustomers: number;
  customersWithOrders: number;
  newCustomerWindowDays: number;

  static fromCounts(
    counts: CustomerStatsCounts,
  ): AdminCustomerStatsResponseDto {
    const dto = new AdminCustomerStatsResponseDto();

    dto.totalCustomers = counts.totalCustomers;
    dto.activeCustomers = counts.activeCustomers;
    dto.newCustomers = counts.newCustomers;
    dto.customersWithOrders = counts.customersWithOrders;
    dto.newCustomerWindowDays = NEW_CUSTOMER_WINDOW_DAYS;
    return dto;
  }
}
