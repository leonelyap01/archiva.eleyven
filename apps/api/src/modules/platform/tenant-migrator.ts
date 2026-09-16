import { spawn } from 'node:child_process';
import path from 'node:path';

/**
 * Applique les migrations du schéma cabinet à une base (`prisma migrate deploy`, idempotent).
 * Utilisé au provisionnement d'un cabinet et lors des mises à jour (script `tenants:migrate`).
 */
export function migrateTenantDatabase(databaseUrl: string, schemaPath: string, cwd = process.cwd()): Promise<string> {
  const cli = require.resolve('prisma/build/index.js', { paths: [cwd, __dirname] });
  const schema = path.resolve(cwd, schemaPath);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, 'migrate', 'deploy', '--schema', schema], {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => child.kill(), 5 * 60_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      // Le mot de passe n'apparaît jamais dans la sortie de Prisma ; on la tronque tout de même.
      else reject(new Error(`Migration de la base cabinet en échec (code ${code}) : ${out.slice(-1500)}`));
    });
  });
}
