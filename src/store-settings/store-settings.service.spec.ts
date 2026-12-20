import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma, type StoreSetting } from '../generated/prisma/client.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import { StoreSettingsService } from './store-settings.service.js';
import { StoreSettingsRepository } from './repositories/store-settings.repository.js';

const buildEntity = (overrides: Partial<StoreSetting> = {}): StoreSetting => ({
  id: 'default',
  storeName: 'LOMOR',
  storeLogoUrl: null,
  storeLogoPublicId: null,
  description: null,
  contactEmail: null,
  phoneNumber: null,
  address: null,
  currency: 'USD',
  usdToKhrRate: new Prisma.Decimal('4100.00'),
  socialLinks: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

describe('StoreSettingsService', () => {
  let service: StoreSettingsService;
  let repository: {
    find: ReturnType<typeof vi.fn>;
    createDefault: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let cloudinary: {
    upload: ReturnType<typeof vi.fn>;
    deleteAsset: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    repository = {
      find: vi.fn(),
      createDefault: vi.fn(),
      update: vi.fn(),
    };
    cloudinary = {
      upload: vi.fn(),
      deleteAsset: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StoreSettingsService,
        { provide: StoreSettingsRepository, useValue: repository },
        { provide: CloudinaryService, useValue: cloudinary },
      ],
    }).compile();

    service = module.get<StoreSettingsService>(StoreSettingsService);
  });

  describe('requireCheckoutUsdToKhrRate', () => {
    it('reads the exact rate from the existing database row', async () => {
      repository.find.mockResolvedValue(buildEntity({ usdToKhrRate: new Prisma.Decimal('4200.50') }));

      await expect(service.requireCheckoutUsdToKhrRate()).resolves.toEqual(
        new Prisma.Decimal('4200.50'),
      );
      expect(repository.createDefault).not.toHaveBeenCalled();
    });

    it('rejects a missing rate instead of creating a default', async () => {
      repository.find.mockResolvedValue(null);

      await expect(service.requireCheckoutUsdToKhrRate()).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(repository.createDefault).not.toHaveBeenCalled();
    });

    it('rejects a malformed rate', async () => {
      repository.find.mockResolvedValue(
        buildEntity({ usdToKhrRate: new Prisma.Decimal('0') }),
      );

      await expect(service.requireCheckoutUsdToKhrRate()).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  it('creates the default singleton on first read and reuses it afterwards', async () => {
    const entity = buildEntity();
    repository.find
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(entity);
    repository.createDefault.mockResolvedValue(entity);

    const first = await service.findAdmin();
    const second = await service.findAdmin();

    expect(repository.createDefault).toHaveBeenCalledTimes(1);
    expect(repository.find).toHaveBeenCalledTimes(2);
    expect(first.storeName).toBe('LOMOR');
    expect(first.storeLogoUrl).toBe('/logo.png');
    expect(first.currency).toBe('USD');
    expect(first.usdToKhrRate).toBe('4100.00');
    expect(second.id).toBe('default');
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('returns the public projection without internal identifiers', async () => {
    repository.find.mockResolvedValue(
      buildEntity({ storeLogoPublicId: 'store/logo' }),
    );

    const result = await service.findPublic();

    expect(result).toMatchObject({
      storeName: 'LOMOR',
      storeLogoUrl: '/logo.png',
      currency: 'USD',
      usdToKhrRate: '4100.00',
    });
    expect(result).not.toHaveProperty('id');
    expect(result).not.toHaveProperty('storeLogoPublicId');
  });

  it('applies only allowlisted partial fields and clears nullable JSON', async () => {
    const entity = buildEntity();
    repository.find.mockResolvedValue(entity);
    repository.update.mockImplementation(async (data: Partial<StoreSetting>) =>
      buildEntity(data),
    );

    const result = await service.update({
      storeName: 'LOMOR',
      description: null,
      currency: 'USD',
      address: { line1: '12 Street', secret: 'ignored' } as never,
      socialLinks: null,
    });

    expect(repository.update).toHaveBeenCalledWith({
      storeName: 'LOMOR',
      description: null,
      currency: 'USD',
      address: { line1: '12 Street' },
      socialLinks: Prisma.DbNull,
    });
    expect(result.storeLogoUrl).toBe('/logo.png');
  });

  it('rejects an empty patch before writing', async () => {
    await expect(service.update({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('ignores internal fields even if they reach the service', async () => {
    await expect(
      service.update({
        id: 'another-row',
        storeLogoPublicId: 'store/logo',
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repository.update).not.toHaveBeenCalled();
  });

  it('recovers from a concurrent create of the singleton row', async () => {
    const conflict = Object.assign(
      Object.create(Prisma.PrismaClientKnownRequestError.prototype),
      { code: 'P2002' },
    ) as Prisma.PrismaClientKnownRequestError;
    const entity = buildEntity();

    repository.find
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(entity);
    repository.createDefault.mockRejectedValue(conflict);

    const result = await service.findAdmin();

    expect(result.storeName).toBe('LOMOR');
    expect(repository.createDefault).toHaveBeenCalledTimes(1);
  });

  it('updates usdToKhrRate (1 USD = X KHR) as a decimal partial update', async () => {
    repository.find.mockResolvedValue(buildEntity());
    repository.update.mockImplementation(async (data: Partial<StoreSetting>) =>
      buildEntity({ ...data, usdToKhrRate: (data.usdToKhrRate as Prisma.Decimal) ?? new Prisma.Decimal('4100.00') }),
    );

    const result = await service.update({ usdToKhrRate: 4000 });

    expect(repository.update).toHaveBeenCalledWith({
      usdToKhrRate: new Prisma.Decimal(4000),
    });
    expect(result.usdToKhrRate).toBe('4000.00');
  });

  it('preserves existing settings when updating only exchange rate', async () => {
    const existing = buildEntity({ storeName: 'My Store', currency: 'KHR', usdToKhrRate: new Prisma.Decimal('4100.00') });
    repository.find.mockResolvedValue(existing);
    repository.update.mockImplementation(async (data: Partial<StoreSetting>) =>
      buildEntity({ ...existing, ...data, usdToKhrRate: (data.usdToKhrRate as Prisma.Decimal) ?? existing.usdToKhrRate }),
    );

    const result = await service.update({ usdToKhrRate: 4000 });

    expect(repository.update).toHaveBeenCalledWith({ usdToKhrRate: new Prisma.Decimal(4000) });
    expect(result.storeName).toBe('My Store');
    expect(result.currency).toBe('KHR');
    expect(result.usdToKhrRate).toBe('4000.00');
  });

  describe('uploadLogo', () => {
    const file = {
      originalname: 'logo.png',
      size: 3,
      mimetype: 'image/png',
      buffer: Buffer.from('89504e47', 'hex'),
    };

    it('uploads new logo, persists it, then deletes previous asset', async () => {
      const existing = buildEntity({ storeLogoUrl: 'https://old/logo.png', storeLogoPublicId: 'store/old' });
      repository.find.mockResolvedValue(existing);
      cloudinary.upload.mockResolvedValue({
        secureUrl: 'https://cdn/new.png',
        publicId: 'store/branding/new',
        width: 1, height: 1, format: 'png', bytes: 3,
      });
      repository.update.mockResolvedValue(
        buildEntity({ storeLogoUrl: 'https://cdn/new.png', storeLogoPublicId: 'store/branding/new' }),
      );
      cloudinary.deleteAsset.mockResolvedValue(true);

      const result = await service.uploadLogo(file);

      expect(cloudinary.upload).toHaveBeenCalledWith(
        { buffer: file.buffer, mimeType: 'image/png' },
        expect.objectContaining({
          folder: 'store/branding',
          allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
          maxFileSizeBytes: 2 * 1024 * 1024,
        }),
      );
      expect(repository.update).toHaveBeenCalledWith({
        storeLogoUrl: 'https://cdn/new.png',
        storeLogoPublicId: 'store/branding/new',
      });
      // DB persisted before old asset deletion
      expect(repository.update.mock.invocationCallOrder[0]).toBeLessThan(cloudinary.deleteAsset.mock.invocationCallOrder[0]);
      expect(cloudinary.deleteAsset).toHaveBeenCalledWith('store/old');
      expect(result.storeLogoUrl).toBe('https://cdn/new.png');
      expect(result).not.toHaveProperty('storeLogoPublicId');
    });

    it('cleans up newly uploaded asset when DB persistence fails', async () => {
      repository.find.mockResolvedValue(buildEntity({ storeLogoPublicId: 'store/old' }));
      cloudinary.upload.mockResolvedValue({
        secureUrl: 'https://cdn/new.png',
        publicId: 'store/branding/new',
        width: 1, height: 1, format: 'png', bytes: 3,
      });
      repository.update.mockRejectedValue(new Error('db down'));
      cloudinary.deleteAsset.mockResolvedValue(true);

      await expect(service.uploadLogo(file)).rejects.toThrow('db down');

      expect(cloudinary.deleteAsset).toHaveBeenCalledWith('store/branding/new');
      expect(cloudinary.deleteAsset).not.toHaveBeenCalledWith('store/old');
    });

    it('does not delete previous logo when replacement upload/persist fails before swap', async () => {
      repository.find.mockResolvedValue(buildEntity({ storeLogoPublicId: 'store/old' }));
      cloudinary.upload.mockRejectedValue(new BadRequestException('bad image'));

      await expect(service.uploadLogo(file)).rejects.toBeInstanceOf(BadRequestException);

      expect(repository.update).not.toHaveBeenCalled();
      expect(cloudinary.deleteAsset).not.toHaveBeenCalled();
    });

    it('rejects missing file', async () => {
      repository.find.mockResolvedValue(buildEntity());
      await expect(service.uploadLogo(undefined)).rejects.toBeInstanceOf(BadRequestException);
      expect(cloudinary.upload).not.toHaveBeenCalled();
    });
  });

  describe('removeLogo', () => {
    it('clears DB fields then deletes old Cloudinary asset', async () => {
      repository.find.mockResolvedValue(buildEntity({ storeLogoUrl: 'https://cdn/old.png', storeLogoPublicId: 'store/old' }));
      repository.update.mockResolvedValue(buildEntity({ storeLogoUrl: null, storeLogoPublicId: null }));
      cloudinary.deleteAsset.mockResolvedValue(true);

      const result = await service.removeLogo();

      expect(repository.update).toHaveBeenCalledWith({ storeLogoUrl: null, storeLogoPublicId: null });
      expect(repository.update.mock.invocationCallOrder[0]).toBeLessThan(cloudinary.deleteAsset.mock.invocationCallOrder[0]);
      expect(cloudinary.deleteAsset).toHaveBeenCalledWith('store/old');
      expect(result.storeLogoUrl).toBe('/logo.png');
    });

    it('handles missing previous logo safely', async () => {
      repository.find.mockResolvedValue(buildEntity({ storeLogoUrl: null, storeLogoPublicId: null }));
      repository.update.mockResolvedValue(buildEntity({ storeLogoUrl: null, storeLogoPublicId: null }));

      const result = await service.removeLogo();

      expect(repository.update).toHaveBeenCalled();
      expect(cloudinary.deleteAsset).not.toHaveBeenCalled();
      expect(result.storeLogoUrl).toBe('/logo.png');
    });
  });
});
