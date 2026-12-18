export type ResponseSchema<T> = { parse(value: unknown): T };

export async function parseResponse<T>(response: Response, schema: ResponseSchema<T>): Promise<T> {
  const payload: unknown = await response.json();
  return schema.parse(payload);
}

export function formValues(form: FormData): Record<string, string> {
  return Object.fromEntries(
    [...form.entries()].map(([key, value]) => [key, typeof value === 'string' ? value : '']),
  );
}

export function formStrings(form: FormData, key: string): string[] {
  return form.getAll(key).map((value) => (typeof value === 'string' ? value : ''));
}
