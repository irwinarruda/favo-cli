import { parseJson } from '@favo/domain/shared/parse-json';
import { z } from 'zod';
import type { FileSystem } from '@/modules/system/gateways/file-system';
import type { FavoPaths } from '@/shared/config/favo-paths';

const Header = z.strictObject({ version: z.string(), checksum: z.string() });

export type HeldTokenReading = { stamp: string; text: string };
export type HeldTokenReadings = Map<string, HeldTokenReading>;

export class TokenReadingRepository {
  constructor(
    private readonly fileSystem: FileSystem,
    private readonly paths: FavoPaths,
    private readonly version: string
  ) {}

  async read(): Promise<HeldTokenReadings> {
    const file = (await this.fileSystem.readText(this.paths.tokenReadingsFile)) ?? '';
    const headerEnd = file.indexOf('\n');
    const header = Header.safeParse(parseJson(file.slice(0, headerEnd)));
    const body = file.slice(headerEnd + 1);
    if (header.data?.version !== this.version || header.data.checksum !== checksumOf(body)) return new Map();
    const [index = '', ...texts] = body.split('\n');
    const logs: { path: string; stamp: string }[] = JSON.parse(index);
    return new Map(logs.map(({ path, stamp }, at) => [path, { stamp, text: texts[at]! }]));
  }

  async save(readings: HeldTokenReadings) {
    const logs = [...readings].map(([path, { stamp }]) => ({ path, stamp }));
    const body = [JSON.stringify(logs), ...[...readings.values()].map(({ text }) => text)].join('\n');
    const header = JSON.stringify({ version: this.version, checksum: checksumOf(body) });
    await this.fileSystem.ensurePrivateDirectory(this.paths.usage);
    await this.fileSystem.replaceText(this.paths.tokenReadingsFile, `${header}\n${body}`);
  }
}

function checksumOf(text: string) {
  return Bun.hash(text).toString();
}
