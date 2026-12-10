import type { User } from '../../generated/prisma/client.js';
import { UserResponseDto } from '../../users/dto/user-response.dto.js';


export class LoginResponseDto {
  accessToken: string;


  expiresIn: string;

  user: UserResponseDto;


  static fromIdentity(
    user: User,
    accessToken: string,
    expiresIn: string,
  ): LoginResponseDto {
    const dto = new LoginResponseDto();

    dto.accessToken = accessToken;
    dto.expiresIn = expiresIn;
    dto.user = UserResponseDto.fromEntity(user);
    return dto;
  }
}

export interface AuthSessionSecrets {
  rawRefreshToken: string;
  rawCsrfToken: string;
  familyId: string;
  expiresAt: Date;
}

const AUTH_SESSION_SECRETS = Symbol('AUTH_SESSION_SECRETS');

type LoginResponseWithSecrets = LoginResponseDto & {
  [AUTH_SESSION_SECRETS]?: AuthSessionSecrets;
};

export function attachAuthSessionSecrets(
  response: LoginResponseDto,
  secrets: AuthSessionSecrets,
): LoginResponseDto {
  Object.defineProperty(response as LoginResponseWithSecrets, AUTH_SESSION_SECRETS, {
    value: Object.freeze({ ...secrets }),
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return response;
}

export function getAuthSessionSecrets(
  response: LoginResponseDto,
): AuthSessionSecrets | undefined {
  return (response as LoginResponseWithSecrets)[AUTH_SESSION_SECRETS];
}
