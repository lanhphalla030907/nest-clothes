import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import {
  CLOUDINARY_ALLOWED_FORMATS,
  CLOUDINARY_ALLOWED_MIME_TYPES,
  CLOUDINARY_MAX_FILE_SIZE_BYTES,
  CLOUDINARY_RESOURCE_TYPE,
  CLOUDINARY_UPLOAD_FOLDER,
  isAllowedImageMimeType,
  normalizeImageMimeType,
} from './cloudinary.constants.js';
import {
  CLOUDINARY_CLIENT,
  CLOUDINARY_CREDENTIALS,
  type CloudinaryClient,
  type CloudinaryCredentials,
  type CloudinaryUploadInput,
  type CloudinaryUploadOptions,
  type CloudinaryUploadResult,
} from './cloudinary.types.js';

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  constructor(
    @Inject(CLOUDINARY_CLIENT) private readonly client: CloudinaryClient,
    @Inject(CLOUDINARY_CREDENTIALS)
    private readonly credentials: CloudinaryCredentials,
  ) {}

  async upload(
    input: CloudinaryUploadInput,
    options: CloudinaryUploadOptions = {},
  ): Promise<CloudinaryUploadResult> {
    this.assertBufferIsPresent(input.buffer);
    this.assertWithinSizeLimit(input.buffer, options.maxFileSizeBytes);
    this.assertMimeTypeIsAllowed(input.buffer, input.mimeType, options.allowedMimeTypes);

    const response = await this.runUpload(input.buffer, options);

    return this.toUploadResult(response);
  }

  async deleteAsset(publicId: string): Promise<boolean> {
    this.assertPublicIdIsPresent(publicId);

    await this.runDelete(publicId);

    return true;
  }

  private assertBufferIsPresent(buffer: Buffer): void {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new BadRequestException('Image file is empty');
    }
  }

  private assertWithinSizeLimit(buffer: Buffer, maxFileSizeBytes = CLOUDINARY_MAX_FILE_SIZE_BYTES): void {
    if (buffer.length > maxFileSizeBytes) {
      throw new BadRequestException(
        `Image file exceeds the maximum size of ${maxFileSizeBytes} bytes`,
      );
    }
  }

  private assertMimeTypeIsAllowed(
    buffer: Buffer,
    mimeType: string,
    allowedMimeTypes: readonly string[] = CLOUDINARY_ALLOWED_MIME_TYPES,
  ): void {
    const normalized = normalizeImageMimeType(mimeType);
    if (normalized.length === 0 || !allowedMimeTypes.includes(normalized)) {
      throw new BadRequestException(
        `Unsupported image type. Allowed types: ${allowedMimeTypes.join(', ')}`,
      );
    }

    const detected = this.detectImageMimeType(buffer);
    if (!detected || detected !== normalized || !allowedMimeTypes.includes(detected)) {
      throw new BadRequestException('Image file content does not match an allowed image type');
    }
  }

  private detectImageMimeType(buffer: Buffer): string | null {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return 'image/png';
    }
    if (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (
      buffer.length >= 12 &&
      buffer.toString('ascii', 4, 8) === 'ftyp'
    ) {
      const brand = buffer.toString('ascii', 8, 12);
      if (brand === 'avif' || brand === 'avis') return 'image/avif';
    }
    if (
      buffer.length >= 6 &&
      (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a')
    ) {
      return 'image/gif';
    }
    return null;
  }

  private assertPublicIdIsPresent(publicId: string): void {
    if (typeof publicId !== 'string' || publicId.trim().length === 0) {
      throw new BadRequestException('publicId is required');
    }
  }

  private runUpload(
    buffer: Buffer,
    options: CloudinaryUploadOptions,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      try {
        const stream = this.client.uploader.upload_stream(
          {
            folder: options.folder ?? CLOUDINARY_UPLOAD_FOLDER,
            resource_type: CLOUDINARY_RESOURCE_TYPE,
            allowed_formats: [...(options.allowedFormats ?? CLOUDINARY_ALLOWED_FORMATS)],
            overwrite: false,
          },
          (error: unknown, result: unknown) => {
            if (error) {
              reject(this.toUploadFailure(error));

              return;
            }

            resolve(result as Record<string, unknown>);
          },
        );

        stream.once('error', (error: unknown) => {
          reject(this.toUploadFailure(error));
        });

        stream.end(buffer);
      } catch (error) {
        reject(this.toUploadFailure(error));
      }
    });
  }

  private runDelete(publicId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.client.uploader.destroy(
        publicId,
        { resource_type: CLOUDINARY_RESOURCE_TYPE, invalidate: true },
        (error: unknown) => {
          if (error && !this.isNotFound(error)) {
            reject(this.toDeleteFailure(publicId, error));

            return;
          }

          resolve();
        },
      );
    });
  }

  private isNotFound(error: unknown): boolean {
    const code = (error as { http_code?: number } | null)?.http_code;

    return code === 404;
  }

  private toUploadFailure(error: unknown): InternalServerErrorException {
    const detail = this.extractSafeDetail(error);

    this.logger.error(`Cloudinary upload failed: ${detail}`);

    return new InternalServerErrorException(
      `Image upload failed${detail ? `: ${detail}` : ''}`,
    );
  }

  private toDeleteFailure(
    publicId: string,
    error: unknown,
  ): InternalServerErrorException {
    const detail = this.extractSafeDetail(error);

    this.logger.error(`Cloudinary delete failed for ${publicId}: ${detail}`);

    return new InternalServerErrorException(
      `Image deletion failed${detail ? `: ${detail}` : ''}`,
    );
  }

  private extractSafeDetail(error: unknown): string {
    if (error === null || error === undefined) {
      return '';
    }

    const message =
      typeof error === 'string'
        ? error
        : ((error as { message?: unknown }).message ?? '');

    if (typeof message !== 'string' || message.length === 0) {
      return '';
    }

    return this.redactSecrets(message);
  }

  private redactSecrets(text: string): string {
    let safe = text;

    for (const secret of [
      this.credentials.apiSecret,
      this.credentials.apiKey,
      this.credentials.cloudName,
    ]) {
      if (typeof secret === 'string' && secret.length > 0) {
        safe = safe.split(secret).join('[redacted]');
      }
    }

    return safe;
  }

  private toUploadResult(
    response: Record<string, unknown>,
  ): CloudinaryUploadResult {
    return {
      secureUrl: String(response['secure_url'] ?? ''),
      publicId: String(response['public_id'] ?? ''),
      width: Number(response['width'] ?? 0),
      height: Number(response['height'] ?? 0),
      format: String(response['format'] ?? ''),
      bytes: Number(response['bytes'] ?? 0),
    };
  }
}