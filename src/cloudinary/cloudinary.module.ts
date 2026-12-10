import { Global, Module } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { readCloudinaryCredentials } from './cloudinary.config.js';
import { CloudinaryService } from './cloudinary.service.js';
import {
  CLOUDINARY_CLIENT,
  CLOUDINARY_CREDENTIALS,
  type CloudinaryClient,
  type CloudinaryCredentials,
} from './cloudinary.types.js';

const cloudinaryCredentialsProvider = {
  provide: CLOUDINARY_CREDENTIALS,
  useFactory: (): CloudinaryCredentials => readCloudinaryCredentials(),
};

const cloudinaryClientProvider = {
  provide: CLOUDINARY_CLIENT,
  useFactory: (
    credentials: CloudinaryCredentials,
  ): CloudinaryClient => {
    cloudinary.config({
      cloud_name: credentials.cloudName,
      api_key: credentials.apiKey,
      api_secret: credentials.apiSecret,
      secure: true,
    });

    return cloudinary as unknown as CloudinaryClient;
  },
  inject: [CLOUDINARY_CREDENTIALS],
};

@Global()
@Module({
  providers: [
    cloudinaryCredentialsProvider,
    cloudinaryClientProvider,
    CloudinaryService,
  ],
  exports: [CloudinaryService],
})
export class CloudinaryModule {}
