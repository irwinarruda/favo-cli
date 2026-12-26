export abstract class ShellEnvironment {
  abstract path(): Promise<string>;

  async variables(): Promise<Record<string, string>> {
    return {};
  }

  async refresh(): Promise<void> {}

  async forget(): Promise<void> {}
}
