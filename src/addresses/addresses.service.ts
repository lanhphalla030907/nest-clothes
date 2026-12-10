import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { UsersRepository } from '../users/repositories/users.repository.js';
import { AddressResponseDto } from './dto/address-response.dto.js';
import { CreateAddressDto } from './dto/create-address.dto.js';
import { UpdateAddressDto } from './dto/update-address.dto.js';
import { AdministrativeLocationsService } from '../locations/administrative-locations.service.js';
import { AdministrativeLocationResponseDto } from '../locations/dto/administrative-location-response.dto.js';
import {
  AddressRepository,
  type Address,
  type AddressTransactionClient,
  type CreateAddressData,
  type UpdateAddressData,
} from './repositories/address.repository.js';

const PRISMA_UNIQUE_CONSTRAINT_VIOLATION = 'P2002';
const PRISMA_RECORD_NOT_FOUND = 'P2025';
const ADDRESS_MODEL = 'Address';
const ADDRESSES_ONE_DEFAULT_INDEX = 'addresses_one_default_per_user_key';


const DEFAULT_WRITE_ATTEMPTS = 3;

const DEFAULT_CANNOT_BE_UNSET_MESSAGE =
  'The default address cannot be unset; set another address as the default first';
const ADDRESSES_CHANGED_MESSAGE =
  'Addresses changed concurrently; retry the request';
const ADDRESS_NOT_FOUND_MESSAGE =
  'Address does not exist or does not belong to the caller';

@Injectable()
export class AddressesService {
  constructor(
    private readonly addressRepository: AddressRepository,
    private readonly usersRepository: UsersRepository,
    private readonly locationsService: AdministrativeLocationsService,
  ) {}

