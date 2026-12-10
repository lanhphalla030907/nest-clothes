import { IsString, Matches } from 'class-validator';

export class RefreshRequestDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, {
    message: 'operationKey must be 32 random bytes encoded as Base64URL',
  })
  operationKey: string;
}
