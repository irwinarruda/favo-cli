import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { assertDomain, DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { ReleaseAssets } from '@/modules/machines/gateways/release-assets';
import { renameOver } from '@/modules/system/utils/rename-over';

const ReleaseBaseUrl = 'https://github.com/irwinarruda/favo-cli/releases/download';
const DownloadFolder = /\/download$/;
const TrailingSlashes = /\/+$/;
const LatestTag = /\/tag\/v(\d+\.\d+\.\d+)$/;
const ChecksumsFile = 'SHA256SUMS';
const ChecksumLine = /^([0-9a-fA-F]{64}) {2}(.+)$/;
const ChecksumsTimeoutMs = 30_000;
const AssetTimeoutMs = 300_000;
const NotFoundStatus = 404;
const ExecutableMode = 0o755;

export class GithubReleaseAssets extends ReleaseAssets {
  private readonly baseUrl: string;

  constructor(
    baseUrl = ReleaseBaseUrl,
    private readonly assetTimeoutMs = AssetTimeoutMs
  ) {
    super();
    this.baseUrl = baseUrl.replace(TrailingSlashes, '');
  }

  async latestVersion() {
    try {
      const response = await fetch(this.baseUrl.replace(DownloadFolder, '/latest'), {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(ChecksumsTimeoutMs),
      });
      const version = LatestTag.exec(response.headers.get('location') ?? '')?.[1];
      if (!version) throw new Error(`the server answered ${response.status} and named no version`);
      return version;
    } catch (error) {
      throw new DomainError(DomainErrorCode.assetMissing, `Could not find the newest favo: ${reasonOf(error)}`);
    }
  }

  async find(assetName: string, version: string) {
    const packedName = `${assetName}.gz`;
    const checksums = await this.fetchFile(ChecksumsFile, version, ChecksumsTimeoutMs);
    assertDomain(
      checksums,
      DomainErrorCode.assetMissing,
      `favo ${version} has no published release, so there is no ${assetName} to download. From source, run: bun run build:all && bun run install:local`
    );
    const sha256 = checksumOf(checksums.toString(), packedName);
    assertDomain(sha256, DomainErrorCode.assetMissing, `The favo ${version} release does not list ${packedName}.`);
    return { url: this.urlOf(packedName, version), sha256 };
  }

  async download(assetName: string, version: string, destination: string) {
    const packedName = `${assetName}.gz`;
    const { sha256 } = await this.find(assetName, version);
    const packed = await this.fetchFile(packedName, version, this.assetTimeoutMs);
    assertDomain(packed, DomainErrorCode.assetMissing, `The favo ${version} release lists ${packedName} but lacks it.`);
    const actual = createHash('sha256').update(packed).digest('hex');
    assertDomain(
      actual === sha256,
      DomainErrorCode.assetMissing,
      `${packedName} (favo ${version}) failed its checksum.`
    );
    const binary = await promisify(gunzip)(packed).catch((error) => {
      throw new DomainError(
        DomainErrorCode.assetMissing,
        `${packedName} (favo ${version}) is corrupt: ${reasonOf(error)}`
      );
    });
    await writeExecutable(binary, destination).catch((error) => {
      throw new DomainError(
        DomainErrorCode.assetMissing,
        `Could not save ${assetName} (favo ${version}): ${reasonOf(error)}`
      );
    });
  }

  private urlOf(file: string, version: string) {
    return `${this.baseUrl}/v${version}/${file}`;
  }

  private async fetchFile(file: string, version: string, timeoutMs: number) {
    try {
      const response = await fetch(this.urlOf(file, version), {
        signal: AbortSignal.timeout(timeoutMs),
        decompress: false,
      });
      if (response.status === NotFoundStatus) return undefined;
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw new DomainError(
        DomainErrorCode.assetMissing,
        `Could not download ${file} (favo ${version}): ${reasonOf(error)}`
      );
    }
  }
}

function checksumOf(checksums: string, fileName: string) {
  for (const line of checksums.split('\n')) {
    const [, checksum, name] = ChecksumLine.exec(line.trim()) ?? [];
    if (name === fileName) return checksum!.toLowerCase();
  }
  return undefined;
}

async function writeExecutable(binary: Uint8Array, destination: string) {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(temporary, binary, { mode: ExecutableMode });
    await renameOver(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function reasonOf(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  return error.name === 'TimeoutError' ? 'it timed out' : error.message;
}
