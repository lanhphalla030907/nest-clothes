import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CUSTOMER_LIST_DEFAULT_SORT_BY,
  CUSTOMER_LIST_DEFAULT_SORT_ORDER,
  CUSTOMER_RECENT_ORDERS_LIMIT,
  NEW_CUSTOMER_WINDOW_DAYS,
} from './customers.constants.js';
import {
  CustomersRepository,
  type AdminCustomerListFilters,
} from './customers.repository.js';
import type { AdminCustomerListQueryDto } from './dto/admin-customer-list-query.dto.js';
import { AdminCustomerListResponseDto } from './dto/admin-customer-list-response.dto.js';
import { AdminCustomerStatsResponseDto } from './dto/admin-customer-stats-response.dto.js';
import { AdminCustomerDetailResponseDto } from './dto/admin-customer-detail-response.dto.js';

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
@Injectable()
export class CustomersService {
  constructor(private readonly repository: CustomersRepository) {}
  async listCustomers(
    query: AdminCustomerListQueryDto,
  ): Promise<AdminCustomerListResponseDto> {
    const registeredFrom = this.parseRegisteredDate(
      query.registeredFrom,
      'registeredFrom',
    );
    const registeredTo = this.parseRegisteredDate(
      query.registeredTo,
      'registeredTo',
    );

    if (
      registeredFrom !== undefined &&
      registeredTo !== undefined &&
      registeredFrom.getTime() > registeredTo.getTime()
    ) {
      throw new BadRequestException(
        'registeredFrom must not be later than registeredTo',
      );
    }

    const search = query.search?.trim();
    const filters: AdminCustomerListFilters = {
      page: query.page,
      limit: query.limit,
      search: search === undefined || search.length === 0 ? undefined : search,
      status: query.status,
      registeredFrom,
      registeredTo,
      orderActivity: query.orderActivity,
      sortBy: query.sortBy ?? CUSTOMER_LIST_DEFAULT_SORT_BY,
      sortOrder: query.sortOrder ?? CUSTOMER_LIST_DEFAULT_SORT_ORDER,
    };

    const result = await this.repository.findAdminPage(filters);

    return AdminCustomerListResponseDto.fromResult(
      result,
      query.page,
      query.limit,
    );
  }

  async getStats(): Promise<AdminCustomerStatsResponseDto> {
    const newCustomersSince = new Date(
      Date.now() - NEW_CUSTOMER_WINDOW_DAYS * MILLISECONDS_PER_DAY,
    );

    const counts = await this.repository.getStats(newCustomersSince);

    return AdminCustomerStatsResponseDto.fromCounts(counts);
  }
  async getCustomer(
    id: string,
  ): Promise<AdminCustomerDetailResponseDto> {
    const row = await this.repository.findAdminCustomerById(id);

    if (row === null) {
      throw new NotFoundException(`Customer ${id} does not exist`);
    }

    const [recentOrders, addresses] = await Promise.all([
      this.repository.findRecentOrders(id, CUSTOMER_RECENT_ORDERS_LIMIT),
      this.repository.findAddresses(id),
    ]);

    return AdminCustomerDetailResponseDto.fromResult(row, recentOrders, addresses);
  }

  private parseRegisteredDate(
    value: string | undefined,
    field: string,
  ): Date | undefined {
    if (value === undefined) {
      return undefined;
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(
        `${field} must be a valid ISO-8601 timestamp`,
      );
    }

    return date;
  }
}
