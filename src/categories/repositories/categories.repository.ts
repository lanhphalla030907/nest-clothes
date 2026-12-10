import { Injectable } from '@nestjs/common';
import type { Category } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface CreateCategoryData {
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  isActive: boolean;
  imageUrl: string | null;
  publicId: string | null;
  altText: string | null;
}

export interface UpdateCategoryData {
  name?: string;
  slug?: string;
  description?: string | null;
  parentId?: string | null;
  isActive?: boolean;
  imageUrl?: string | null;
  publicId?: string | null;
  altText?: string | null;
}

@Injectable()
export class CategoriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: CreateCategoryData): Promise<Category> {
    return this.prisma.category.create({ data });
  }

  findAll(): Promise<Category[]> {
    return this.prisma.category.findMany({ orderBy: { name: 'asc' } });
  }

  findById(id: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { id } });
  }

  findBySlug(slug: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { slug } });
  }

  update(id: string, data: UpdateCategoryData): Promise<Category> {
    return this.prisma.category.update({ where: { id }, data });
  }

  delete(id: string): Promise<Category> {
    return this.prisma.category.delete({ where: { id } });
  }

  countChildren(parentId: string): Promise<number> {
    return this.prisma.category.count({ where: { parentId } });
  }

  async findAncestorIds(categoryId: string): Promise<string[]> {
    const ancestorIds: string[] = [];
    const visited = new Set<string>([categoryId]);

    let current = await this.findById(categoryId);

    while (current !== null && current.parentId !== null) {
      if (visited.has(current.parentId)) {
        break;
      }

      visited.add(current.parentId);
      ancestorIds.push(current.parentId);
      current = await this.findById(current.parentId);
    }

    return ancestorIds;
  }
}