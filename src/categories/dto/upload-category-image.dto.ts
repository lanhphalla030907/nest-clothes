import { IsOptional, IsString, MaxLength } from 'class-validator';

const ALT_TEXT_MAX_LENGTH = 255;
export class UploadCategoryImageDto {
  @IsOptional()
  @IsString()
  @MaxLength(ALT_TEXT_MAX_LENGTH)
  altText?: string;
}