  async findAll(userId: string): Promise<AddressResponseDto[]> {
    await this.requireUser(userId);

    const addresses = await this.addressRepository.findAllByUserId(userId);

    return Promise.all(
      addresses.map((address) => this.toResponse(address)),
    );
  }

  
  async findOne(
    userId: string,
    addressId: string,
    client?: AddressTransactionClient,
  ): Promise<AddressResponseDto> {
    await this.requireUser(userId);

    const address = await this.requireOwnedAddress(addressId, userId, client);

    return this.toResponse(address, client);
  }

  
  async create(
    userId: string,
    dto: CreateAddressDto,
  ): Promise<AddressResponseDto> {
    await this.requireUser(userId);

    const address = await this.runDefaultTransaction(async (tx) => {
      const existingCount = await this.addressRepository.countByUserId(
        userId,
        tx,
      );
      const isDefault = dto.isDefault === true || existingCount === 0;

     
      if (isDefault && existingCount > 0) {
        await this.addressRepository.demoteDefaults(userId, null, tx);
      }

      return this.addressRepository.create(
        await this.buildCreateData(dto, userId, isDefault, tx),
        tx,
      );
    });

    return this.toResponse(address);
  }

 
  async update(
    userId: string,
    addressId: string,
    dto: UpdateAddressDto,
  ): Promise<AddressResponseDto> {
    await this.requireUser(userId);

    const existing = await this.requireOwnedAddress(addressId, userId);

    if (dto.isDefault === false && existing.isDefault) {
      throw new ConflictException(DEFAULT_CANNOT_BE_UNSET_MESSAGE);
    }

    const data = await this.buildUpdateData(existing, dto);
    const isPromotion = dto.isDefault === true && !existing.isDefault;
    const hasFieldChanges = Object.keys(data).length > 0;

    if (!isPromotion) {
    
      if (!hasFieldChanges) {
        return this.toResponse(existing);
      }

     
      try {
        return this.toResponse(
          await this.addressRepository.updateByIdAndUserId(
            addressId,
            userId,
            data,
          ),
        );
      } catch (error) {
        throw this.rethrowAsHttpError(error);
      }
    }

    const updated = await this.runDefaultTransaction(async (tx) => {
      await this.addressRepository.demoteDefaults(userId, addressId, tx);

      if (hasFieldChanges) {
        await this.addressRepository.updateByIdAndUserId(
          addressId,
          userId,
          data,
          tx,
        );
      }

    
      return this.addressRepository.promoteByIdAndUserId(addressId, userId, tx);
    });

    return this.toResponse(updated);
  }

 
  async setDefault(
    userId: string,
    addressId: string,
  ): Promise<AddressResponseDto> {
    await this.requireUser(userId);

    const updated = await this.runDefaultTransaction(async (tx) => {
      const address = await this.addressRepository.findByIdAndUserId(
        addressId,
        userId,
        tx,
      );

      if (address === null) {
        throw this.addressNotFound(addressId);
      }

      if (address.isDefault) {
        return address;
      }

      await this.addressRepository.demoteDefaults(userId, addressId, tx);

      return this.addressRepository.promoteByIdAndUserId(addressId, userId, tx);
    });

    return this.toResponse(updated);
  }

  
  async remove(userId: string, addressId: string): Promise<void> {
    await this.requireUser(userId);

    await this.runDefaultTransaction(async (tx) => {
      const address = await this.addressRepository.findByIdAndUserId(
        addressId,
        userId,
        tx,
      );

      if (address === null) {
        throw this.addressNotFound(addressId);
      }

      await this.addressRepository.deleteByIdAndUserId(addressId, userId, tx);

      if (!address.isDefault) {
        return;
      }

      const successor = await this.addressRepository.findDefaultSuccessor(
        userId,
        tx,
      );

      if (successor !== null) {
        await this.addressRepository.promoteByIdAndUserId(
          successor.id,
          userId,
          tx,
        );
      }
    });
  }

  
  private async runDefaultTransaction<T>(
    work: (tx: AddressTransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; attempt <= DEFAULT_WRITE_ATTEMPTS; attempt += 1) {
      try {
        return await this.addressRepository.runInTransaction(work);
      } catch (error) {
        if (
          attempt < DEFAULT_WRITE_ATTEMPTS &&
          (this.isDefaultRaceViolation(error) || this.isRecordMissing(error))
        ) {
          continue;
        }

        throw this.rethrowAsHttpError(error);
      }
    }

    /* c8 ignore next 3 */
    throw new ConflictException(ADDRESSES_CHANGED_MESSAGE);
  }

  
  private async requireUser(userId: string): Promise<void> {
    const user = await this.usersRepository.findById(userId);

    if (user === null) {
      throw new NotFoundException(`User ${userId} does not exist`);
    }
  }

  
  private async requireOwnedAddress(
    addressId: string,
    userId: string,
    client?: AddressTransactionClient,
  ) {
    const address = await this.addressRepository.findByIdAndUserId(
      addressId,
      userId,
      client,
    );

    if (address === null) {
      throw this.addressNotFound(addressId);
    }

    return address;
  }

  private addressNotFound(addressId: string): NotFoundException {
    return new NotFoundException(`Address ${addressId} does not exist`);
  }

