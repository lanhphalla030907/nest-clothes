import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { Role } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PAYMENT_STATUS } from '../payments/constants/payment-status.constants.js';
import { ORDER_STATUS } from '../orders/constants/order-status.constants.js';
import { ACTIVE_USER_STATUS } from '../common/constants/user-status.constants.js';
import type {
  CustomerListSortBy,
  CustomerListSortOrder,
  CustomerOrderActivity,
} from './customers.constants.js';

type Count = bigint | number;

export interface CustomerCurrencySpend {
  currency: string;
  amount: string;
  orderCount: number;
}

export interface AdminCustomerRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
  email_verified_at: Date | null;
  last_login_at: Date | null;
  total_orders: number;
  cancelled_orders: number;
  spending_orders: number;
  last_order_at: Date | null;
  total_spent_by_currency: CustomerCurrencySpend[];
}

export interface CustomerStatsCounts {
  totalCustomers: number;
  activeCustomers: number;
  newCustomers: number;
  customersWithOrders: number;
}

export interface AdminCustomerListFilters {
  page: number;
  limit: number;
  search?: string;
  status?: string;
  registeredFrom?: Date;
  registeredTo?: Date;
  orderActivity?: CustomerOrderActivity;
  sortBy: CustomerListSortBy;
  sortOrder: CustomerListSortOrder;
}

