
export interface UploadedCategoryImageFile {
  /** Filename as declared by the client. Never used; deliberately not trusted. */
  originalname: string;
  /** Size in bytes, per multer. Cross-checked against `buffer.length`. */
  size: number;
  /** Client-declared MIME type. A hint only — never the sole basis for a decision. */
  mimetype: string;
  /** The decoded bytes, present because storage is in-memory. */
  buffer: Buffer;
}
