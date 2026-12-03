import { Injectable, Logger } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from '../../config/env';
import { currentTenant } from '../tenancy/tenant-context';

/**
 * Stockage des fichiers GED. Implémentation « système de fichiers » : un sous-répertoire par cabinet
 * (`STORAGE_DIR/<code cabinet>/…`). Les clés sont relatives et jamais réécrites (flag `wx`) :
 * une version = un fichier immuable (RM-008). Remplaçable par un stockage objet (S3 / MinIO,
 * un préfixe par cabinet) sans toucher aux services métier.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger('Storage');
  readonly root: string;

  constructor() {
    this.root = path.resolve(process.cwd(), loadEnv().STORAGE_DIR);
    this.logger.log(`Répertoire GED : ${this.root}`);
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.pathFor(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data, { flag: 'wx' });
  }

  async size(key: string): Promise<number> {
    return (await stat(this.pathFor(key))).size;
  }

  stream(key: string) {
    return createReadStream(this.pathFor(key));
  }

  async read(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  /** Répertoire du cabinet courant. */
  tenantRoot(slug = currentTenant().slug): string {
    const dir = path.resolve(this.root, slug);
    if (!dir.startsWith(this.root + path.sep)) throw new Error(`Code cabinet invalide pour le stockage : ${slug}`);
    return dir;
  }

  /** Résout une clé en chemin absolu en interdisant toute sortie du répertoire du cabinet. */
  pathFor(key: string): string {
    const base = this.tenantRoot();
    const full = path.resolve(base, key);
    if (!full.startsWith(base + path.sep)) throw new Error(`Clé de stockage invalide : ${key}`);
    return full;
  }
}
