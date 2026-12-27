import { describe, expect, it } from 'bun:test';
import {
  assertMachineName,
  assertMachineTarget,
  assetNameFor,
  isOlderFavoError,
  isOlderVersion,
  machineNameFromTarget,
  orderMachines,
} from '#domain/machines/machine';
import { DomainError } from '#domain/shared/domain-error';

describe('an older favo', () => {
  it('shows as a method it does not know, or a reply favo cannot read', () => {
    expect(isOlderFavoError(new DomainError('unknownMethod', 'x'))).toBe(true);
    expect(isOlderFavoError(new DomainError('machineOutdated', 'x'))).toBe(true);
  });
  it('is not any other failure', () => {
    expect(isOlderFavoError(new DomainError('machineUnreachable', 'x'))).toBe(false);
    expect(isOlderFavoError(new Error('unknownMethod'))).toBe(false);
  });
});

describe('ordering machines', () => {
  const machines = [{ id: 'local' }, { id: 'devbox' }, { id: 'studio' }];
  function orderedBy(ids: string[]) {
    return orderMachines(machines, ids).map(({ id }) => id);
  }

  it('follows the order it is given', () => {
    expect(orderedBy(['studio', 'local', 'devbox'])).toEqual(['studio', 'local', 'devbox']);
  });
  it('keeps a machine the order does not name, after the ones it does', () => {
    expect(orderedBy(['studio'])).toEqual(['studio', 'local', 'devbox']);
  });
  it('skips a machine that is gone, and one named twice', () => {
    expect(orderedBy(['ghost', 'devbox', 'devbox', 'local'])).toEqual(['devbox', 'local', 'studio']);
  });
});

describe('machines', () => {
  it('names a machine after its host', () => {
    expect(machineNameFromTarget('bee@devbox')).toBe('devbox');
    expect(machineNameFromTarget('MacMini.tail1234.ts.net')).toBe('macmini');
  });
  it('keeps local for this machine', () => {
    expect(() => assertMachineName('local')).toThrow();
    expect(() => assertMachineName('devbox')).not.toThrow();
  });
  it('refuses a target that could become an ssh flag', () => {
    expect(() => assertMachineTarget('-oProxyCommand=x')).toThrow();
    expect(() => assertMachineTarget('a b')).toThrow();
    expect(() => assertMachineTarget('bee@devbox')).not.toThrow();
  });
  it('says which target is wrong when it has one to name', () => {
    expect(() => assertMachineTarget('-x', 'The target of "box"')).toThrow(
      'The target of "box" must look like user@host.'
    );
  });
  it('tells an older favo from the same or a newer one', () => {
    expect(isOlderVersion('0.1.1', '0.1.2')).toBe(true);
    expect(isOlderVersion('0.9.0', '0.10.0')).toBe(true);
    expect(isOlderVersion('0.1.2', '0.1.2')).toBe(false);
    expect(isOlderVersion('0.2.0', '0.1.9')).toBe(false);
  });
  it('picks the binary a machine can run', () => {
    expect(assetNameFor('Linux x86_64')).toBe('favo-linux-x64');
    expect(assetNameFor('Linux aarch64')).toBe('favo-linux-arm64');
    expect(assetNameFor('Darwin arm64\n')).toBe('favo-darwin-arm64');
    expect(() => assetNameFor('FreeBSD amd64')).toThrow('does not run');
  });
  it('quotes what a machine reports about itself without its escape sequences', () => {
    expect(() => assetNameFor('\u001b]0;pwned\u0007Evil\u009b2J\n')).toThrow('favo does not run on "]0;pwnedEvil2J".');
  });
});
