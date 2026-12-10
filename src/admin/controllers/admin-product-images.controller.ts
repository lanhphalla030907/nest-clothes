import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { CreateProductImageDto } from '../../product-images/dto/create-product-image.dto.js';
import { ProductImageResponseDto } from '../../product-images/dto/product-image-response.dto.js';
import { UpdateProductImageDto } from '../../product-images/dto/update-product-image.dto.js';
import { UploadProductImageDto } from '../../product-images/dto/upload-product-image.dto.js';
import { ProductImageUploadInterceptor } from '../../product-images/interceptors/product-image-upload.interceptor.js';
import type { UploadedImageFile } from '../../product-images/interfaces/uploaded-image-file.js';
import { ProductImagesService } from '../../product-images/product-images.service.js';

@Controller('admin/products/:productId/images')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminProductImagesController {
  constructor(private readonly productImagesService: ProductImagesService) {}

 
  @Post('upload')
  @UseInterceptors(ProductImageUploadInterceptor)
  upload(
    @Param('productId', ParseUUIDPipe) productId: string,
    @UploadedFile() file: UploadedImageFile | undefined,
    @Body() dto: UploadProductImageDto,
  ): Promise<ProductImageResponseDto> {
    return this.productImagesService.upload(productId, file, dto);
  }

  @Post()
  create(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: CreateProductImageDto,
  ): Promise<ProductImageResponseDto> {
    return this.productImagesService.create(productId, dto);
  }

  @Get()
  findAll(
    @Param('productId', ParseUUIDPipe) productId: string,
  ): Promise<ProductImageResponseDto[]> {
    return this.productImagesService.findAllByProductId(productId);
  }

  @Get(':imageId')
  findOne(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ): Promise<ProductImageResponseDto> {
    return this.productImagesService.findOne(productId, imageId);
  }

 
  @Patch(':imageId')
  update(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
    @Body() dto: UpdateProductImageDto,
  ): Promise<ProductImageResponseDto> {
    return this.productImagesService.update(productId, imageId, dto);
  }

  
  @Delete(':imageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ): Promise<void> {
    return this.productImagesService.remove(productId, imageId);
  }
}