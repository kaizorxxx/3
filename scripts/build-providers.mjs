import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const providersRepoDir = path.resolve(rootDir, process.env.PROVIDERS_DIR || 'valorafilm-providers');
const manifestPath = path.join(providersRepoDir, 'manifest.json');
const srcProvidersDir = path.join(providersRepoDir, 'providers');
const distDir = path.join(providersRepoDir, 'dist');

const MODULE_NAMES = ['catalog', 'posts', 'meta', 'stream', 'episodes'];

async function main() {
  if (!fs.existsSync(manifestPath) || !fs.existsSync(srcProvidersDir)) {
    console.warn('[build-providers] valorafilm-providers not found; skipping provider compilation.');
    return;
  }

  const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const entries = Array.isArray(rawManifest)
    ? rawManifest
    : Array.isArray(rawManifest?.providers)
      ? rawManifest.providers
      : [];

  const enabledIds = entries
    .filter((item) => item && typeof item === 'object' && !item.disabled && typeof item.value === 'string')
    .map((item) => item.value.trim())
    .filter(Boolean);

  fs.mkdirSync(distDir, { recursive: true });

  // Compile shared headers.ts if present
  const headersTs = path.join(srcProvidersDir, 'headers.ts');
  if (fs.existsSync(headersTs)) {
    await esbuild.build({
      entryPoints: [headersTs],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      packages: 'external',
      outfile: path.join(distDir, 'headers.cjs'),
      logLevel: 'silent',
    });
  }

  let builtModules = 0;
  let failedModules = 0;

  for (const providerId of enabledIds) {
    const providerSrcDir = path.join(srcProvidersDir, providerId);
    if (!fs.existsSync(providerSrcDir)) continue;

    const providerOutDir = path.join(distDir, providerId);
    fs.mkdirSync(providerOutDir, { recursive: true });

    for (const moduleName of MODULE_NAMES) {
      const entryFile = path.join(providerSrcDir, `${moduleName}.ts`);
      if (!fs.existsSync(entryFile)) continue;

      try {
        await esbuild.build({
          entryPoints: [entryFile],
          bundle: true,
          platform: 'node',
          format: 'cjs',
          target: 'node20',
          packages: 'external',
          outfile: path.join(providerOutDir, `${moduleName}.cjs`),
          logLevel: 'silent',
        });
        builtModules += 1;
      } catch (err) {
        failedModules += 1;
        console.warn(
          `[build-providers] Failed to build ${providerId}/${moduleName}.ts:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  console.log(
    `[build-providers] Compiled ${builtModules} provider modules across ${enabledIds.length} enabled providers` +
      (failedModules > 0 ? ` (${failedModules} failed)` : '') +
      '.'
  );
}

main().catch((err) => {
  console.error('[build-providers] Fatal error:', err);
  process.exit(1);
});
