import {
  channelCommandSchema,
  channelConnectionsSchema,
  channelResultSchema,
  type ChannelCommand,
} from './contracts';
import { request } from './notification-preferences';

const path = 'notification-channels';
export function connections() {
  return request(path, channelConnectionsSchema);
}
export async function command(input: ChannelCommand) {
  const parsed = channelCommandSchema.safeParse(input);
  if (!parsed.success || !navigator.onLine) throw new Error('channel');
  return request(path, channelResultSchema, 'POST', parsed.data);
}
export type Connections = Awaited<ReturnType<typeof connections>>;
export type Command = ChannelCommand;
