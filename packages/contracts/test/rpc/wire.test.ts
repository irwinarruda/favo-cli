import { expect, it } from 'bun:test';
import { join } from 'node:path';
import { z } from 'zod';
import { RpcRequest, RpcResponse } from '#contracts/rpc/envelope';
import type { Method } from '#contracts/rpc/method';

const Folder = join(import.meta.dir, '../../src/rpc');
const files = await Array.fromAsync(new Bun.Glob('*/*.ts').scan(Folder));
const modules = await Promise.all(files.toSorted().map((file) => import(join(Folder, file))));
const methods = modules.flatMap((module) => Object.values(module).filter(isMethod));

function isMethod(value: unknown): value is Method {
  return typeof value === 'object' && value !== null && 'routing' in value && 'params' in value;
}

function schemaOf(schema: z.ZodType) {
  return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
}

function hashOf(shape: unknown) {
  return Bun.hash.crc32(JSON.stringify(shape)).toString(16);
}

it('takes only params it knows, so make them a z.strictObject', () => {
  const loose = methods.filter(({ params }) => schemaOf(params).additionalProperties !== false);
  expect(loose.map(({ name }) => name)).toEqual([]);
});

it('keeps every shape an older favo reads. For more, add a method: an older favo answers unknownMethod, so catch that. Only when that cannot work, bump Protocol, which cuts older machines off. Then run bun test --update-snapshots', () => {
  const shapes = methods.map(({ name, routing, params, result }) => [
    name,
    hashOf([routing, schemaOf(params), schemaOf(result)]),
  ]);
  const envelope = { RpcRequest: hashOf(schemaOf(RpcRequest)), RpcResponse: hashOf(schemaOf(RpcResponse)) };
  expect({ ...envelope, ...Object.fromEntries(shapes) }).toMatchSnapshot();
});
