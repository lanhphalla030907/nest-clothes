import { CLOUDINARY_ENV_VARS } from './cloudinary.constants.js';


export interface CloudinaryCredentials {
  readonly cloudName: string;
  readonly apiKey: string;
  readonly apiSecret: string;
}

export function readCloudinaryCredentials(
  env: NodeJS.ProcessEnv = process.env,
): CloudinaryCredentials {
  const missing: string[] = [];

  const cloudName = env[CLOUDINARY_ENV_VARS.cloudName];
  const apiKey = env[CLOUDINARY_ENV_VARS.apiKey];
  const apiSecret = env[CLOUDINARY_ENV_VARS.apiSecret];

  if (isBlank(cloudName)) {
    missing.push(CLOUDINARY_ENV_VARS.cloudName);
  }

  if (isBlank(apiKey)) {
    missing.push(CLOUDINARY_ENV_VARS.apiKey);
  }

  if (isBlank(apiSecret)) {
    missing.push(CLOUDINARY_ENV_VARS.apiSecret);
  }

  if (missing.length > 0) {
    throw new Error(
      `Cloudinary is not configured: missing required environment variable(s) ${missing.join(', ')}. ` +
        `Set them in the environment (see .env.example); values must not be committed.`,
    );
  }

  
  return Object.freeze({
    cloudName: cloudName as string,
    apiKey: apiKey as string,
    apiSecret: apiSecret as string,
  });
}
function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim().length === 0;
}
