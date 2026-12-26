import { Ssh } from '@/modules/machines/gateways/ssh';
import type { PipedProcess, ProcessResult } from '@/modules/system/gateways/process-runner';

export class ScriptedSsh extends Ssh {
  readonly commands: string[] = [];
  readonly uploads: { target: string; localPath: string; remotePath: string; isCompressed: boolean }[] = [];
  private readonly replies: { match: string | RegExp; reply: Partial<ProcessResult> }[] = [];
  unreachable = new Set<string>();
  beforeUpload?: (target: string) => Promise<void>;
  uploadCode = 0;

  reply(match: string | RegExp, reply: Partial<ProcessResult>) {
    const existing = this.replies.find(
      (entry) => typeof entry.match === typeof match && String(entry.match) === String(match)
    );
    if (existing) existing.reply = reply;
    else this.replies.push({ match, reply });
  }

  async exec(target: string, command: string) {
    this.commands.push(command);
    if (this.unreachable.has(target)) return { code: 255, stdout: '', stderr: 'ssh: connect to host: timed out' };
    const found = this.replies.find(({ match }) =>
      typeof match === 'string' ? match === command : match.test(command)
    );
    return { code: found?.reply.code ?? 0, stdout: found?.reply.stdout ?? '', stderr: found?.reply.stderr ?? '' };
  }

  open(): PipedProcess {
    throw new Error('ScriptedSsh does not open pipes; use LoopbackRemoteBackends.');
  }

  async stopSharing() {
    return { code: 0, stdout: '', stderr: '' };
  }

  async upload(target: string, localPath: string, remotePath: string, isCompressed: boolean) {
    await this.beforeUpload?.(target);
    this.uploads.push({ target, localPath, remotePath, isCompressed });
    return { code: this.uploadCode, stdout: '', stderr: '' };
  }
}
