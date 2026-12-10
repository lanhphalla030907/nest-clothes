import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { normalizeCategoryName } from '../common/utils/normalize-category-name.js';
import { normalizeSlug } from '../common/utils/normalize-slug.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import {
  Prisma,
  type Category,
} from '../generated/prisma/client.js';
import { CategoryResponseDto } from './dto/category-response.dto.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { UploadCategoryImageDto } from './dto/upload-category-image.dto.js';
import type { UploadedCategoryImageFile } from './interfaces/uploaded-category-image-file.js';
import {
  CategoriesRepository,
  type CreateCategoryData,
  type UpdateCategoryData,
} from './repositories/categories.repository.js';

const PRISMA_UNIQUE_CONSTRAINT_VIOLATION = 'P2002';
const PRISMA_FOREIGN_KEY_CONSTRAINT_VIOLATION = 'P2003';
const CATEGORY_MODEL = 'Category';
const SLUG_FIELD = 'slug';
const DUPLICATE_SLUG_MESSAGE = 'A category with this slug already exists';
const CATEGORY_HAS_CHILDREN_MESSAGE =
  'Category cannot be deleted while it still has child categories';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly categoriesRepository: CategoriesRepository,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  private readonly logger = new Logger(CategoriesService.name);

  async create(dto: CreateCategoryDto): Promise<CategoryResponseDto> {
    const data: CreateCategoryData = {
      name: normalizeCategoryName(dto.name),
      slug: normalizeSlug(dto.slug),
      description: this.normalizeDescription(dto.description),
      parentId: dto.parentId ?? null,
      isActive: dto.isActive ?? true,
      imageUrl: null,
      publicId: null,
      altText: null,
    };

    await this.assertSlugAvailable(data.slug);
    await this.assertParentAssignable(data.parentId);

    try {
      const category = await this.categoriesRepository.create(data);

      return CategoryResponseDto.fromEntity(category);
    } catch (error) {
      this.rethrowAsHttpError(error);
    }
  }

  async findAll(): Promise<CategoryResponseDto[]> {
    const categories = await this.categoriesRepository.findAll();

    return categories.map((category) => CategoryResponseDto.fromEntity(category));
  }

  async findOne(id: string): Promise<CategoryResponseDto> {
    const category = await this.requireCategory(id);

    return CategoryResponseDto.fromEntity(category);
  }

  async update(
    id: string,
    dto: UpdateCategoryDto,
  ): Promise<CategoryResponseDto> {
    await this.requireCategory(id);

    const data = this.buildUpdateData(dto);

    if (dto.slug !== undefined) {
      await this.assertSlugAvailable(normalizeSlug(dto.slug), id);
    }

    if (dto.parentId !== undefined) {
      this.assertNotSelfParent(id, dto.parentId);
      await this.assertParentAssignable(dto.parentId);
      await this.assertNoCircularHierarchy(id, dto.parentId);
    }

    try {
      const category = await this.categoriesRepository.update(id, data);

      return CategoryResponseDto.fromEntity(category);
    } catch (error) {
      this.rethrowAsHttpError(error);
    }
  }

  async remove(id: string): Promise<void> {
    await this.requireCategory(id);

    const childCount = await this.categoriesRepository.countChildren(id);

    if (childCount > 0) {
      throw new ConflictException(CATEGORY_HAS_CHILDREN_MESSAGE);
    }

    try {
      await this.categoriesRepository.delete(id);
    } catch (error) {
      this.rethrowDeleteError(error);
    }
  }

  async uploadImage(
    id: string,
    file: UploadedCategoryImageFile | undefined,
    dto: UploadCategoryImageDto,
  ): Promise<CategoryResponseDto> {
    const existing = await this.requireCategory(id);
    const previousPublicId = existing.publicId;
    const uploadedFile = this.assertFileIsPresent(file);

    const uploaded = await this.cloudinaryService.upload({
      buffer: uploadedFile.buffer,
      mimeType: uploadedFile.mimetype,
    });

    const data: UpdateCategoryData = {
      imageUrl: uploaded.secureUrl,
      publicId: uploaded.publicId,
      altText: this.normalizeAltText(dto.altText),
    };

    let category: Category;

    try {
      category = await this.categoriesRepository.update(id, data);
    } catch (error) {
      await this.compensateFailedUpload(uploaded.publicId, error);

      throw error;
    }

    if (previousPublicId && previousPublicId !== uploaded.publicId) {
      await this.cloudinaryService.deleteAsset(previousPublicId).catch((error) => {
        this.logger.error(
          `Failed to remove previous Cloudinary asset ${previousPublicId} after category image replacement: ${error}`,
        );
      });
    }

    return CategoryResponseDto.fromEntity(category);
  }

  async removeImage(id: string): Promise<void> {
    const category = await this.requireCategory(id);

    if (category.publicId === null) {
      return;
    }

    const publicId = category.publicId;

    await this.categoriesRepository.update(id, {
      imageUrl: null,
      publicId: null,
      altText: null,
    });

    await this.cloudinaryService.deleteAsset(publicId).catch((error) => {
      this.logger.error(
        `Failed to remove Cloudinary asset ${publicId} after clearing category ${id} image fields; the asset must be deleted manually (error: ${this.describe(error)})`,
      );
    });
  }

  private buildUpdateData(dto: UpdateCategoryDto): UpdateCategoryData {
    const data: UpdateCategoryData = {};

    if (dto.name !== undefined) {
      data.name = normalizeCategoryName(dto.name);
    }

    if (dto.slug !== undefined) {
      data.slug = normalizeSlug(dto.slug);
    }

    if (dto.description !== undefined) {
      data.description = this.normalizeDescription(dto.description);
    }

    if (dto.parentId !== undefined) {
      data.parentId = dto.parentId;
    }

    if (dto.isActive !== undefined) {
      data.isActive = dto.isActive;
    }

    return data;
  }

  private normalizeDescription(description?: string | null): string | null {
    return description === undefined || description === null
      ? null
      : description.trim();
  }

  private async requireCategory(id: string): Promise<Category> {
    const category = await this.categoriesRepository.findById(id);

    if (category === null) {
      throw new NotFoundException(`Category ${id} does not exist`);
    }

    return category;
  }

  private async assertSlugAvailable(slug: string, excludeId?: string): Promise<void> {
    const existing = await this.categoriesRepository.findBySlug(slug);

    if (existing !== null && existing.id !== excludeId) {
      throw new ConflictException(DUPLICATE_SLUG_MESSAGE);
    }
  }

  private async assertParentAssignable(
    parentId: string | null,
  ): Promise<void> {
    if (parentId === null) {
      return;
    }

    const parent = await this.categoriesRepository.findById(parentId);

    if (parent === null) {
      throw new NotFoundException(`Parent category ${parentId} does not exist`);
    }

    if (!parent.isActive) {
      throw new ConflictException(
        `Parent category ${parent.slug} is not active`,
      );
    }
  }

  private assertNotSelfParent(categoryId: string, parentId: string | null): void {
    if (parentId === categoryId) {
      throw new BadRequestException('A category cannot be its own parent');
    }
  }

  private async assertNoCircularHierarchy(
    categoryId: string,
    parentId: string | null,
  ): Promise<void> {
    if (parentId === null) {
      return;
    }

    const ancestorIds =
      await this.categoriesRepository.findAncestorIds(parentId);

    if (ancestorIds.includes(categoryId)) {
      throw new ConflictException(
        'A category cannot be nested under one of its own descendants',
      );
    }
  }

  private rethrowAsHttpError(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === PRISMA_UNIQUE_CONSTRAINT_VIOLATION &&
      this.isSlugUniqueViolation(error)
    ) {
      throw new ConflictException(DUPLICATE_SLUG_MESSAGE);
    }

    throw error;
  }

  private rethrowDeleteError(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === PRISMA_FOREIGN_KEY_CONSTRAINT_VIOLATION
    ) {
      throw new ConflictException(CATEGORY_HAS_CHILDREN_MESSAGE);
    }

    this.rethrowAsHttpError(error);
  }

  private isSlugUniqueViolation(error: Prisma.PrismaClientKnownRequestError): boolean {
    const meta = error.meta;
    const target = meta?.['target'];

    if (Array.isArray(target)) {
      return target.includes(SLUG_FIELD);
    }

    if (typeof target === 'string') {
      return target === SLUG_FIELD;
    }

    return meta?.['modelName'] === CATEGORY_MODEL;
  }

  private assertFileIsPresent(
    file: UploadedCategoryImageFile | undefined,
  ): UploadedCategoryImageFile {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException(
        'An image file is required in the "file" field',
      );
    }

    return file;
  }

  private async compensateFailedUpload(
    publicId: string,
    originalError: unknown,
  ): Promise<void> {
    try {
      await this.cloudinaryService.deleteAsset(publicId);
    } catch (compensationError) {
      this.logger.error(
        `Failed to remove orphaned Cloudinary asset ${publicId} after a category database error; it must be deleted manually (original error: ${this.describe(originalError)}, cleanup error: ${this.describe(compensationError)})`,
      );
    }
  }

  private describe(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    return typeof error === 'string' ? error : 'unknown error';
  }

  private normalizeAltText(altText?: string | null): string | null {
    return altText === undefined || altText === null ? null : altText.trim();
  }
}