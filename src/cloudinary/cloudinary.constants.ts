
export const CLOUDINARY_ENV_VARS = {
  cloudName: 'CLOUDINARY_CLOUD_NAME',
  apiKey: 'CLOUDINARY_API_KEY',
  apiSecret: 'CLOUDINARY_API_SECRET',
} as const;


export const CLOUDINARY_UPLOAD_FOLDER = 'products/';

export const CLOUDINARY_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
export const CLOUDINARY_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
] as const;
export const CLOUDINARY_ALLOWED_FORMATS = [
  'jpg',
  'png',
  'webp',
  'avif',
  'gif',
] as const;

export const CLOUDINARY_RESOURCE_TYPE = 'image';

export const normalizeImageMimeType = (mimeType: string): string =>
  typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';

export const isAllowedImageMimeType = (mimeType: string): boolean => {
  const normalized = normalizeImageMimeType(mimeType);

  return (
    normalized.length > 0 &&
    (CLOUDINARY_ALLOWED_MIME_TYPES as readonly string[]).includes(normalized)
  );
};
