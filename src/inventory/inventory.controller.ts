import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { InventoryResponseDto } from './dto/inventory-response.dto.js';
import { InventoryService } from './inventory.service.js';


@Controller('products/:productId/variants/:variantId/inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get()
  findOne(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<InventoryResponseDto> {
    return this.inventoryService.findOne(productId, variantId);
  }

}
