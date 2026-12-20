import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateStoreSettingDto } from './update-store-setting.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const transformBody = (body: Record<string, unknown>) =>
  pipe.transform(body, {
    type: 'body',
    metatype: UpdateStoreSettingDto,
  }) as Promise<UpdateStoreSettingDto>;

describe('UpdateStoreSettingDto', () => {
  it('normalizes permitted values and drops blank optional strings', async () => {
    const dto = await transformBody({
      storeName: '  LOMOR  ',
      currency: ' usd ',
      description: '  ',
      contactEmail: ' Ops@lomor.test ',
      phoneNumber: ' +855 123 456 78 ',
      address: { line1: ' 12 Street ', countryCode: ' kh ' },
      socialLinks: { website: ' https://lomor.test ', instagram: '' },
    });

    expect(dto).toMatchObject({
      storeName: 'LOMOR',
      currency: 'USD',
      description: null,
      contactEmail: 'Ops@lomor.test',
      phoneNumber: '+855 123 456 78',
    });
    expect(dto.address).toEqual({ line1: '12 Street', countryCode: 'KH' });
    expect(dto.socialLinks).toEqual({
      website: 'https://lomor.test',
      instagram: null,
    });
  });

  it('allows explicit nulls to clear nullable fields', async () => {
    const dto = await transformBody({
      description: null,
      contactEmail: null,
      phoneNumber: null,
      address: null,
      socialLinks: null,
    });

    expect(dto.description).toBeNull();
    expect(dto.contactEmail).toBeNull();
    expect(dto.phoneNumber).toBeNull();
    expect(dto.address).toBeNull();
    expect(dto.socialLinks).toBeNull();
  });

  it('accepts valid usdToKhrRate values including decimals and KHR display currency', async () => {
    const dtoInt = await transformBody({ currency: 'khr', usdToKhrRate: 4000 });
    expect(dtoInt.currency).toBe('KHR');
    expect(dtoInt.usdToKhrRate).toBe(4000);

    const dtoDecimal = await transformBody({ usdToKhrRate: 4050.25 });
    expect(dtoDecimal.usdToKhrRate).toBe(4050.25);

    const dtoMin = await transformBody({ usdToKhrRate: 0.01 });
    expect(dtoMin.usdToKhrRate).toBe(0.01);

    const dtoMax = await transformBody({ usdToKhrRate: 100000 });
    expect(dtoMax.usdToKhrRate).toBe(100000);

    const dtoString = await transformBody({ usdToKhrRate: '4100.50' });
    expect(dtoString.usdToKhrRate).toBe(4100.5);
  });

  it.each([
    ['null store name', { storeName: null }],
    ['blank store name', { storeName: '   ' }],
    ['invalid email', { contactEmail: 'not-an-email' }],
    ['short phone number', { phoneNumber: '123' }],
    ['currency symbol', { currency: '$' }],
    ['two-letter currency', { currency: 'US' }],
    ['unknown three-letter currency', { currency: 'ZZZ' }],
    ['unsupported display currency', { currency: 'EUR' }],
    ['immutable baseCurrency field', { baseCurrency: 'KHR' }],
    ['null usdToKhrRate', { usdToKhrRate: null }],
    ['empty string usdToKhrRate', { usdToKhrRate: '' }],
    ['blank string usdToKhrRate', { usdToKhrRate: '   ' }],
    ['non-numeric usdToKhrRate', { usdToKhrRate: 'abc' }],
    ['scientific notation string usdToKhrRate', { usdToKhrRate: '1e3' }],
    ['boolean true usdToKhrRate', { usdToKhrRate: true }],
    ['boolean false usdToKhrRate', { usdToKhrRate: false }],
    ['array usdToKhrRate', { usdToKhrRate: [4000] }],
    ['object usdToKhrRate', { usdToKhrRate: {} }],
    ['zero usdToKhrRate', { usdToKhrRate: 0 }],
    ['negative usdToKhrRate', { usdToKhrRate: -4000 }],
    ['below min usdToKhrRate', { usdToKhrRate: 0.001 }],
    ['above max usdToKhrRate', { usdToKhrRate: 100000.01 }],
    ['more than 2 decimal places usdToKhrRate', { usdToKhrRate: 4000.123 }],
    ['NaN usdToKhrRate', { usdToKhrRate: Number.NaN }],
    ['Infinity usdToKhrRate', { usdToKhrRate: Number.POSITIVE_INFINITY }],
    ['non-ISO country code', { address: { countryCode: 'USA' } }],
    ['unsafe social URL', { socialLinks: { website: 'javascript:alert(1)' } }],
    ['internal logo field', { storeLogoUrl: 'https://cdn.test/logo.png' }],
    ['internal cloudinary field', { storeLogoPublicId: 'store/logo' }],
    ['unknown nested address field', { address: { secret: 'x' } }],
  ])('rejects %s', async (_name, body) => {
    await expect(transformBody(body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
