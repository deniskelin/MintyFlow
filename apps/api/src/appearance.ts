import { BadRequestException } from '@nestjs/common';
import { appearanceInputSchema } from '@mintyflow/contracts';

export function readAppearance(body: unknown) {
  const result = appearanceInputSchema.safeParse(body);
  if (!result.success) throw new BadRequestException();
  const { color, icon } = result.data;
  return { ...(icon !== undefined && { icon }), ...(color !== undefined && { color }) };
}
