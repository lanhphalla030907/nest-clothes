import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersRepository } from './users.repository.js';

describe('UsersRepository', () => {
  let repository: UsersRepository;
  let findUnique: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    findUnique = vi.fn();
    findMany = vi.fn();
    count = vi.fn();
    transaction = vi.fn();
    create = vi.fn();
    update = vi.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersRepository,
        {
          provide: PrismaService,
          useValue: {
            user: { findUnique, findMany, count, create, update },
            $transaction: transaction,
          },
        },
      ],
    }).compile();

    repository = module.get<UsersRepository>(UsersRepository);
  });

  const searchTermFilter = (term: string) => ({
    OR: [
      { firstName: { contains: term, mode: 'insensitive' } },
      { lastName: { contains: term, mode: 'insensitive' } },
      { email: { contains: term, mode: 'insensitive' } },
    ],
  });

  it('should be defined', () => {
    expect(repository).toBeDefined();
  });

  it('findByEmail queries the unique email and returns the entity', async () => {
    const user = { id: 'user-1', email: 'ada@example.com' };
    findUnique.mockResolvedValue(user);

    await expect(repository.findByEmail('ada@example.com')).resolves.toBe(user);
    expect(findUnique).toHaveBeenCalledWith({
      where: { email: 'ada@example.com' },
    });
  });

  it('findByEmail returns null when no user matches', async () => {
    findUnique.mockResolvedValue(null);

    await expect(repository.findByEmail('nobody@example.com')).resolves.toBeNull();
  });

  it('create forwards the supplied data unchanged', async () => {
    const data = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
      passwordHash: '$argon2id$digest',
      status: 'ACTIVE',
    };
    const user = { id: 'user-1', ...data };
    create.mockResolvedValue(user);

    await expect(repository.create(data)).resolves.toBe(user);
    expect(create).toHaveBeenCalledWith({ data });
  });

  it('updateLastLoginAt writes only lastLoginAt', async () => {
    const lastLoginAt = new Date('2026-02-02T10:00:00.000Z');
    const user = { id: 'user-1', lastLoginAt };
    update.mockResolvedValue(user);

    await expect(
      repository.updateLastLoginAt('user-1', lastLoginAt),
    ).resolves.toBe(user);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { lastLoginAt },
    });
  });

  describe('findAdminPage', () => {
    beforeEach(() => {
      findMany.mockResolvedValue([]);
      count.mockResolvedValue(0);
      transaction.mockImplementation(
        async (operations: Promise<unknown>[]) => Promise.all(operations),
      );
    });

    it('searches each whitespace-separated term across name and email', async () => {
      await repository.findAdminPage({
        page: 2,
        limit: 5,
        role: Role.CASHIER,
        search: '  Grace   Hopper ',
      });

      const expectedWhere = {
        role: Role.CASHIER,
        AND: [searchTermFilter('Grace'), searchTermFilter('Hopper')],
      };

      expect(findMany).toHaveBeenCalledWith({
        where: expectedWhere,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      });
      // Totals must be counted with the exact same predicate as the rows.
      expect(count).toHaveBeenCalledWith({ where: expectedWhere });
    });

    it('matches an email address and keeps the pagination metadata bounds', async () => {
      await repository.findAdminPage({
        page: 1,
        limit: 10,
        search: 'grace@example.test',
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { AND: [searchTermFilter('grace@example.test')] },
          skip: 0,
          take: 10,
        }),
      );
    });

    it('ignores a blank search and combines the role and status filters', async () => {
      await repository.findAdminPage({
        page: 3,
        limit: 25,
        role: Role.DELIVERY_STAFF,
        status: 'INACTIVE',
        search: '   ',
      });

      const expectedWhere = {
        role: Role.DELIVERY_STAFF,
        status: 'INACTIVE',
      };

      expect(findMany).toHaveBeenCalledWith({
        where: expectedWhere,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        skip: 50,
        take: 25,
      });
      expect(count).toHaveBeenCalledWith({ where: expectedWhere });
    });
  });
});
