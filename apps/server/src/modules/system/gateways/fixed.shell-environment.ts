import { InheritedShellEnvironment } from '@/modules/system/gateways/inherited.shell-environment';

export class FixedShellEnvironment extends InheritedShellEnvironment {
  refreshes = 0;

  constructor(
    path: string,
    private readonly fixed: Record<string, string>,
    private readonly refreshedPath = path
  ) {
    super(path);
  }

  override async path() {
    return this.refreshes > 0 ? this.refreshedPath : super.path();
  }

  override async refresh() {
    this.refreshes++;
  }

  override async variables() {
    return this.fixed;
  }
}
