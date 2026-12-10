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
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { CategoryResponseDto } from '../../categories/dto/category-response.dto.js';
import { CreateCategoryDto } from '../../categories/dto/create-category.dto.js';
import { UpdateCategoryDto } from '../../categories/dto/update-category.dto.js';
import { UploadCategoryImageDto } from '../../categories/dto/upload-category-image.dto.js';
import { CategoryImageUploadInterceptor } from '../../categories/interceptors/category-image-upload.interceptor.js';
import type { UploadedCategoryImageFile } from '../../categories/interfaces/uploaded-category-image-file.js';
import { CategoriesService } from '../../categories/categories.service.js';
import { Role } from '../../generated/prisma/enums.js';

@Controller('admin/categories')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminCategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}


  @Get()
  findAll(): Promise<CategoryResponseDto[]> {
    return this.categoriesService.findAll();
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CategoryResponseDto> {
    return this.categoriesService.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateCategoryDto): Promise<CategoryResponseDto> {
    return this.categoriesService.create(dto);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ): Promise<CategoryResponseDto> {
    return this.categoriesService.update(id, dto);
  }

  
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.categoriesService.remove(id);
  }


  @Post(':id/images/upload')
  @UseInterceptors(CategoryImageUploadInterceptor)
  uploadImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedCategoryImageFile | undefined,
    @Body() dto: UploadCategoryImageDto,
  ): Promise<CategoryResponseDto> {
    return this.categoriesService.uploadImage(id, file, dto);
  }


  @Delete(':id/images')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeImage(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.categoriesService.removeImage(id);
  }
}