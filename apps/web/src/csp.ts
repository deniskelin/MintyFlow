import { config } from 'zod/v4/core';

// До загрузки контрактов отключаем пробный вызов Function, запрещённый CSP.
config({ jitless: true });