const RECENT_ORDERS_SELECT = {
  id: true,
  orderNumber: true,
  status: true,
  paymentMethod: true,
  totalAmount: true,
  currency: true,
  createdAt: true,
  items: {
    select: { quantity: true },
  },
  payments: {
    where: { status: PAYMENT_STATUS.PAID },
    take: 1,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  },
  codCollections: {
    take: 1,
    orderBy: [{ collectedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  },
} satisfies Prisma.OrderSelect;

export type CustomerRecentOrderRow = Prisma.OrderGetPayload<{
  select: typeof RECENT_ORDERS_SELECT;
}>;

const CUSTOMER_ADDRESSES_SELECT = {
  id: true,
  label: true,
  recipientName: true,
  phone: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  stateProvince: true,
  administrativeLocationPcode: true,
  postalCode: true,
  countryCode: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AddressSelect;

export type CustomerAddressRow = Prisma.AddressGetPayload<{
  select: typeof CUSTOMER_ADDRESSES_SELECT;
}>;

@Injectable()
export class CustomersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAdminPage(
    filters: AdminCustomerListFilters,
  ): Promise<{ items: AdminCustomerRow[]; total: number }> {
    const ctes = this.customerAggregateCtes();
    const where = this.buildCustomerWhere(filters);
    const sortExpression = this.customerSortExpression(filters.sortBy);
    const direction = Prisma.raw(
      filters.sortOrder === 'asc' ? 'ASC' : 'DESC',
    );
    const offset = (filters.page - 1) * filters.limit;
    const maxSpendJoin =
      filters.sortBy === 'totalSpent'
        ? Prisma.sql`LEFT JOIN customer_max_spend cms ON cms."user_id" = u."id"`
        : Prisma.empty;

    const [rows, countRows] = await this.prisma.$transaction([
      this.prisma.$queryRaw<RawCustomerRow[]>(Prisma.sql`
        WITH ${ctes}
        SELECT
          u."id",
          u."first_name",
          u."last_name",
          u."email",
          u."phone",
          u."status",
          u."created_at",
          u."updated_at",
          u."email_verified_at",
          u."last_login_at",
          COALESCE(ct."total_orders", 0)::int AS total_orders,
          COALESCE(ct."cancelled_orders", 0)::int AS cancelled_orders,
          COALESCE(ct."spending_orders", 0)::int AS spending_orders,
          ct."last_order_at",
          COALESCE(csj."spend_by_currency", '[]'::jsonb) AS total_spent_by_currency
        FROM "users" u
        LEFT JOIN customer_totals ct ON ct."user_id" = u."id"
        LEFT JOIN customer_spend_json csj ON csj."user_id" = u."id"
        ${maxSpendJoin}
        WHERE ${where}
        ORDER BY
          ${sortExpression} ${direction},
          u."id" ASC
        LIMIT ${filters.limit} OFFSET ${offset}
      `),
      this.prisma.$queryRaw<Array<{ total: Count }>>(Prisma.sql`
        SELECT COUNT(*) AS total
        FROM "users" u
        WHERE ${where}
      `),
    ]);

    return {
      items: rows.map((row) => normalizeCustomerRow(row)),
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  async findAdminCustomerById(
    id: string,
  ): Promise<AdminCustomerRow | null> {
    const rows = await this.prisma.$queryRaw<RawCustomerRow[]>(Prisma.sql`
      WITH ${this.customerAggregateCtes()}
      SELECT
        u."id",
        u."first_name",
        u."last_name",
        u."email",
        u."phone",
        u."status",
        u."created_at",
        u."updated_at",
        u."email_verified_at",
        u."last_login_at",
        COALESCE(ct."total_orders", 0)::int AS total_orders,
        COALESCE(ct."cancelled_orders", 0)::int AS cancelled_orders,
        COALESCE(ct."spending_orders", 0)::int AS spending_orders,
        ct."last_order_at",
        COALESCE(csj."spend_by_currency", '[]'::jsonb) AS total_spent_by_currency
      FROM "users" u
      LEFT JOIN customer_totals ct ON ct."user_id" = u."id"
      LEFT JOIN customer_spend_json csj ON csj."user_id" = u."id"
      WHERE u."id" = ${id}::uuid AND u."role" = 'CUSTOMER'
    `);

    const row = rows[0];
    return row === undefined ? null : normalizeCustomerRow(row);
  }

  findRecentOrders(
    userId: string,
    take: number,
  ): Promise<CustomerRecentOrderRow[]> {
    return this.prisma.order.findMany({
      where: { userId },
      select: RECENT_ORDERS_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  findAddresses(userId: string): Promise<CustomerAddressRow[]> {
    return this.prisma.address.findMany({
      where: { userId },
      select: CUSTOMER_ADDRESSES_SELECT,
      orderBy: [
        { isDefault: 'desc' },
        { createdAt: 'asc' },
        { id: 'asc' },
      ],
    });
  }

  async getStats(
    newCustomersSince: Date,
  ): Promise<CustomerStatsCounts> {
    const [totalCustomers, activeCustomers, newCustomers, customersWithOrders] =
      await this.prisma.$transaction([
        this.prisma.user.count({ where: { role: Role.CUSTOMER } }),
        this.prisma.user.count({
          where: { role: Role.CUSTOMER, status: ACTIVE_USER_STATUS },
        }),
        this.prisma.user.count({
          where: {
            role: Role.CUSTOMER,
            createdAt: { gte: newCustomersSince },
          },
        }),
        this.prisma.user.count({
          where: { role: Role.CUSTOMER, orders: { some: {} } },
        }),
      ]);

    return {
      totalCustomers,
      activeCustomers,
      newCustomers,
      customersWithOrders,
    };
  }

  private customerAggregateCtes(): Prisma.Sql {
    return Prisma.sql`
      paid_orders AS (
        SELECT DISTINCT p."order_id"
        FROM "payments" p
        WHERE p."status" = ${PAYMENT_STATUS.PAID}
          AND NOT EXISTS (
            SELECT 1
            FROM "cod_collections" cc
            WHERE cc."payment_id" = p."id"
          )
      ),
      collected_orders AS (
        SELECT DISTINCT cc."order_id"
        FROM "cod_collections" cc
      ),
      order_facts AS (
        SELECT
          o."id" AS order_id,
          o."user_id",
          o."status",
          o."currency",
          o."total_amount",
          o."created_at",
          (
            o."status" <> ${ORDER_STATUS.CANCELLED}
            AND (
              (
                o."payment_method" IS DISTINCT FROM 'COD'
                AND po."order_id" IS NOT NULL
              )
              OR (
                o."payment_method" = 'COD'
                AND co."order_id" IS NOT NULL
              )
            )
          ) AS spendable
        FROM "orders" o
        LEFT JOIN paid_orders po ON po."order_id" = o."id"
        LEFT JOIN collected_orders co ON co."order_id" = o."id"
      ),
      customer_totals AS (
        SELECT
          of."user_id",
          COUNT(*) AS total_orders,
          COUNT(*) FILTER (
            WHERE of."status" = ${ORDER_STATUS.CANCELLED}
          ) AS cancelled_orders,
          COUNT(*) FILTER (WHERE of."spendable") AS spending_orders,
          MAX(of."created_at") AS last_order_at
        FROM order_facts of
        GROUP BY of."user_id"
      ),
      customer_spend AS (
        SELECT
          of."user_id",
          of."currency",
          SUM(of."total_amount") AS spent,
          COUNT(*) AS order_count
        FROM order_facts of
        WHERE of."spendable"
        GROUP BY of."user_id", of."currency"
      ),
      customer_max_spend AS (
        SELECT
          cs."user_id",
          MAX(cs."spent") AS max_spent
        FROM customer_spend cs
        GROUP BY cs."user_id"
      ),
      customer_spend_json AS (
        SELECT
          cs."user_id",
          jsonb_agg(
            jsonb_build_object(
              'currency', cs."currency",
              'amount', cs."spent"::text,
              'orderCount', cs."order_count"::int
            ) ORDER BY cs."currency" ASC
          ) AS spend_by_currency
        FROM customer_spend cs
        GROUP BY cs."user_id"
      )
    `;
  }

  private buildCustomerWhere(filters: AdminCustomerListFilters): Prisma.Sql {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`u."role" = 'CUSTOMER'`,
    ];

    if (filters.status !== undefined) {
      conditions.push(Prisma.sql`u."status" = ${filters.status}`);
    }

    if (filters.registeredFrom !== undefined) {
      conditions.push(Prisma.sql`u."created_at" >= ${filters.registeredFrom}`);
    }

    if (filters.registeredTo !== undefined) {
      conditions.push(Prisma.sql`u."created_at" <= ${filters.registeredTo}`);
    }

    if (filters.search !== undefined) {
      const pattern = `%${escapeLikePattern(filters.search)}%`;
      conditions.push(Prisma.sql`(
        u."first_name" ILIKE ${pattern}
        OR u."last_name" ILIKE ${pattern}
        OR u."email" ILIKE ${pattern}
        OR u."phone" ILIKE ${pattern}
      )`);
    }

    if (filters.orderActivity !== undefined) {
      const exists = Prisma.sql`EXISTS (
        SELECT 1
        FROM "orders" eo
        WHERE eo."user_id" = u."id"
      )`;
      conditions.push(
        filters.orderActivity === 'WITH_ORDERS'
          ? exists
          : Prisma.sql`NOT ${exists}`,
      );
    }

    return Prisma.join(conditions, ' AND ');
  }

  private customerSortExpression(sortBy: CustomerListSortBy): Prisma.Sql {
    switch (sortBy) {
      case 'name':
        return Prisma.sql`(u."last_name", u."first_name")`;
      case 'totalOrders':
        return Prisma.sql`COALESCE(ct."total_orders", 0)`;
      case 'totalSpent':
        return Prisma.sql`COALESCE(cms."max_spent", 0)`;
      case 'createdAt':
      default:
        return Prisma.sql`u."created_at"`;
    }
  }
}

interface RawCustomerRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
  email_verified_at: Date | null;
  last_login_at: Date | null;
  total_orders: Count;
  cancelled_orders: Count;
  spending_orders: Count;
  last_order_at: Date | null;
  total_spent_by_currency: unknown;
}

function normalizeCustomerRow(row: RawCustomerRow): AdminCustomerRow {
  return {
    id: row.id,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    email_verified_at: row.email_verified_at,
    last_login_at: row.last_login_at,
    total_orders: Number(row.total_orders),
    cancelled_orders: Number(row.cancelled_orders),
    spending_orders: Number(row.spending_orders),
    last_order_at: row.last_order_at,
    total_spent_by_currency: normalizeSpendByCurrency(
      row.total_spent_by_currency,
    ),
  };
}

function normalizeSpendByCurrency(value: unknown): CustomerCurrencySpend[] {
  const parsed =
    typeof value === 'string' ? (JSON.parse(value) as unknown) : value;

  if (!Array.isArray(parsed)) {
    return [];
  }

  return parsed.map((entry) => {
    const record = entry as Record<string, unknown>;
    return {
      currency: String(record.currency),
      amount: String(record.amount),
      orderCount: Number(record.orderCount),
    };
  });
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}