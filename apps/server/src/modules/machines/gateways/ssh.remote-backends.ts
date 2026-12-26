import { type RpcRequest, RpcResponse } from '@favo/contracts/rpc/envelope';
import { ping } from '@favo/contracts/rpc/system/ping';
import { isTokenCount } from '@favo/contracts/rpc/usage/read-token-usage';
import { type Machine, RemoteSystem, remoteBinaryOf, SshFailureCode } from '@favo/domain/machines/machine';
import { stripControlCharacters, stripControlCharactersDeep } from '@favo/domain/shared/control-characters';
import { DomainError, DomainErrorCode } from '@favo/domain/shared/domain-error';
import { RemoteBackends } from '@/modules/machines/gateways/remote-backends';
import type { Ssh } from '@/modules/machines/gateways/ssh';
import type { PipedProcess } from '@/modules/system/gateways/process-runner';

const RequestTimeoutMs = 45_000;
const TokenCountTimeoutMs = 15 * 60_000;
const IdleBeforeProbeMs = 2_000;
const ProbeTimeoutMs = 4_000;
const MissingCommandCode = 127;
const ConnectTimedOut = /^ssh: connect to host .+ port \d+: (?:Connection|Operation) timed out$/;

type Pending = { originalId: number; resolve(response: RpcResponse): void; reject(error: Error): void };
type Connection = {
  process: PipedProcess;
  pending: Map<number, Pending>;
  heardAt?: number;
  probe?: Promise<RpcResponse | undefined>;
  isClosed?: boolean;
};

export class SshRemoteBackends extends RemoteBackends {
  private readonly connections = new Map<string, Connection>();
  private nextId = 1;

  constructor(
    private readonly ssh: Ssh,
    private readonly requestTimeoutMs = RequestTimeoutMs,
    private readonly tokenCountTimeoutMs = TokenCountTimeoutMs,
    private readonly idleBeforeProbeMs = IdleBeforeProbeMs,
    private readonly probeTimeoutMs = ProbeTimeoutMs
  ) {
    super();
  }

  async request(machine: Machine, request: RpcRequest) {
    const probe = this.probeIdleConnection(machine);
    const pong = probe && (await probe);
    if (pong && request.method === ping.name) return { ...pong, id: request.id };
    const timeoutMs = isTokenCount(request) ? this.tokenCountTimeoutMs : this.requestTimeoutMs;
    return this.send(machine, this.connectionOf(machine), request, timeoutMs);
  }

  close(machineId: string) {
    const connection = this.connections.get(machineId);
    if (!connection) return;
    connection.isClosed = true;
    connection.process.kill();
    this.connections.delete(machineId);
  }

  closeAll() {
    for (const machineId of [...this.connections.keys()]) this.close(machineId);
  }

  private probeIdleConnection(machine: Machine) {
    const connection = this.connections.get(machine.id);
    if (!connection || connection.probe) return connection?.probe;
    const isIdle = connection.heardAt !== undefined && Date.now() - connection.heardAt >= this.idleBeforeProbeMs;
    if (!isIdle || connection.pending.size > 0) return undefined;
    const request = { id: 0, method: ping.name, params: {} };
    connection.probe = this.send(machine, connection, request, this.probeTimeoutMs).then(
      (pong) => {
        connection.probe = undefined;
        if (!connection.isClosed) return pong;
        throw new DomainError(DomainErrorCode.machineUnreachable, `${machine.name}: the connection closed`);
      },
      async (error) => {
        if (connection.isClosed) throw error;
        const { code } = await this.ssh.stopSharing(machine.target!);
        if (connection.isClosed) throw error;
        if (code === 0) connection.process.end();
        else connection.process.kill();
        this.connections.delete(machine.id);
        return undefined;
      }
    );
    return connection.probe;
  }

  private send(machine: Machine, connection: Connection, request: RpcRequest, timeoutMs: number) {
    const wireId = this.nextId++;
    return new Promise<RpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        const silence = new DomainError(DomainErrorCode.machineUnreachable, `${machine.name} did not answer.`);
        this.failConnection(machine, connection, silence);
      }, timeoutMs);
      connection.pending.set(wireId, {
        originalId: request.id,
        resolve(response) {
          clearTimeout(timer);
          resolve(response);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      connection.process.write(JSON.stringify({ ...request, id: wireId, machineId: undefined }));
    });
  }

  private connectionOf(machine: Machine) {
    const existing = this.connections.get(machine.id);
    if (existing) return existing;
    const process = this.ssh.open(machine.target!, `${remoteBinaryOf(machine.system)} serve --stdio`);
    const connection: Connection = { process, pending: new Map() };
    this.connections.set(machine.id, connection);
    process.onLine((line) => {
      connection.heardAt = Date.now();
      settleResponse(connection, line);
    });
    void process.exited.then((exit) => this.failConnection(machine, connection, connectionErrorOf(machine, exit)));
    return connection;
  }

  private failConnection(machine: Machine, connection: Connection, error: DomainError) {
    const isBeingReplaced = connection.probe !== undefined;
    if (!isBeingReplaced) {
      if (this.connections.get(machine.id) === connection) this.connections.delete(machine.id);
      connection.process.kill();
    }
    for (const pending of connection.pending.values()) pending.reject(error);
    connection.pending.clear();
  }
}

function settleResponse(connection: Connection, line: string) {
  const parsed = RpcResponse.safeParse(parseRemoteJson(line));
  if (!parsed.success) return;
  const pending = connection.pending.get(parsed.data.id);
  if (!pending) return;
  connection.pending.delete(parsed.data.id);
  pending.resolve({ ...parsed.data, id: pending.originalId });
}

function parseRemoteJson(line: string) {
  try {
    return stripControlCharactersDeep(JSON.parse(line));
  } catch {
    return undefined;
  }
}

function connectionErrorOf(machine: Machine, exit: { code: number; stderr: string; failure?: string }) {
  const { code, stderr, failure } = exit;
  if (failure) return new DomainError(DomainErrorCode.machineUnreachable, `${machine.name}: ${failure}`);
  const isMissingOnWindows = machine.system === RemoteSystem.windows && code !== SshFailureCode;
  if (code === MissingCommandCode || isMissingOnWindows || /no such file|not found/i.test(stderr)) {
    return new DomainError(DomainErrorCode.machineNeedsInstall, `favo is not installed on ${machine.name} yet.`);
  }
  const reason = stripControlCharacters(stderr.trim().split('\n').at(-1) ?? '') || 'the connection closed';
  const isConnectTimeout = ConnectTimedOut.test(reason);
  const errorCode = isConnectTimeout ? DomainErrorCode.machineConnectTimedOut : DomainErrorCode.machineUnreachable;
  return new DomainError(errorCode, `${machine.name}: ${reason}`);
}
