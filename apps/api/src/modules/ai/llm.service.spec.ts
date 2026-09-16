import { EventLogService } from '../../common/events/event-log.service';
import { SettingsService } from '../settings/settings.service';
import { LlmService } from './llm.service';

// Configuration plateforme du modèle externe (lue une fois par le chargeur d'environnement).
process.env.AI_PROVIDER = 'anthropic';
process.env.AI_API_KEY = 'cle-de-test';
process.env.AI_MODEL = 'claude-sonnet-5';
process.env.PLATFORM_DATABASE_URL ??= 'postgresql://invalid/platform';

describe('LlmService — modèle de langage facultatif', () => {
  const events = { appendNow: jest.fn().mockResolvedValue(undefined) } as unknown as EventLogService & { appendNow: jest.Mock };
  const settingsWith = (enabled: boolean) => ({ get: jest.fn().mockResolvedValue(enabled) }) as unknown as SettingsService;
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    events.appendNow.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('ne transmet rien tant que le cabinet ne l’a pas activé', async () => {
    const llm = new LlmService(settingsWith(false), events);
    expect(llm.configured).toBe(true);
    expect(await llm.complete({ purpose: 'DOSSIER_SUMMARY', system: 's', prompt: 'p' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('appelle l’API Messages et trace la finalité sans le contenu', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'Résumé rédigé.' }] }) });
    const llm = new LlmService(settingsWith(true), events);
    const out = await llm.complete({ purpose: 'DOSSIER_SUMMARY', dossierId: '11111111-1111-1111-1111-111111111111', system: 'Consignes', prompt: 'Faits confidentiels' });
    expect(out).toBe('Résumé rédigé.');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers['x-api-key']).toBe('cle-de-test');
    expect(JSON.parse(init.body)).toMatchObject({ model: 'claude-sonnet-5', system: 'Consignes', messages: [{ role: 'user', content: 'Faits confidentiels' }] });
    const logged = events.appendNow.mock.calls[0][0];
    expect(logged).toMatchObject({ eventType: 'AI.LLM_REQUEST', dossierId: '11111111-1111-1111-1111-111111111111', newState: { purpose: 'DOSSIER_SUMMARY', model: 'claude-sonnet-5', status: 200 } });
    expect(JSON.stringify(logged)).not.toContain('Faits confidentiels');
  });

  it('revient à la réponse locale en cas d’erreur du fournisseur', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 529, json: async () => ({ error: { message: 'overloaded' } }) });
    const llm = new LlmService(settingsWith(true), events);
    expect(await llm.complete({ purpose: 'DAILY_BRIEF', system: 's', prompt: 'p' })).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error('réseau indisponible'));
    expect(await llm.complete({ purpose: 'DAILY_BRIEF', system: 's', prompt: 'p' })).toBeNull();
  });
});
