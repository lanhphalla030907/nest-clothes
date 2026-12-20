import { CLOUDINARY_ENV_VARS } from './cloudinary.constants.js';
import type { CloudinaryCredentials } from './cloudinary.config.js';


export const CLOUDINARY_CLIENT = Symbol('CLOUDINARY_CLIENT');


export const CLOUDINARY_CREDENTIALS = Symbol('CLOUDINARY_CREDENTIALS');


export interface CloudinaryClient {
  uploader: {
    upload_stream(
      options: Record<string, unknown>,
      callback: (error: unknown, result: unknown) => void,
    ): NodeJS.WritableStream & { end: (chunk: Buffer) => void };

    destroy(
      publicId: string,
      options: Record<string, unknown>,
      callback: (error: unknown, result: unknown) => void,
    ): void;
  };
}

export interface CloudinaryUploadInput {
  buffer: Buffer;
  mimeType: string;
}

export interface CloudinaryUploadOptions {
  folder?: string;
  allowedFormats?: readonly string[];
  allowedMimeTypes?: readonly string[];
  maxFileSizeBytes?: number;
}

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

export type { CloudinaryCredentials };
export { CLOUDINARY_ENV_VARS };
