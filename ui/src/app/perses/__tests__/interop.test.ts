import { describe, expect, it } from 'vitest';

import { rewriteFederationChunk, toWebpackEsmModule } from '../federation-chunk';
import { getPersesHostSharedModules, registerPersesHostModules } from '../interop';

async function readPluginRuntimeSource(): Promise<string> {
  const fsModuleId = 'node:fs';
  const fs = (await import(fsModuleId)) as { readFileSync: (file: URL, encoding: 'utf8') => string };
  const pluginRuntimeUrl = new URL(
    '../../../../node_modules/@perses-dev/plugin-system/dist/remote/PluginRuntime.js',
    import.meta.url,
  );
  return fs.readFileSync(pluginRuntimeUrl, 'utf8');
}

describe('Perses Module Federation interop contract (H5)', () => {
  it('wraps ESM namespace objects with non-enumerable __esModule: true and preserves getters', () => {
    let dynamicVal = 42;
    const ns = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(ns, 'answer', {
      enumerable: true,
      get: () => dynamicVal,
    });

    const wrapped = toWebpackEsmModule(ns) as Record<string, unknown>;
    expect(wrapped.__esModule).toBe(true);
    expect(Object.keys(wrapped)).toEqual(['answer']);
    expect(wrapped.answer).toBe(42);
    dynamicVal = 99;
    expect(wrapped.answer).toBe(99);

    // Idempotent when already marked __esModule
    expect(toWebpackEsmModule(wrapped)).toBe(wrapped);
  });

  it('rewrites Rollup/Vite async federation factory chunks to expose __esModule', () => {
    const sampleChunk = `function getShared() { return async () => { const mod = await loadMod(); return () => mod; } }`;
    const rewritten = rewriteFederationChunk(sampleChunk);
    expect(rewritten).not.toBeNull();
    expect(rewritten).toContain("'__esModule'");

    // Unrelated code returns null (no-op)
    expect(rewriteFederationChunk('export const x = 1;')).toBeNull();
  });

  it('matches and cleanly transforms the real installed @perses-dev/plugin-system PluginRuntime.js', async () => {
    const pluginRuntimeSource = await readPluginRuntimeSource();
    const rewritten = rewriteFederationChunk(pluginRuntimeSource);

    expect(rewritten).not.toBeNull();
    expect(rewritten).not.toBe(pluginRuntimeSource);
    expect(rewritten).toContain("'__esModule'");

    // Ensure PluginRuntime.js still wires async shared modules through createSharedModuleLoader
    const asyncSharedImports = Array.from(
      pluginRuntimeSource.matchAll(/createSharedModuleLoader\(\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*\)/g),
      (m: RegExpExecArray) => m[1],
    );
    expect(asyncSharedImports.length).toBeGreaterThan(0);

    // Extract the rewritten createSharedModuleLoader function and prove it parses and executes cleanly
    const loaderMatch = /function\s+createSharedModuleLoader\s*\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(rewritten!);
    expect(loaderMatch).not.toBeNull();

    const createLoader = new Function(`${loaderMatch![0]}; return createSharedModuleLoader;`)() as (
      loadModule: () => Promise<Record<string, unknown>>,
    ) => () => Promise<() => Record<string, unknown>>;

    let liveValue = 'v1';
    const defaultExport = { version: 1 };
    const fakeEsmNamespace = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(fakeEsmNamespace, 'namedExport', {
      enumerable: true,
      get: () => liveValue,
    });
    Object.defineProperty(fakeEsmNamespace, 'default', {
      enumerable: false,
      get: () => defaultExport,
    });

    const getFactory = await createLoader(async () => fakeEsmNamespace)();
    const resolved = getFactory();
    expect(resolved.__esModule).toBe(true);
    expect(resolved.namedExport).toBe('v1');
    expect(resolved.default).toBe(defaultExport);
    liveValue = 'v2';
    expect(resolved.namedExport).toBe('v2');

    // Already-marked __esModule objects are returned untouched
    const preMarked = { __esModule: true, foo: 'bar' };
    const getPreMarked = await createLoader(async () => preMarked)();
    expect(getPreMarked()).toBe(preMarked);
  });

  it('registers every host shared module expected by the installed PluginRuntime.js', async () => {
    const pluginRuntimeSource = await readPluginRuntimeSource();
    const expectedHostModules = Array.from(
      new Set(
        Array.from(
          pluginRuntimeSource.matchAll(/getHostSharedModule\(\s*['"]([^'"]+)['"]\s*\)/g),
          (m: RegExpExecArray) => m[1],
        ),
      ),
    ).sort();

    expect(expectedHostModules.length).toBeGreaterThan(0);

    const registeredModules = getPersesHostSharedModules();
    const registeredNames = Object.keys(registeredModules).sort();
    expect(registeredNames).toEqual(expectedHostModules);

    for (const [name, mod] of Object.entries(registeredModules)) {
      expect(
        (mod as Record<string, unknown>).__esModule,
        `Host shared module ${name} must be marked __esModule: true`,
      ).toBe(true);
    }

    expect(() => registerPersesHostModules()).not.toThrow();
  });
});
