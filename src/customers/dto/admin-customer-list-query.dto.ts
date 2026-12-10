import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CUSTOMERS_DEFAULT_PAGE_SIZE,
  CUSTOMERS_MAX_PAGE_SIZE,
  CUSTOMER_LIST_SORT_BY,
  CUSTOMER_LIST_SORT_ORDERS,
  CUSTOMER_ORDER_ACTIVITY,
  type CustomerListSortBy,
  type CustomerListSortOrder,
  type CustomerOrderActivity,
} from '../customers.constants.js';

export class AdminCustomerListQueryDto {
  /** One-based page number. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  /** Page size, capped so one request cannot ask for the whole user table. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CUSTOMERS_MAX_PAGE_SIZE)
  limit: number = CUSTOMERS_DEFAULT_PAGE_SIZE;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  /** Exact match on `users.status`. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  status?: string;

  /** Inclusive lower bound on `users.created_at`. */
  @IsOptional()
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  registeredFrom?: string;

  /** Inclusive upper bound on `users.created_at`. */
  @IsOptional()
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  registeredTo?: string;

  /** Restrict to customers with or without at least one order, any status. */
  @IsOptional()
  @IsIn(CUSTOMER_ORDER_ACTIVITY)
  orderActivity?: CustomerOrderActivity;

  @IsOptional()
  @IsIn(CUSTOMER_LIST_SORT_BY)
  sortBy?: CustomerListSortBy;

  @IsOptional()
  @IsIn(CUSTOMER_LIST_SORT_ORDERS)
  sortOrder?: CustomerListSortOrder;
}