  /** Copies the validated request onto the columns a create is allowed to write. */
  private async buildCreateData(
    dto: CreateAddressDto,
    userId: string,
    isDefault: boolean,
    tx: AddressTransactionClient,
  ): Promise<CreateAddressData> {
    const isCambodia = dto.countryCode === 'KH';
    if (
      isCambodia &&
      (dto.city !== undefined ||
        dto.stateProvince !== undefined ||
      !dto.district?.trim() ||
      !dto.commune?.trim())
    ) {
      throw new BadRequestException(
        'Select a province and provide both the district and commune for a Cambodia address',
      );
    }
    if (
      !isCambodia &&
      (dto.administrativeLocationPcode !== undefined ||
        dto.districtPcode !== undefined ||
        dto.communePcode !== undefined ||
        dto.district !== undefined ||
        dto.commune !== undefined)
    ) {
      throw new BadRequestException(
        'Cambodia administrative locations can only be used for country KH',
      );
    }
    let administrativeLocationPcode: string | null = null;
    if (isCambodia) {
      // Validate the full hierarchy if pcodes are provided
      if (dto.communePcode) {
        await this.locationsService.requireCommune(dto.communePcode, tx);
        // Verify the commune's district matches the provided districtPcode
        const path = await this.locationsService.getPath(dto.communePcode, tx);
        if (path && dto.districtPcode && path[1]?.pcode !== dto.districtPcode) {
          throw new BadRequestException(
            'The selected commune does not belong to the selected district',
          );
        }
        // Verify the district's province matches the provided administrativeLocationPcode
        if (path && dto.administrativeLocationPcode && path[0]?.pcode !== dto.administrativeLocationPcode) {
          throw new BadRequestException(
            'The selected district does not belong to the selected province',
          );
        }
        administrativeLocationPcode = dto.communePcode;
      } else if (dto.districtPcode) {
        await this.locationsService.requireProvince(dto.districtPcode, tx);
        // Verify the district belongs to the province
        const path = await this.locationsService.getPath(dto.districtPcode, tx);
        if (path && dto.administrativeLocationPcode && path[0]?.pcode !== dto.administrativeLocationPcode) {
          throw new BadRequestException(
            'The selected district does not belong to the selected province',
          );
        }
        administrativeLocationPcode = dto.districtPcode;
      } else {
        await this.locationsService.requireProvince(
          dto.administrativeLocationPcode,
          tx,
        );
        administrativeLocationPcode = dto.administrativeLocationPcode ?? null;
      }
    }
    return {
      userId,
      label: dto.label,
      recipientName: dto.recipientName,
      phone: dto.phone,
      addressLine1: dto.addressLine1,
      addressLine2: dto.addressLine2 ?? null,
      city: isCambodia ? dto.commune! : dto.city!,
      stateProvince: isCambodia ? dto.district! : (dto.stateProvince ?? null),
      administrativeLocationPcode,
      postalCode: dto.postalCode ?? null,
      countryCode: dto.countryCode,
      isDefault,
    };
  }

  private async buildUpdateData(
    existing: Address,
    dto: UpdateAddressDto,
  ): Promise<UpdateAddressData> {
    const data = buildUpdateData(dto);
    const countryCode = dto.countryCode ?? existing.countryCode;

    if (countryCode === 'KH') {
      if (dto.city !== undefined || dto.stateProvince !== undefined) {
        throw new BadRequestException(
          'Use the district and commune fields for Cambodia addresses',
        );
      }
      const locationChanged =
        dto.administrativeLocationPcode !== undefined ||
        dto.districtPcode !== undefined ||
        dto.communePcode !== undefined ||
        dto.district !== undefined ||
        dto.commune !== undefined ||
        (dto.countryCode !== undefined && existing.countryCode !== 'KH');
      if (!locationChanged) {
        return data;
      }
      let administrativeLocationPcode: string | null = existing.administrativeLocationPcode;
      let district: string | undefined = dto.district ?? existing.stateProvince ?? undefined;
      let commune: string | undefined = dto.commune ?? existing.city ?? undefined;

      // Validate hierarchy if pcodes are provided
      if (dto.communePcode !== undefined) {
        if (dto.communePcode !== null) {
          await this.locationsService.requireCommune(dto.communePcode);
          const path = await this.locationsService.getPath(dto.communePcode);
          if (path && dto.districtPcode && path[1]?.pcode !== dto.districtPcode) {
            throw new BadRequestException(
              'The selected commune does not belong to the selected district',
            );
          }
          if (path && dto.administrativeLocationPcode && path[0]?.pcode !== dto.administrativeLocationPcode) {
            throw new BadRequestException(
              'The selected district does not belong to the selected province',
            );
          }
          administrativeLocationPcode = dto.communePcode;
        } else {
          administrativeLocationPcode = null;
        }
      } else if (dto.districtPcode !== undefined) {
        if (dto.districtPcode !== null) {
          await this.locationsService.requireProvince(dto.districtPcode);
          const path = await this.locationsService.getPath(dto.districtPcode);
          if (path && dto.administrativeLocationPcode && path[0]?.pcode !== dto.administrativeLocationPcode) {
            throw new BadRequestException(
              'The selected district does not belong to the selected province',
            );
          }
          administrativeLocationPcode = dto.districtPcode;
        } else {
          administrativeLocationPcode = null;
        }
      } else if (dto.administrativeLocationPcode !== undefined) {
        if (dto.administrativeLocationPcode !== null) {
          await this.locationsService.requireProvince(dto.administrativeLocationPcode);
          administrativeLocationPcode = dto.administrativeLocationPcode;
        } else {
          administrativeLocationPcode = null;
        }
      }

      if (!district?.trim() || !commune?.trim()) {
        throw new BadRequestException(
          'Provide both the district and commune for a Cambodia address',
        );
      }
      data.city = commune;
      data.stateProvince = district;
      data.administrativeLocationPcode = administrativeLocationPcode;
    } else {
      if (dto.district !== undefined || dto.commune !== undefined) {
        throw new BadRequestException(
          'District and commune fields are only available for country KH',
        );
      }
      if (
        dto.administrativeLocationPcode !== undefined &&
        dto.administrativeLocationPcode !== null
      ) {
        throw new BadRequestException(
          'Cambodia administrative locations can only be used for country KH',
        );
      }
      if (dto.districtPcode !== undefined || dto.communePcode !== undefined) {
        throw new BadRequestException(
          'Cambodia administrative location pcodes can only be used for country KH',
        );
      }
      const city = dto.city ?? (existing.countryCode === countryCode ? existing.city : null);
      if (city === null || city.trim() === '') {
        throw new BadRequestException('A city is required outside Cambodia');
      }
      if (dto.countryCode !== undefined || dto.administrativeLocationPcode !== undefined) {
        data.administrativeLocationPcode = null;
      }
      if (dto.city !== undefined) data.city = dto.city;
    }
    return data;
  }

