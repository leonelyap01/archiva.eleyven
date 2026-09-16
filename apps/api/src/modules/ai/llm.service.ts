import { Injectable, Logger } from '@nestjs/common';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { loadEnv } from '../../config/env';
import { SettingsService } from '../settings/settings.service';

export interface LlmRequest {
  purpose: 'DOSSIER_SUMMARY' | 'DAILY_BRIEF';
  dossierId?: string | null;
  system: string;
  prompt: string;
  maxTokens?: number;
}

/**
 * Modèle de langage externe, FACULTATIF (CDC §19 : assistance contrôlée). N'est appelé que si la
 * plateforme l'a configuré (AI_PROVIDER, AI_API_KEY) ET si le cabinet l'a activé (ia.llm_enabled).
 * Les appelants ne transmettent que des faits déjà autorisés et pseudonymisés ; chaque appel est
 * tracé (finalité, modèle, volume) sans son contenu. En cas d'échec, la réponse locale est conservée.
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger('LLM');
  private readonly env = loadEnv();

  constructor(
    private readonly settings: SettingsService,
    private readonly events: EventLogService,
  ) {}

  get configured(): boolean {
    return this.env.AI_PROVIDER === 'anthropic' && !!this.env.AI_API_KEY;
  }

  async enabled(): Promise<boolean> {
    return this.configured && (await this.settings.get<boolean>('ia.llm_enabled')) === true;
  }

  async complete(req: LlmRequest): Promise<string | null> {
    if (!(await this.enabled())) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`${this.env.AI_BASE_URL}/v1/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': this.env.AI_API_KEY!, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: this.env.AI_MODEL, max_tokens: req.maxTokens ?? 700, system: req.system, messages: [{ role: 'user', content: req.prompt }] }),
      });
      const body = (await res.json().catch(() => ({}))) as { content?: { type: string; text?: string }[]; error?: { message?: string } };
      await this.events.appendNow({
        eventType: EventTypes.AI_LLM_REQUEST,
        entityType: req.dossierId ? 'DOSSIER' : 'AI',
        entityId: req.dossierId ?? '00000000-0000-0000-0000-000000000000',
        dossierId: req.dossierId ?? null,
        newState: { purpose: req.purpose, provider: this.env.AI_PROVIDER, model: this.env.AI_MODEL, promptChars: req.prompt.length, status: res.status },
      });
      if (!res.ok) {
        this.logger.warn(`Appel au modèle refusé (${res.status}) : ${body.error?.message ?? 'erreur inconnue'}`);
        return null;
      }
      const text = (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n').trim();
      return text || null;
    } catch (err) {
      this.logger.warn(`Modèle de langage indisponible : ${(err as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

const aliases = (names: (string | null | undefined)[]) =>
  [...new Set(names.filter((n): n is string => !!n && n.trim().length > 2))].sort((a, b) => b.length - a.length).map((n, i) => [n, `[PERSONNE ${i + 1}]`] as const);

/** Remplace les identités (clients, personnes) par des libellés neutres avant tout envoi externe. */
export function pseudonymize(text: string, names: (string | null | undefined)[]): string {
  let out = text;
  for (const [n, alias] of aliases(names)) out = out.split(n).join(alias);
  return out.replace(/\+?225[\s\d]{8,}/g, '[TÉLÉPHONE]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[E-MAIL]');
}

/** Rétablit localement, dans la réponse reçue, les noms remplacés avant l'envoi. */
export function restoreNames(text: string, names: (string | null | undefined)[]): string {
  let out = text;
  for (const [n, alias] of aliases(names)) out = out.split(alias).join(n);
  return out;
}
