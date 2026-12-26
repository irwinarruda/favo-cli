import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { ReleaseAssets } from '@/modules/machines/gateways/release-assets';
import type { FileSystem } from '@/modules/system/gateways/file-system';

const PublishedSha256 = 'a'.repeat(64);

export function publishedAssetOf(assetName: string, version: string) {
  return { url: `https://releases.test/v${version}/${assetName}.gz`, sha256: PublishedSha256 };
}

export class ScriptedReleaseAssets extends ReleaseAssets {
  readonly downloads: { assetName: string; version: string; destination: string }[] = [];
  readonly finds: string[] = [];
  latest = '0.0.1';
  failure?: string;
  downloadFailure?: string;

  constructor(private readonly fileSystem: FileSystem) {
    super();
  }

  async latestVersion() {
    if (this.failure) throw new DomainError(DomainErrorCode.assetMissing, this.failure);
    return this.latest;
  }

  async find(assetName: string, version: string) {
    this.finds.push(assetName);
    if (this.failure) throw new DomainError(DomainErrorCode.assetMissing, this.failure);
    return publishedAssetOf(assetName, version);
  }

  async download(assetName: string, version: string, destination: string) {
    this.downloads.push({ assetName, version, destination });
    const failure = this.failure ?? this.downloadFailure;
    if (failure) throw new DomainError(DomainErrorCode.assetMissing, failure);
    await this.fileSystem.writePrivateText(destination, `${assetName} ${version}`);
  }
}
