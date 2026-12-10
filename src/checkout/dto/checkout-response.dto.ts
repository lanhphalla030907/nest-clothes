import { OrderResponseDto } from '../../orders/dto/order-response.dto.js';
import type { OrderWithItems } from '../../orders/repositories/order.repository.js';

export class CheckoutResponseDto extends OrderResponseDto {

  static fromOrder(order: OrderWithItems): CheckoutResponseDto {
    const projected = OrderResponseDto.fromEntity(order);
    const dto = new CheckoutResponseDto();
    Object.assign(dto, projected);
    return dto;
  }
}
