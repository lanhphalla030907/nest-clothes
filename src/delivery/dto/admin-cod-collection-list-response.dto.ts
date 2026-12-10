import { toMoneyString } from '../../common/utils/money.js';

export class AdminCodCollectionListRowDto {
  collectionId: string;
  orderId: string;
  orderNumber: string | null;
  amount: string;
  currency: string;
  collectedAt: Date;
  collectedById: string;
  collectedBy: { id: string; firstName: string; lastName: string; email: string } | null;

  static fromEntity(entity: {
    id: string;
    orderId: string;
    order: { orderNumber: string | null } | null;
    amount: unknown;
    currency: string;
    collectedAt: Date;
    collectedById: string;
    collectedBy: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
    } | null;
  }): AdminCodCollectionListRowDto {
    const dto = new AdminCodCollectionListRowDto();
    dto.collectionId = entity.id;
    dto.orderId = entity.orderId;
    dto.orderNumber = entity.order?.orderNumber ?? null;
    dto.amount = toMoneyString(entity.amount);
    dto.currency = entity.currency;
    dto.collectedAt = entity.collectedAt;
    dto.collectedById = entity.collectedById;
    dto.collectedBy = entity.collectedBy;
    return dto;
  }
}
export class AdminCodCollectionsListResponseDto {
  items: AdminCodCollectionListRowDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };

  static fromResult(input: {
    items: AdminCodCollectionListRowDto[];
    total: number;
    page: number;
    limit: number;
  }): AdminCodCollectionsListResponseDto {
    const dto = new AdminCodCollectionsListResponseDto();
    dto.items = input.items;
    dto.pagination = {
      page: input.page,
      limit: input.limit,
      total: input.total,
      totalPages: Math.ceil(input.total / input.limit),
    };
    return dto;
  }
}
