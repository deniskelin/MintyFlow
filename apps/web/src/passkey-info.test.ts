import { describe, expect, test } from 'vitest';
import {
  isDuplicatePasskeyError,
  passkeyDeviceLabel,
  passkeyDuplicateProvider,
  passkeyProviderFromUserAgent,
  passkeyProviderName,
  passkeyRegistrationError,
  passkeyVerificationError,
} from './passkey-info';
import { ru } from './ru';

const appleAaguid = 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd';
const zeroAaguid = '00000000-0000-0000-0000-000000000000';

describe('провайдер ключа доступа', () => {
  test('определяет известные AAGUID и подставляет провайдера по платформе', () => {
    expect(passkeyProviderName({ aaguid: appleAaguid, platform: null, browser: null })).toBe(
      'Apple Passwords / iCloud Keychain',
    );
    expect(passkeyProviderName({ aaguid: zeroAaguid, platform: 'iPad', browser: 'Safari' })).toBe(
      'Apple Passwords / iCloud Keychain',
    );
    expect(passkeyProviderName({ aaguid: null, platform: 'Windows', browser: 'Chrome' })).toBe('Windows Hello');
    expect(
      passkeyProviderName({ aaguid: 'bada5566-a7aa-401f-bd96-45619a55120d', platform: 'PC', browser: 'Other' }),
    ).toBe('1Password');
    expect(passkeyProviderName({ aaguid: null, platform: 'Linux', browser: 'Chrome' })).toBeNull();
  });

  test('показывает устройство создания без технических значений Other', () => {
    expect(passkeyDeviceLabel({ platform: 'iPad', browser: 'Safari' })).toBe('iPad · Safari');
    expect(passkeyDeviceLabel({ platform: 'Other', browser: 'Other' })).toBeNull();
    expect(passkeyDeviceLabel({ platform: null, browser: null })).toBeNull();
  });

  test('определяет провайдера дубликата по сохранённым ключам или User-Agent', () => {
    const iphoneSafari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
    expect(passkeyProviderFromUserAgent(iphoneSafari)).toBe('Apple Passwords / iCloud Keychain');
    expect(passkeyDuplicateProvider([{ aaguid: appleAaguid, platform: 'iPhone', browser: 'Safari' }])).toBe(
      'Apple Passwords / iCloud Keychain',
    );
    expect(
      passkeyDuplicateProvider(
        [
          { aaguid: appleAaguid, platform: 'iPhone', browser: 'Safari' },
          { aaguid: 'bada5566-a7aa-401f-bd96-45619a55120d', platform: 'iPad', browser: 'Safari' },
        ],
        iphoneSafari,
      ),
    ).toBe('Apple Passwords / iCloud Keychain');
    expect(passkeyDuplicateProvider([], iphoneSafari)).toBe('Apple Passwords / iCloud Keychain');
    expect(passkeyDuplicateProvider([], 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0')).toBeNull();
  });
});

describe('ошибки подтверждения ключа', () => {
  const keys = [{ aaguid: appleAaguid, platform: 'iPad' as const, browser: 'Safari' as const }];

  test('дубликат сообщает провайдера, даже если Safari скрывает причину', () => {
    const error = { name: 'InvalidStateError', message: 'The object is in an invalid state.' };
    expect(isDuplicatePasskeyError(error)).toBe(true);
    expect(passkeyRegistrationError(error, keys)).toBe(
      ru.passkeyDuplicate.replace('{provider}', 'Apple Passwords / iCloud Keychain'),
    );
    expect(passkeyRegistrationError(error, [])).toBe(ru.passkeyDuplicateUnknown);
    expect(isDuplicatePasskeyError({ name: 'InvalidStateError', message: 'not, or is no longer, usable' })).toBe(
      false,
    );
  });

  test('отмена, таймаут, неподдерживаемый аутентификатор и адрес различаются', () => {
    expect(passkeyRegistrationError({ name: 'NotAllowedError' }, keys)).toBe(ru.passkeyCancelled);
    expect(passkeyRegistrationError({ name: 'AbortError' }, keys)).toBe(ru.passkeyCancelled);
    expect(passkeyRegistrationError({ name: 'NotSupportedError' }, keys)).toBe(ru.passkeyUnsupported);
    expect(passkeyRegistrationError({ name: 'ConstraintError' }, keys)).toBe(ru.passkeySetupRequired);
    expect(passkeyRegistrationError({ name: 'SecurityError' }, keys)).toBe(ru.passkeyDomainError);
    expect(passkeyRegistrationError(new Error('boom'), keys)).toBe(ru.passkeyError);
  });

  test('ошибки серверной проверки не подменяются общим сообщением', () => {
    expect(passkeyVerificationError({ status: 401 })).toBe(ru.passkeyExpired);
    expect(passkeyVerificationError({ status: 400 })).toBe(ru.passkeyInvalid);
    expect(passkeyVerificationError({ status: 429 })).toBe(ru.tooMany);
    expect(passkeyVerificationError({ status: 500 })).toBe(ru.connectionError);
    expect(passkeyVerificationError(new Error('timeout'))).toBe(ru.connectionError);
    expect(passkeyVerificationError(new Error(ru.blockedLogin + ' причина'))).toBe(ru.blockedLogin + ' причина');
  });
});
