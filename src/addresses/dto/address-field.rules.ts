
export const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;
export const trimRequiredField = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export const trimOptionalField = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() === ''
    ? null
    : trimRequiredField({ value });
export const normalizeCountryCode = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
export const LABEL_MAX_LENGTH = 50;
export const RECIPIENT_NAME_MAX_LENGTH = 150;
export const PHONE_MAX_LENGTH = 30;
export const ADDRESS_LINE_MAX_LENGTH = 255;
export const CITY_MAX_LENGTH = 100;
export const STATE_PROVINCE_MAX_LENGTH = 100;
export const POSTAL_CODE_MAX_LENGTH = 20;
