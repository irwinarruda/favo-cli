export type PublishedAsset = { url: string; sha256: string };

export abstract class ReleaseAssets {
  abstract latestVersion(): Promise<string>;
  abstract find(assetName: string, version: string): Promise<PublishedAsset>;
  abstract download(assetName: string, version: string, destination: string): Promise<void>;
}
