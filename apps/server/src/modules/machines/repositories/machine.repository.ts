import { assertMachineTarget, Machine } from '@favo/domain/machines/machine';
import { z } from 'zod';
import type { FileSystem } from '@/modules/system/gateways/file-system';
import type { FavoPaths } from '@/shared/config/favo-paths';

const MachinesFile = z.object({
  machines: z.array(Machine),
  localPosition: z.number().int().nonnegative().default(0),
});
type MachinesFile = z.infer<typeof MachinesFile>;

export class MachineRepository {
  constructor(
    private readonly fileSystem: FileSystem,
    private readonly paths: FavoPaths
  ) {}

  async list() {
    const { machines } = await this.read();
    return machines;
  }

  async listWith(local: Machine) {
    const { machines, localPosition } = await this.read();
    return machines.toSpliced(localPosition, 0, local);
  }

  async add(machine: Machine) {
    const { machines, localPosition } = await this.read();
    await this.save({ machines: [...machines, machine], localPosition });
  }

  async replaceAll(machines: Machine[]) {
    const localPosition = machines.findIndex(({ isLocal }) => isLocal);
    await this.save({ machines: machines.filter(({ isLocal }) => !isLocal), localPosition });
  }

  private async read(): Promise<MachinesFile> {
    const text = await this.fileSystem.readText(this.paths.machinesFile);
    if (text === undefined) return { machines: [], localPosition: 0 };
    const file = MachinesFile.parse(JSON.parse(text));
    for (const { id, target } of file.machines) {
      assertMachineTarget(target ?? '', `The target of "${id}" in ${this.paths.machinesFile}`);
    }
    return file;
  }

  private async save(file: MachinesFile) {
    await this.fileSystem.replaceText(this.paths.machinesFile, `${JSON.stringify(file, undefined, 2)}\n`);
  }
}
