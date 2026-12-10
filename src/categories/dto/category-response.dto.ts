import type { Category } from '../../generated/prisma/client.js';


export class CategoryResponseDto {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  isActive: boolean;
  imageUrl: string | null;
  publicId: string | null;
  altText: string | null;
  createdAt: Date;
  updatedAt: Date;

  static fromEntity(category: Category): CategoryResponseDto {
    const dto = new CategoryResponseDto();

    dto.id = category.id;
    dto.name = category.name;
    dto.slug = category.slug;
    dto.description = category.description;
    dto.parentId = category.parentId;
    dto.isActive = category.isActive;
    dto.imageUrl = category.imageUrl;
    dto.publicId = category.publicId;
    dto.altText = category.altText;
    dto.createdAt = category.createdAt;
    dto.updatedAt = category.updatedAt;
    return dto;
  }
}