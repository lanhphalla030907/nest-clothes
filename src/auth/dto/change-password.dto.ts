import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { Match } from './match.decorator.js';

/**
 * Authenticated self-service password change.
 *
 * The current password proves possession of the account; the new password
 * follows the same length rules as registration/reset. Confirmation is
 * validated at the request boundary like other malformed input.
 */
export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword: string;

  @IsString()
  @IsNotEmpty()
  @Match('newPassword', { message: 'Passwords do not match.' })
  confirmPassword: string;
}
