import { mockDb } from '@/__tests__/db';
import type { IClipboardGateway } from './IClipboardGateway';

export class TestClipboardGateway implements IClipboardGateway {
  async copy(text: string) {
    mockDb.clipboard.push(text);
    return true;
  }
}
