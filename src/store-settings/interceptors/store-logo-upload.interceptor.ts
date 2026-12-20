import { BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { isAllowedImageMimeType } from '../../cloudinary/cloudinary.constants.js';
import {
  STORE_LOGO_ALLOWED_MIME_TYPES,
  STORE_LOGO_MAX_FILE_SIZE_BYTES,
} from '../store-settings.constants.js';

export const STORE_LOGO_UPLOAD_FIELD = 'file';

/**
 * Multipart boundary for the singleton store logo.
 *
 * This is intentionally stricter than general product media: JPEG/PNG/WebP only
 * and a 2 MB cap. `CloudinaryService` re-validates size, MIME type, and actual
 * image bytes after buffering.
 */
export const StoreLogoUploadInterceptor = FileInterceptor(STORE_LOGO_UPLOAD_FIELD, {
  limits: { fileSize: STORE_LOGO_MAX_FILE_SIZE_BYTES },
  fileFilter: (
    _request: unknown,
    file: { mimetype: string },
    callback: (error: Error | null, acceptFile: boolean) => void,
  ) => {
    if (!isAllowedImageMimeType(file.mimetype)) {
      callback(
        new BadRequestException(
          `Unsupported image type. Allowed types: ${STORE_LOGO_ALLOWED_MIME_TYPES.join(', ')}`,
        ),
        false,
      );
      return;
    }

    // Interceptor gives an early, clear rejection for disallowed-but-image types
    // (e.g. GIF/AVIF) before the file is fully buffered.
    const normalized = file.mimetype.split(';')[0].trim().toLowerCase();
    if (!(STORE_LOGO_ALLOWED_MIME_TYPES as readonly string[]).includes(normalized)) {
      callback(
        new BadRequestException(
          `Unsupported image type. Allowed types: ${STORE_LOGO_ALLOWED_MIME_TYPES.join(', ')}`,
        ),
        false,
      );
      return;
    }

    callback(null, true);
  },
});