  private async toResponse(
    address: Address,
    client?: AddressTransactionClient,
  ): Promise<AddressResponseDto> {
    const path = await this.locationsService.getPath(
      address.administrativeLocationPcode,
      client,
    );
    return AddressResponseDto.fromEntity(
      address,
      path?.map(AdministrativeLocationResponseDto.fromEntity) ?? null,
    );
  }

  
  private rethrowAsHttpError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (this.isRecordMissing(error)) {
        throw new NotFoundException(ADDRESS_NOT_FOUND_MESSAGE);
      }

      if (this.isDefaultRaceViolation(error)) {
        throw new ConflictException(ADDRESSES_CHANGED_MESSAGE);
      }
    }

    throw error;
  }

 
  private isDefaultRaceViolation(error: unknown): boolean {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== PRISMA_UNIQUE_CONSTRAINT_VIOLATION
    ) {
      return false;
    }

    const meta = error.meta as
      | {
          modelName?: string;
          driverAdapterError?: {
            cause?: { constraint?: { index?: string } };
          };
        }
      | undefined;

    if (
      meta?.driverAdapterError?.cause?.constraint?.index ===
      ADDRESSES_ONE_DEFAULT_INDEX
    ) {
      return true;
    }

    return meta?.modelName === ADDRESS_MODEL;
  }

  
  private isRecordMissing(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === PRISMA_RECORD_NOT_FOUND
    );
  }
}


function buildUpdateData(dto: UpdateAddressDto): UpdateAddressData {
  const data: UpdateAddressData = {};

  if (dto.label !== undefined) {
    data.label = dto.label;
  }

  if (dto.recipientName !== undefined) {
    data.recipientName = dto.recipientName;
  }

  if (dto.phone !== undefined) {
    data.phone = dto.phone;
  }

  if (dto.addressLine1 !== undefined) {
    data.addressLine1 = dto.addressLine1;
  }

  if (dto.addressLine2 !== undefined) {
    data.addressLine2 = dto.addressLine2;
  }

  if (dto.city !== undefined) {
    data.city = dto.city;
  }

  if (dto.stateProvince !== undefined) {
    data.stateProvince = dto.stateProvince;
  }

  if (dto.administrativeLocationPcode !== undefined) {
    data.administrativeLocationPcode = dto.administrativeLocationPcode;
  }

  if (dto.postalCode !== undefined) {
    data.postalCode = dto.postalCode;
  }

  if (dto.countryCode !== undefined) {
    data.countryCode = dto.countryCode;
  }

  return data;
}
